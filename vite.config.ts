import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

export default defineConfig({
  plugins: [react()],
  root: "web-temp",
  publicDir: "../public",
  resolve: { alias: { "@metrazh/core": fileURLToPath(new URL("./src/core/index.ts", import.meta.url)), "@metrazh/client": fileURLToPath(new URL("./src/client/index.ts", import.meta.url)) } },
  server: { port: 5173, proxy: { "/api": "http://127.0.0.1:8787" } },
  build: { outDir: "../dist", emptyOutDir: true },
  worker: { format: "es" },
});
