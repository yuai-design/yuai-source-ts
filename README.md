# yuai-ts

TypeScript/JavaScript host runtime, browser DOM hydration kernel, and `yuai-codegen-ts` plugin for [Yuai](https://github.com/yuai-design/yuai).

## Usage

```sh
# Generate TypeScript provider interfaces from any .yuai or .ybc file
yuai codegen app.yuai --plugin ./bin/yuai-codegen-ts.mjs

# Build Wasm runner and run the Node.js demo
npm run build:wasm
npm run demo
```
