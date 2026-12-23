import { defineConfig } from 'tsup'
// GitHub runs this file as it is, so everything it needs is inside.
export default defineConfig({ entry: ['src/index.ts'], format: 'esm', target: 'node24', noExternal: [/.*/], splitting: false, clean: true, treeshake: true, banner: { js: '// Built from action/src. Do not edit.' } })
