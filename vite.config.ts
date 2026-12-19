import {defineConfig} from "vite";
import react from "@vitejs/plugin-react";
import {resolve} from "node:path";
export default defineConfig({
  plugins: [react()], root: resolve("client"),envDir: process.cwd(),
  resolve: {alias: {"@":resolve("client/src"), "@shared":resolve("shared")}},
  build: {outDir:resolve("dist/public"), emptyOutDir:true},
});
