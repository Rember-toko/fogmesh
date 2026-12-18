import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

// In dev, /api and /results are proxied to the deployed CloudFront site (set FOGMESH_URL).
const target = process.env.FOGMESH_URL;

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["icons/icon.svg"],
      manifest: {
        name: "FogMesh: fog & smog co-pilot",
        short_name: "FogMesh",
        description: "Crowd-sensed fog and smog warnings for the Delhi–Agra corridor",
        theme_color: "#0b1020",
        background_color: "#0b1020",
        display: "standalone",
        start_url: "/drive",
        icons: [
          { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "/icons/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
        ],
      },
      workbox: {
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/api\//, /^\/results\//],
        globPatterns: ["**/*.{js,css,html,svg,png,woff2}"],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        runtimeCaching: [
          { urlPattern: /\/config\.json$/, handler: "NetworkFirst" },
          { urlPattern: /\/precomputed\//, handler: "StaleWhileRevalidate" },
        ],
      },
    }),
  ],
  server: {
    fs: { allow: [".."] },
    proxy: target ? { "/api": { target, changeOrigin: true }, "/results": { target, changeOrigin: true }, "/config.json": { target, changeOrigin: true } } : undefined,
  },
  build: { chunkSizeWarningLimit: 2500, sourcemap: false },
});
