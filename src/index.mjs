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
  };
}
