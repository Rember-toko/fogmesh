import { defineConfig, Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

// ONNX Runtime Web's .wasm (29 MB with WebGPU) is loaded at runtime from `ortBase` (default: jsDelivr, pinned version),
// so the copy Vite would emit is dropped: it is above Amplify's and Lambda's per-response limits and would slow every deploy.
const dropOrtWasm = (): Plugin => ({
  name: "fogmesh-drop-ort-wasm",
  generateBundle(_o, bundle) { for (const k of Object.keys(bundle)) if (/ort-wasm[^/]*\.wasm$/.test(k)) delete bundle[k]; },
});

// In dev, /api, /results and /config.json are proxied to FOGMESH_URL (local mode or the AWS site; the AWS map key
// also allows http://localhost:5173).
const target = process.env.FOGMESH_URL;

export default defineConfig({
  worker: { format: "es", plugins: () => [dropOrtWasm()] },
  plugins: [
    dropOrtWasm(),
    react(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["icons/icon.svg"],
      manifest: {
        name: "FogMesh: fog & smog co-pilot",
        short_name: "FogMesh",
        description: "Crowd-sensed fog and smog warnings for the Delhi–Agra corridor",
        theme_color: "#f5f5f7",
        background_color: "#f5f5f7",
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
        globIgnores: ["**/models/**", "**/samples/**"],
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
    // Cross-origin isolation lets ONNX Runtime Web use multi-threaded WASM (SharedArrayBuffer). Same headers in production.
    headers: { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" },
    proxy: target ? { "/api": { target, changeOrigin: true }, "/results": { target, changeOrigin: true }, "/config.json": { target, changeOrigin: true } } : undefined,
  },
  build: { chunkSizeWarningLimit: 2500, sourcemap: false },
});
