import { defineConfig } from "astro/config";
import { visit } from "unist-util-visit";
import { remarkPreviewDirective } from "./src/plugins/preview-directive.mjs";

const BASE = "";

/**
 * Rewrites markdown links to sibling `.md` files into site routes.
 *
 * The docs are written for readers browsing the repo, so they link
 * `./api-reference.md`. On the site that file is `/kino/api-reference/`, and
 * without this the links 404.
 */
function remarkDocsLinks() {
  return (tree) => {
    visit(tree, "link", (node) => {
      // Site-only routes (no markdown behind them), linked from the docs.
      if (node.url === "./previews/") node.url = `${BASE}/previews/`;
      const match = /^\.\/([\w-]+)\.md(#.*)?$/.exec(node.url);
      // Absolute, not relative: a relative `api-reference/` inside
      // `/getting-started/` resolves to `/getting-started/api-reference/`.
      if (match) node.url = `${BASE}/${match[1]}/${match[2] ?? ""}`;
    });
  };
}

// The docs live in ../docs as plain markdown and are read in place, so there is
// one source of truth: the same files a reader finds in the repo. Deployed to
// Cloudflare Pages at the root (no base path); previews are committed static
// assets under public/previews, so the build is pure Astro.
export default defineConfig({
  outDir: "./dist",
  build: { format: "directory" },
  // The examples gallery lazily imports the committed frame-draw browser
  // bundle from public/ at runtime; keep Rollup from trying to resolve it.
  vite: {
    build: {
      rollupOptions: {
        external: ["/browser/frame-draw.js"],
      },
    },
  },
  markdown: {
    remarkPlugins: [remarkDocsLinks, remarkPreviewDirective],
  },
});
