import sitemap from "@astrojs/sitemap";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";

export default defineConfig({
  site: process.env.SITE_URL ?? "https://rivid.app",
  output: "static",
  integrations: [sitemap()],
  image: { layout: "constrained" },
  prefetch: false,
  vite: { plugins: [tailwindcss()] },
});
