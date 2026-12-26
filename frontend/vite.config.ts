import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

// https://vite.dev/config/
// Tunnels (ngrok) for testing on other devices; add other hosts here if needed. Through a
// tunnel only the frontend port is public, so API calls are forwarded to the backend.
// Used by `npm run dev` and by `npm run pwa:test` (production build + preview, for the PWA).
const devAccess = {
  host: "0.0.0.0",
  allowedHosts: [".ngrok-free.dev", ".ngrok-free.app", ".ngrok.io", ".ngrok.app"],
  proxy: { "/api": { target: "http://localhost:5000", changeOrigin: true } },
};

export default defineConfig({
  server: devAccess,
  preview: devAccess,
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["pwa-icons/icon-192.png", "pwa-icons/icon-512.png", "pwa-icons/icon-512-maskable.png", "pwa-icons/apple-touch-icon.png"],
      manifest: {
        name: "RRS International School ERP",
        short_name: "RRS ERP",
        description: "RRS International School ERP management system",
        // Installed app opens on the ERP login (already signed-in users are sent on to
        // their dashboard); the school website stays reachable from the login link.
        // `id` stays "/" so existing installs keep the same app identity.
        id: "/",
        start_url: "/admin/login",
        display: "standalone",
        background_color: "#ffffff",
        theme_color: "#0f2a47",
        icons: [
          { src: "/pwa-icons/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/pwa-icons/icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "/pwa-icons/icon-512-maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        // App shell (JS/CSS/fonts/icons): cache-first, so repeat visits on a
        // weak rural connection load instantly. Workbox precaches these by default.
        globPatterns: ["**/*.{js,css,html,svg,png,ico}"],
        // Only PUBLIC API data (school website content) is cached for offline use. Signed-in
        // data (/api/profile/me, fees, attendance…) has the same URL for every account, so a
        // cached copy could show one user's data to the next person on a shared phone.
        runtimeCaching: [
          {
            urlPattern: /\/api\/public\/.*/,
            handler: "NetworkFirst",
            options: {
              cacheName: "api-public-cache",
              networkTimeoutSeconds: 10,
              expiration: { maxEntries: 50, maxAgeSeconds: 60 * 60 * 24 * 7 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
        // Drop app-shell files from older builds (the old "api-get-cache" is removed by the app, store.ts).
        cleanupOutdatedCaches: true,
        // Push notification handlers (public/push-sw.js).
        importScripts: ["push-sw.js"],
      },
    }),
  ],
});
