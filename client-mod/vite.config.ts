import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  base: (process.env.VITE_BASE ?? "/").trim() || "/",
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["apple-touch-icon.png"],
      manifest: {
        name: "Family Feud Mod",
        short_name: "FF Mod",
        description: "Moderator UI for local Family Feud",
        start_url: (process.env.VITE_BASE ?? "/").trim() || "/",
        scope: (process.env.VITE_BASE ?? "/").trim() || "/",
        display: "standalone",
        background_color: "#ffffff",
        theme_color: "#ffffff",
        icons: [
          {
            src: "pwa-192x192.png",
            sizes: "192x192",
            type: "image/png",
          },
          {
            src: "pwa-512x512.png",
            sizes: "512x512",
            type: "image/png",
          },
        ],
      },
    }),
  ],
  server: {
    allowedHosts: true,
  },
  resolve: {
    alias: {
      "@family-feud/shared": path.resolve(__dirname, "../shared/src/index.ts"),
    },
  },
});
