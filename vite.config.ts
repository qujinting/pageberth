import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    watch: {
      // Editing tools briefly create/remove dot-tmpdir folders; watching them can crash chokidar on Windows.
      ignored: ["**/*.tmpdir/**", "**/.dsh/**", "**/dist/**", "**/data-dev/**", "**/.deploy-stage/**", "**/public/fonts/**"],
    },
    proxy: {
      "/api": { target: "http://127.0.0.1:3100", changeOrigin: false },
      "/oauth": { target: "http://127.0.0.1:3100", changeOrigin: false },
      "/mcp": { target: "http://127.0.0.1:3100", changeOrigin: false },
      "/.well-known": { target: "http://127.0.0.1:3100", changeOrigin: false },
      "/collab": { target: "ws://127.0.0.1:3100", ws: true, changeOrigin: false },
      "^/s/[^/]+/api": { target: "http://127.0.0.1:3100", changeOrigin: false },
      "^/s/[^/]+/collab": { target: "ws://127.0.0.1:3100", ws: true, changeOrigin: false },
    },
  },
  build: {
    outDir: "dist",
    sourcemap: false,
    chunkSizeWarningLimit: 2200,
  },
});
