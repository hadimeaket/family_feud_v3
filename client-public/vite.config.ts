import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

export default defineConfig({
  base: (process.env.VITE_BASE ?? "/").trim() || "/",
  plugins: [react()],
  server: {
    allowedHosts: true,
  },
  resolve: {
    alias: {
      "@family-feud/shared": path.resolve(__dirname, "../shared/src/index.ts"),
    },
  },
});
