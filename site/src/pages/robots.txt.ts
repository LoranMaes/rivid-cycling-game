import type { APIRoute } from "astro";
import { site } from "../content/site";

/** Everyone may read the site, AI answer engines explicitly included. */
const crawlers = ["*", "GPTBot", "OAI-SearchBot", "ChatGPT-User", "ClaudeBot", "Claude-SearchBot", "PerplexityBot", "Google-Extended", "Applebot-Extended"];

export const GET: APIRoute = () =>
  new Response(
    [...crawlers.map((agent) => `User-agent: ${agent}\nAllow: /\n`), `Sitemap: ${new URL("sitemap-index.xml", site.url).href}\n`].join("\n"),
    { headers: { "Content-Type": "text/plain; charset=utf-8" } },
  );
