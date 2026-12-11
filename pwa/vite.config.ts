import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";

const src = fileURLToPath(new URL("./src", import.meta.url));
const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __BUILD_ID__: JSON.stringify(new Date().toISOString()),
  },
  resolve: {
    alias: [
      { find: /^next\/navigation$/, replacement: `${src}/shims/next-navigation.ts` },
      { find: /^next\/link$/, replacement: `${src}/shims/next-link.tsx` },
      { find: /^@\//, replacement: `${src}/` },
    ],
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["icon.svg", "apple-touch-icon.png"],
      manifest: {
        name: "Abundance Local",
        short_name: "Abundance",
        description: "Offline GTD + Critical Path task manager. Data stays on this device.",
        start_url: "/",
        scope: "/",
        display: "standalone",
        background_color: "#1a1d23",
        theme_color: "#1a1d23",
        // Installed web app appears in Android's share sheet (Chrome); opens the Save to Links form.
        share_target: { action: "/share", method: "GET", params: { title: "title", text: "text", url: "url" } },
        icons: [
          { src: "icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "icon-512-maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        navigateFallback: "/index.html",
        globPatterns: ["**/*.{js,css,html,svg,png,woff2}"],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
      },
    }),
  ],
});
