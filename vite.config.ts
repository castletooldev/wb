import path from "path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { castleShareResolver } from "./scripts/castle-share-resolver.mjs";

export default defineConfig({
  base: "./",
  plugins: [react(), castleShareResolver()],
  resolve: { alias: { "@": path.resolve(__dirname, "./src") } },
  build: { chunkSizeWarningLimit: 2000 },
});
