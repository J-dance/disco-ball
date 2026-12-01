import { fileURLToPath, URL } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type Plugin } from "vite";

/** Placeholder used for absolute URLs in index.html (canonical, Open Graph, JSON-LD). */
const SITE_URL_TOKEN = "%SITE_URL%";

/**
 * SEO files that need the deployed origin. Set `SITE_URL` (e.g.
 * `SITE_URL=https://disco-ball.example.workers.dev npm run build`, or in the
 * Cloudflare build environment) and the build fills it into index.html and
 * emits `robots.txt` and `sitemap.xml`. Without it, every line of index.html
 * that needs an absolute URL is dropped, rather than shipping a broken one.
 */
function seo(siteUrl: string): Plugin {
  return {
    name: "seo",
    transformIndexHtml: {
      // Before Vite's own %ENV% substitution, which would otherwise see the token.
      order: "pre",
      handler(html) {
        if (siteUrl) return html.replaceAll(SITE_URL_TOKEN, siteUrl);
        return html
          .split("\n")
          .filter((line) => !line.includes(SITE_URL_TOKEN))
          .join("\n");
      },
    },
    generateBundle() {
      if (!siteUrl) {
        this.warn("SITE_URL is not set: canonical, Open Graph URLs and sitemap.xml are left out.");
      }
      this.emitFile({
        type: "asset",
        fileName: "robots.txt",
        source: ["User-agent: *", "Allow: /", ...(siteUrl ? [`Sitemap: ${siteUrl}/sitemap.xml`] : []), ""].join("\n"),
      });
      if (siteUrl) {
        this.emitFile({
          type: "asset",
          fileName: "sitemap.xml",
          source: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>${siteUrl}/</loc></url>\n</urlset>\n`,
        });
      }
    },
  };
}

export default defineConfig(({ mode }) => {
  const siteUrl = (loadEnv(mode, process.cwd(), "").SITE_URL ?? "").trim().replace(/\/+$/, "");
  return {
    plugins: [react(), tailwindcss(), seo(siteUrl)],
    resolve: {
      alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
    },
  };
});
