import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // El backend (FastAPI) corre en el 8000; así el navegador lo ve en el mismo origen.
    proxy: { "/api": "http://127.0.0.1:8000" },
  },
});
