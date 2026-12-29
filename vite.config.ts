import { defineConfig } from "vite";

// https://vite.dev/config/
export default defineConfig(() => ({
  clearScreen: false,
  server: {
    port: 3000,
    host: "0.0.0.0",
    allowedHosts: true,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
}));
