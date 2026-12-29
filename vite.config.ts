import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// No GitHub Pages o site fica em /Claviculario-virtual/ (o workflow define
// VITE_BASE_PATH). Localmente, a raiz "/" funciona sem configuração.
export default defineConfig({
  plugins: [react()],
  base: process.env.VITE_BASE_PATH || "/",
});
