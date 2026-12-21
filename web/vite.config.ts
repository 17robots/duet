import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import solid from "@solidjs/vite-plugin";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [solid()],
  resolve: {
    alias: [
      {
        find: /^@duet\/core\/(.*)$/,
        replacement: path.resolve(__dirname, "../packages/core/src/$1"),
      },
      {
        find: "@duet/core",
        replacement: path.resolve(__dirname, "../packages/core/src/index.ts"),
      },
    ],
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:4321",
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: "vendor-solid",
              test: /[\\/]node_modules[\\/](solid-js|@solidjs)[\\/]/,
            },
            {
              name: "vendor-markdown",
              test: /[\\/]node_modules[\\/](marked|dompurify)[\\/]/,
            },
            {
              name: "vendor-katex",
              test: /[\\/]node_modules[\\/]katex[\\/]/,
            },
          ],
        },
      },
    },
  },
});
