import test from "node:test";
import assert from "node:assert/strict";
import {
  compile_source,
  createHost,
  validateSources,
  generateTypeScriptSources,
} from "../src/index.mjs";

const SAMPLE = `
use generic.*

type Task { id: ID, title: String }

source Board {
  query list() : List(Task)
  stream ticks() : Int
  command add(title: String) : Result(Unit, String) invalidates [list]
}

component Main {
  signal live = true
  signal ticks => Board.ticks()
  signal list => Board.list()
  render {
    <Column>
      <Button onClick={live = !live}>"Toggle"</Button>
      {when list { Ready(items) => <Text>"count:#{items.len}"</Text> }}
      {if live {
        {when ticks {
          Pending => <Text>"ticks:pending"</Text>
          Ready(t) => <Text>"ticks:#{t}"</Text>
        }}
      } else {
        <Text>"ticks:off"</Text>
      }}
    </Column>
  }
}
`;

test("validateSources and strict createHost fail fast on missing handlers", () => {
  const bytes = compile_source(SAMPLE);
  const host = createHost(bytes, {});
  const res = validateSources(host.manifest, {});
  assert.equal(res.ok, false);
  assert.ok(res.missing.some((m) => m.includes("Board")));

  assert.throws(() => createHost(bytes, {}, { strict: true }), /Yuai source validation failed/);
});

test("createSession manages live stream push and teardown on Unsubscribe", async () => {
  const bytes = compile_source(SAMPLE);
  let aborted = false;
  let cleanedUp = false;
  let pushTick;

  const host = createHost(
    bytes,
    {
      Board: {
        queries: { list: () => [] },
        commands: { add: () => null },
        streams: {
          ticks(_args, { push, signal }) {
            pushTick = push;
            signal.addEventListener("abort", () => {
              aborted = true;
            });
            return () => {
              cleanedUp = true;
            };
          },
        },
      },
    },
    { strict: true },
  );

  const session = await host.createSession();
  assert.equal(session.activeStreamCount, 1);
  assert.match(session.renderHtml(), /ticks:pending/);

  pushTick(42);
  assert.match(session.renderHtml(), /ticks:42/);

  // Click Toggle button -> live = false -> Unsubscribe aborts signal and runs cleanup!
  const btnMatch = session.renderHtml().match(/<button data-y="(\d+)"/);
  assert.ok(btnMatch);
  await session.dispatch({ type: "user_event", node_id: Number(btnMatch[1]), event: "click", payload: null });

  assert.equal(session.activeStreamCount, 0);
  assert.equal(aborted, true);
  assert.equal(cleanedUp, true);
  assert.match(session.renderHtml(), /ticks:off/);

  session.close();
});

test("generateTypeScriptSources emits typed interfaces for schemas and sources", () => {
  const ts = generateTypeScriptSources({
    schemas: [
      {
        name: "Task",
        fields: [
          { name: "id", ty: { kind: "primitive", name: "ID" } },
          { name: "title", ty: { kind: "primitive", name: "String" } },
        ],
      },
    ],
    sources: [
      {
        name: "Board",
        queries: [{ name: "list", params: [], returns: { kind: "list", item: { kind: "schema", name: "Task" } } }],
        streams: [{ name: "ticks", params: [], returns: { kind: "primitive", name: "Int" } }],
        commands: [
          {
            name: "add",
            params: [{ name: "title", ty: { kind: "primitive", name: "String" }, optional: false }],
            returns: { kind: "result", ok: { kind: "primitive", name: "Unit" }, err: { kind: "primitive", name: "String" } },
          },
        ],
      },
    ],
  });
  assert.match(ts, /export interface Task/);
  assert.match(ts, /export interface BoardSource/);
  assert.match(ts, /ticks\(args: Record<string, never>, ctx: StreamContext<number>\)/);
  assert.match(ts, /add\(args: \{ title: string \}\)/);
});
