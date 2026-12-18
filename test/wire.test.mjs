import test from "node:test";
import assert from "node:assert/strict";
import {
  compile_source,
  createHost,
  verify_snapshot,
  pushStreamDelta,
  formatSseFrame,
  createStreamHub,
} from "../src/index.mjs";

const SRC = `
use generic.*

source Greeter {
  query greeting(name: String) : String
  command rename(next: String) : Result(String, String) invalidates [greeting]
}

component Main {
  fun render {
    <Column>
      {when Greeter.greeting(name: "World") {
        Ready(msg) => <Text>{msg}</Text>
      }}
      <Button onClick={Greeter.rename(next: "Yuai")}>"Rename"</Button>
    </Column>
  }
}
`;

test("yuai-wire/v1 handoff and handleBridgeBatch", async () => {
  const bundle = compile_source(SRC);
  let prefix = "Hello";
  const host = createHost(bundle, {
    Greeter: {
      queries: {
        greeting({ name }) {
          return `${prefix} ${name}`;
        },
      },
      commands: {
        rename({ next }) {
          prefix = `Hi ${next}`;
          return `renamed:${next}`;
        },
      },
    },
  });

  const secret = new TextEncoder().encode("ts-host-secret");
  const envelope = await host.handoff(secret, "/assets/app.ybc", "/_yuai/bridge", "hydrate");

  assert.equal(envelope.version, 1);
  assert.equal(envelope.bundle_url, "/assets/app.ybc");
  assert.equal(envelope.bridge_url, "/_yuai/bridge");
  assert.equal(envelope.mode, "hydrate");
  assert.equal(typeof envelope.snapshot, "string");

  // Signed snapshot verifies cleanly
  const signedBytes = new Uint8Array(Buffer.from(envelope.snapshot, "base64"));
  const verified = verify_snapshot(signedBytes, secret);
  assert.ok(verified.length > 0);

  // Source Bridge batch (envelope form)
  const batchRes = await host.handleBridgeBatch({
    requests: [
      { op: "subscribe", demand_id: "d1", source: "Greeter", query: "greeting", args: { name: "World" } },
      { op: "command", command_id: 7, source: "Greeter", command: "rename", args: { next: "Yuai" } },
      { op: "refresh", demand_id: "d1", source: "Greeter", query: "greeting", args: { name: "World" } },
      { op: "unsubscribe", demand_id: "d1" },
    ],
  });

  assert.deepEqual(batchRes, {
    responses: [
      { type: "data_result", demand_id: "d1", ok: true, value: "Hello World" },
      { type: "command_result", command_id: 7, ok: true, value: "renamed:Yuai" },
      { type: "data_result", demand_id: "d1", ok: true, value: "Hi Yuai World" },
    ],
  });

  // Also accepts raw array of requests
  const arrRes = await host.handleBridgeBatch([
    { op: "subscribe", demand_id: "d2", source: "Greeter", query: "missing", args: {} },
  ]);
  assert.equal(arrRes.responses.length, 1);
  assert.equal(arrRes.responses[0].ok, false);
});

test("pushStreamDelta, formatSseFrame, and createStreamHub", () => {
  const delta = pushStreamDelta("d1", "append", { text: "live" });
  assert.deepEqual(delta, {
    type: "stream_delta",
    demand_id: "d1",
    op: "append",
    value: { text: "live" },
  });

  const sse = formatSseFrame(delta);
  assert.equal(
    sse,
    'event: yuai\ndata: {"type":"stream_delta","demand_id":"d1","op":"append","value":{"text":"live"}}\n\n',
  );

  const hub = createStreamHub();
  const receivedA = [];
  const receivedB = [];
  const unsubA = hub.subscribe((msg) => receivedA.push(msg));
  const unsubB = hub.subscribe((msg) => receivedB.push(msg));

  assert.equal(hub.pushStreamDelta("d1", "append", 1), 2);
  unsubB();
  assert.equal(hub.pushDataResult("d1", true, [1, 2]), 1);
  assert.equal(hub.invalidate(["d1"]), 1);

  assert.equal(receivedA.length, 3);
  assert.equal(receivedB.length, 1);
  assert.deepEqual(receivedA[0], { type: "stream_delta", demand_id: "d1", op: "append", value: 1 });
  assert.deepEqual(receivedA[1], { type: "data_result", demand_id: "d1", ok: true, value: [1, 2] });
  assert.deepEqual(receivedA[2], { type: "invalidate", demands: ["d1"] });

  unsubA();
  assert.equal(hub.invalidate(["d1"]), 0);
});
