import { getCollection } from "astro:content";
import type { APIRoute } from "astro";

/**
 * Build-time search index: every docs page with its section headings and a
 * text body, fetched lazily by the ⌘K overlay in the Doc layout. Heading
 * ids mirror the renderer's slugger closely enough (lowercase, spaces to
 * hyphens, punctuation dropped, duplicates suffixed) that deep links land.
 */
const slugify = (s: string): string =>
  s
    .toLowerCase()
    .trim()
    .replace(/<[^>]+>/g, "")
    .replace(/[^\w\s-]/g, "")
    .replace(/\s+/g, "-");

export const GET: APIRoute = async () => {
  const base = import.meta.env.BASE_URL.replace(/\/?$/, "/");
  const entries = await getCollection("docs");

  const pages = entries.map((entry) => {
    const body = entry.body ?? "";
    const title =
      entry.data.title ?? body.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? entry.id;

    const seen = new Map<string, number>();
    const headings: { text: string; id: string }[] = [];
    for (const m of body.matchAll(/^(#{2,4})\s+(.+?)\s*#*$/gm)) {
      const text = m[2]
        .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
        .replace(/[`*_]/g, "")
        .trim();
      let id = slugify(text);
      const n = seen.get(id) ?? 0;
      seen.set(id, n + 1);
      if (n > 0) id = `${id}-${n}`;
      headings.push({ text, id });
    }

    const text = body
      .replace(/```[\s\S]*?```/g, " ")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/[#>*`_]/g, " ")
      .replace(/\s+/g, " ")
      .slice(0, 6000);

    return {
      id: entry.id,
      title,
      path: entry.id === "index" ? base : `${base}${entry.id}/`,
      headings,
      text,
    };
  });

  return new Response(JSON.stringify(pages), {
    headers: { "content-type": "application/json" },
  });
};
