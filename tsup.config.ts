import { defineConfig } from "tsup";

const keepNodeProtocol = {
  // Keep `node:sqlite` exactly as written.
  //
  // `external: ["node:sqlite"]` is not enough: esbuild strips the `node:`
  // prefix and emits `from "sqlite"`, which is not a package and fails at
  // load with ERR_MODULE_NOT_FOUND. `node:sqlite` is a Node built-in, so it
  // must reach the output with its scheme intact.
  name: "keep-node-protocol",
  setup(build: {
    onResolve: (
      args: { filter: RegExp },
      cb: (args: { path: string }) => { path: string; external: boolean }
    ) => void;
  }) {
    build.onResolve({ filter: /^node:sqlite$/ }, (args) => ({
      path: args.path,
      external: true,
    }));
  },
};

export default defineConfig([
  {
    entry: ["src/index.ts", "src/cli.ts", "src/remove-bg.ts"],
    format: ["cjs", "esm"],
    dts: true,
    clean: true,
    sourcemap: true,
    external: ["onnxruntime-node"],
    esbuildPlugins: [keepNodeProtocol],
  },
  {
    // The draw core for the browser live preview. ESM only, no Node builtins:
    // frame-draw.ts must stay dependency-free apart from type imports.
    entry: ["src/pipeline/frame-draw.ts"],
    format: ["esm"],
    outDir: "dist/browser",
    clean: false,
    sourcemap: true,
  },
]);
