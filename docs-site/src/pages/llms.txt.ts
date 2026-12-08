import { getCollection } from "astro:content";
import type { APIRoute } from "astro";

/**
 * llms.txt: a plain-text index of the docs for agents and scripts. Every
 * page lists its HTML route and its raw-markdown twin (append .md), with a
 * one-line summary taken from the first paragraph under the H1.
 */
export const GET: APIRoute = async () => {
  const base = import.meta.env.BASE_URL.replace(/\/?$/, "/");
  const entries = await getCollection("docs");
  const order = [
    "index", "getting-started", "compositions", "content", "look", "sound",
    "checking", "rendering", "cli", "api-reference", "schema-reference",
    "studio",
  ];
  const rank = (id: string) => {
    const i = order.indexOf(id);
    return i === -1 ? order.length : i;
  };

  const lines: string[] = [
    "# Kino",
    "",
    "> Kino is a TypeScript library that renders video compositions to MP4 through FFmpeg (filter-graph compiler or frame engine).",
    "",
    "Each section below links the HTML page first, then the same page as raw markdown (append .md). Fetch the .md URL for the plain source an agent can read directly; relative links inside it resolve the same way.",
    "",
  ];

  for (const entry of [...entries].sort((a, b) => rank(a.id) - rank(b.id))) {
    const body = entry.body ?? "";
    const title =
      entry.data.title ?? body.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? entry.id;
    const afterH1 = body.replace(/^#\s+.+\n/, "");
    const summary = (afterH1.match(/^[^\s#>\-|`].*$/m)?.[0] ?? "")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/\s+/g, " ")
      .slice(0, 160);
    const page = entry.id === "index" ? base : `${base}${entry.id}/`;
    const md = `${base}${entry.id}.md`;
    lines.push(`## ${title}`, `- HTML: ${page}`, `- Markdown: ${md}`);
    if (summary) lines.push(`- ${summary.endsWith(".") ? summary : `${summary}…`}`);
    lines.push("");
  }

  lines.push(
    "## Also",
    `- Examples gallery (some play live on canvas): ${base}examples/`,
    `- Transition & animation previews: ${base}previews/`,
    ""
  );

  return new Response(lines.join("\n"), {
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
};
