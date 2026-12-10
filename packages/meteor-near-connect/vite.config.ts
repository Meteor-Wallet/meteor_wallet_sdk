import * as path from "node:path";
import { defineConfig } from "vite";
import { nodePolyfills } from "vite-plugin-node-polyfills";

console.log(`Running Vite with NODE_ENV=${process.env.NODE_ENV}`);

/**
 * METEOR_WALLET_BASE_URL (optional) points "Meteor Web" at another wallet origin, e.g. the
 * migration playground: `bun run build:virtuals`. Unset = production, and the output file name
 * stays meteor-near-connect.js.
 */
const walletBaseUrl = process.env.METEOR_WALLET_BASE_URL?.replace(/\/+$/, "");
if (walletBaseUrl) new URL(walletBaseUrl); // fail the build on a malformed URL
const outName = process.env.METEOR_EXECUTOR_OUT_NAME ?? "meteor-near-connect.js";

export default defineConfig(({ mode }) => ({
  plugins: [nodePolyfills()],
  root: "./",
  resolve: {
    // Local package links must resolve their transitive polyfill imports from this SDK workspace,
    // not from the linked package's physical repository path.
    preserveSymlinks: true,
    alias: {
      // This maps the package name directly to the TS source files
      "@meteorwallet/sdk": path.resolve(__dirname, "../meteor-sdk-v1/src"),
    },
  },
  define: {
    "process.env.NODE_ENV": JSON.stringify(process.env.NODE_ENV ?? mode),
    ...(walletBaseUrl ? { __METEOR_WALLET_BASE_URL__: JSON.stringify(walletBaseUrl) } : {}),
  },
  build: {
    emptyOutDir: false,
    outDir: "../../near-connect",
    rollupOptions: {
      input: {
        main: `./src/meteor-near-connect/nearConnectExecutor.ts`,
      },
      output: {
        entryFileNames: outName,
        assetFileNames: outName,
        format: "iife",
      },
      watch: {
        include: ["src/**", "../meteor-sdk-v1/src/**"],
      },
    },
  },
}));
