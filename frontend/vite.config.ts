import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const apiTarget = process.env.VITE_PROXY_API_TARGET || "http://127.0.0.1:8000";
const sentryTarget = process.env.VITE_PROXY_SENTRY_TARGET || "http://127.0.0.1:8090";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/threat-designer": {
        target: apiTarget,
        changeOrigin: true,
      },
      "/settings": {
        target: apiTarget,
        changeOrigin: true,
      },
      "/admin": {
        target: apiTarget,
        changeOrigin: true,
      },
      "/health": {
        target: apiTarget,
        changeOrigin: true,
      },
      "/sentry": {
        target: sentryTarget,
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/sentry/, ""),
      },
    },
  },
});
