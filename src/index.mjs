import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const wasm = require("../pkg/yuai.js");

export const {
  YuaiVm,
  compile_source,
  bundle_css,
  bundle_manifest,
  sign_snapshot,
  verify_snapshot,
} = wasm;

/**
 * Create a Yuai source host bound to external data sources (zero DOM dependency).
 * Powers Node.js SSR, stateless server delta endpoints, tests, and any JS/TS target driver
 * (such as `@yuai-design/target-web`).
 */
export function createHost(bundleBytes, sources = {}) {
  const css = wasm.bundle_css(bundleBytes);
  const manifest = JSON.parse(wasm.bundle_manifest(bundleBytes));

  async function resolveStep(vm, initialBatch, maxRounds = 8) {
    let batch = initialBatch;
    const allPatches = [...(batch.patches || [])];
    const allCommands = [...(batch.commands || [])];
    const allRoutes = [...(batch.routes || [])];

    for (let round = 0; round < maxRounds; round++) {
      // 1. Execute any outbound commands first
      if ((batch.commands || []).length > 0) {
        const cmdResults = await Promise.all(
          batch.commands.map(async (cmd) => {
            const fn = sources?.[cmd.source]?.commands?.[cmd.command];
            if (!fn) {
              return { command_id: cmd.command_id, ok: false, value: `Unbound command ${cmd.source}.${cmd.command}` };
            }
            try {
              const value = await fn(cmd.args);
              return { command_id: cmd.command_id, ok: true, value: value ?? null };
            } catch (err) {
              return { command_id: cmd.command_id, ok: false, value: String(err) };
            }
          }),
        );
        for (const res of cmdResults) {
          batch = JSON.parse(
            vm.dispatch(JSON.stringify({ type: "command_result", ...res })),
          );
          allPatches.push(...(batch.patches || []));
          allCommands.push(...(batch.commands || []));
          allRoutes.push(...(batch.routes || []));
        }
      }

      // 2. Resolve any newly subscribed or invalidated/refreshed demands in parallel
      const subs = (batch.demands || []).filter((d) => d.op === "subscribe" || d.op === "refresh");
      if (subs.length === 0) break;

      const results = await Promise.all(
        subs.map(async (sub) => {
          const isStream = sub.kind === "stream";
          const fn = isStream
            ? sources?.[sub.source]?.streams?.[sub.query] || sources?.[sub.source]?.queries?.[sub.query]
            : sources?.[sub.source]?.queries?.[sub.query];
          if (!fn) {
            return { demand_id: sub.demand_id, ok: false, value: `Unbound ${sub.kind || "query"} ${sub.source}.${sub.query}` };
          }
          try {
            const value = await fn(sub.args);
            return { demand_id: sub.demand_id, ok: true, value: value ?? null };
          } catch (err) {
            return { demand_id: sub.demand_id, ok: false, value: String(err) };
          }
        }),
      );

      let nextBatch = { patches: [], demands: [], commands: [], routes: [] };
      for (const res of results) {
        const stepOut = JSON.parse(
          vm.dispatch(JSON.stringify({ type: "data_result", ...res })),
        );
        nextBatch.patches.push(...(stepOut.patches || []));
        nextBatch.demands.push(...(stepOut.demands || []));
        nextBatch.commands.push(...(stepOut.commands || []));
        nextBatch.routes.push(...(stepOut.routes || []));
      }

      allPatches.push(...nextBatch.patches);
      allCommands.push(...nextBatch.commands);
      allRoutes.push(...nextBatch.routes);
      batch = nextBatch;
    }

    return { patches: allPatches, commands: allCommands, routes: allRoutes };
  }

  return {
    css,
    manifest,
    resolveStep,

    /** Server-Side Render: boots VM, resolves demands in parallel, returns HTML + snapshot. */
    async ssr(route = { path: "/", params: {} }, { includeSnapshot = true } = {}) {
      const vm = new wasm.YuaiVm(bundleBytes, JSON.stringify(route));
      const initOut = JSON.parse(vm.take_initial_output());
      await resolveStep(vm, initOut);
      const html = vm.render_ssr_fragment(includeSnapshot);
      const snapshot = vm.snapshot();
      vm.free();
      return { html, snapshot, css };
    },

    /** Stateless Server Delta: rematerializes VM from snapshot, handles event, returns patches + new snapshot. */
    async handleEvent(snapshotBytes, event) {
      const vm = wasm.YuaiVm.restore(bundleBytes, snapshotBytes);
      const firstBatch = JSON.parse(vm.dispatch(JSON.stringify(event)));
      const { patches, commands, routes } = await resolveStep(vm, firstBatch);
      const html = vm.render_html();
      const snapshot = vm.snapshot();
      vm.free();
      return { patches, commands, routes, snapshot, html };
    },

    /**
     * `yuai-wire/v1` Server -> Client VM handoff envelope.
     * Snapshots the VM (or uses a provided `snapshot` buffer), signs with `sign_snapshot`,
     * and returns `{ version: 1, bundle_url, snapshot, bridge_url, mode }`.
     */
    async handoff(secret, bundleUrl, bridgeUrl, modeOrOptions = "hydrate") {
      const opts =
        typeof modeOrOptions === "string"
          ? { mode: modeOrOptions }
          : (modeOrOptions || {});
      const mode = opts.mode || "hydrate";
      const route = opts.route || { path: "/", params: {} };

      let rawSnapshot = opts.snapshot;
      if (!rawSnapshot) {
        const vm = new wasm.YuaiVm(bundleBytes, JSON.stringify(route));
        const initOut = JSON.parse(vm.take_initial_output());
        await resolveStep(vm, initOut);
        rawSnapshot = vm.snapshot();
        vm.free();
      }

      const secretBytes =
        typeof secret === "string"
          ? new TextEncoder().encode(secret)
          : secret instanceof Uint8Array
            ? secret
            : new Uint8Array(secret);
      const signed = wasm.sign_snapshot(rawSnapshot, secretBytes);
      const snapshot = Buffer.from(signed).toString("base64");

      const envelope = {
        version: 1,
        bundle_url: bundleUrl,
        snapshot,
        bridge_url: bridgeUrl,
        mode,
      };
      if (opts.bundleHash) {
        envelope.bundle_hash = opts.bundleHash;
      }
      return envelope;
    },

    /**
     * `yuai-wire/v1` Source Bridge batch handler (`POST <bridge_url>`).
     * Executes `subscribe`, `refresh`, and `command` requests against registered sources
     * and returns `{ responses: [...] }`.
     */
    async handleBridgeBatch(requestsOrEnvelope) {
      const parsed =
        typeof requestsOrEnvelope === "string"
          ? JSON.parse(requestsOrEnvelope)
          : requestsOrEnvelope;
      const requests = Array.isArray(parsed)
        ? parsed
        : (parsed && Array.isArray(parsed.requests) ? parsed.requests : []);

      const responses = [];
      for (const req of requests) {
        if (!req || typeof req !== "object") continue;
        if (req.op === "subscribe" || req.op === "refresh") {
          const fn =
            sources?.[req.source]?.queries?.[req.query] ||
            sources?.[req.source]?.streams?.[req.query];
          if (!fn) {
            responses.push({
              type: "data_result",
              demand_id: req.demand_id,
              ok: false,
              value: `Unbound query ${req.source}.${req.query}`,
            });
            continue;
          }
          try {
            const value = await fn(req.args || {});
            responses.push({
              type: "data_result",
              demand_id: req.demand_id,
              ok: true,
              value: value ?? null,
            });
          } catch (err) {
            responses.push({
              type: "data_result",
              demand_id: req.demand_id,
              ok: false,
              value: String(err),
            });
          }
        } else if (req.op === "command") {
          const fn = sources?.[req.source]?.commands?.[req.command];
          if (!fn) {
            responses.push({
              type: "command_result",
              command_id: req.command_id,
              ok: false,
              value: `Unbound command ${req.source}.${req.command}`,
            });
            continue;
          }
          try {
            const value = await fn(req.args || {});
            responses.push({
              type: "command_result",
              command_id: req.command_id,
              ok: true,
              value: value ?? null,
            });
          } catch (err) {
            responses.push({
              type: "command_result",
              command_id: req.command_id,
              ok: false,
              value: String(err),
            });
          }
        }
        // `unsubscribe` produces no wire response
      }

      return { responses };
    },
  };
}

/** Build a `yuai-wire/v1` `stream_delta` message. */
export function pushStreamDelta(demandId, op, value) {
  return {
    type: "stream_delta",
    demand_id: demandId,
    op: op || "delta",
    value: value ?? null,
  };
}

/** Format a `yuai-wire/v1` `BridgeResponse` message as an SSE frame (`event: yuai`). */
export function formatSseFrame(msg) {
  return `event: yuai\ndata: ${JSON.stringify(msg)}\n\n`;
}

/** Create an in-memory broadcast hub for real-time `BridgeResponse` push streaming. */
export function createStreamHub() {
  const listeners = new Set();

  function broadcast(msg) {
    let delivered = 0;
    for (const listener of Array.from(listeners)) {
      listener(msg);
      delivered += 1;
    }
    return delivered;
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    pushStreamDelta(demandId, op, value) {
      return broadcast(pushStreamDelta(demandId, op, value));
    },
    pushDataResult(demandId, ok, value) {
      return broadcast({
        type: "data_result",
        demand_id: demandId,
        ok: Boolean(ok),
        value: value ?? null,
      });
    },
    invalidate(demands) {
      return broadcast({
        type: "invalidate",
        demands: Array.from(demands || []),
      });
    },
  };
}
