import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

/**
 * The website is a static single-page site. It builds into `website/dist`,
 * which is exactly what `firebase.json` serves — never the Electron project
 * root, and never `src/`.
 */
export default defineConfig({
  plugins: [react()],
  // Firebase Hosting serves the site from the domain root.
  base: "/",
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2022",
    cssMinify: true,
    reportCompressedSize: false
  },
  server: {
    port: 5174
  },
  preview: {
    port: 4174
  }
});
