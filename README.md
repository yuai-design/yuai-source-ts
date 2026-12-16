# yuai-source-ts

The TypeScript and JavaScript host connects Yuai bytecode to queries, commands and stream providers without a DOM. Use it for Node SSR or snapshot-backed events.

With the core `yuai` checkout beside this repository, run `npm run build:wasm` to generate the Node runtime and declarations in `pkg/`. Run `npm run demo` to render a list and replay a filter event. The entry point uses `node:module`. For browser hydration use the web Wasm build and [yuai-target-web](https://github.com/yuai-design/yuai-target-web).

- [Connect a task provider](https://yuai-design.github.io/docs/connected/)
- [Serve a remote session](https://yuai-design.github.io/docs/remote/)
- [Wire operations](https://yuai-design.github.io/docs/wire/)

Use byte arrays for snapshot signing and verification keys. Verify untrusted snapshots before calling `handleEvent`. Keep signing keys on the server and enforce session ownership and freshness separately.

The `yuai-codegen-ts` executable reads a Contract Spec from stdin and writes generated TypeScript to stdout.
