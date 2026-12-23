import { defineConfig } from 'tsup'
// The lock itself is built in, so one package is all there is to install. Types are written by scripts/types.mjs.
export default defineConfig({ entry: ['src/index.ts', 'src/node.ts', 'src/cli.ts'], format: 'esm', target: 'es2022', dts: false, noExternal: ['@clavis/core'], splitting: true, clean: true, treeshake: true })
