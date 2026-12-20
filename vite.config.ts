import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

export default defineConfig({
  plugins: [react()],
  root: "apps/web",
  publicDir: fileURLToPath(new URL("./public", import.meta.url)),
  resolve: { alias: { "@metrazh/core": fileURLToPath(new URL("./src/core/index.ts", import.meta.url)), "@metrazh/client": fileURLToPath(new URL("./src/client/index.ts", import.meta.url)) } },
  server: { host: "127.0.0.1", port: 5173, strictPort: true, proxy: { "/api": "http://127.0.0.1:8787" } },
  build: { outDir: "../../dist", emptyOutDir: true },
  worker: { format: "es" },
});
