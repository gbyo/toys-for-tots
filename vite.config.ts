import { defineConfig } from "vite";

// Served from https://gbyo.github.io/toys-for-tots/
export default defineConfig({
  base: "./",
  build: { target: "es2019", assetsInlineLimit: 0 },
});
