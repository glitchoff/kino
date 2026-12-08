import { readFileSync } from "node:fs";
import { getCollection } from "astro:content";
import type { APIRoute } from "astro";

/**
 * Every docs page is also served as its raw markdown file at `<slug>.md`
 * (e.g. /content.md) so agents and scripts can fetch the source directly
 * instead of parsing HTML. The markdown is the repo file verbatim,
 * relative `./x.md` links included.
 */
export async function getStaticPaths() {
  const entries = await getCollection("docs");
  return entries.map((entry) => ({
    params: { slug: entry.id },
    props: { id: entry.id },
  }));
}

export const GET: APIRoute = ({ props }) => {
  const md = readFileSync(
    new URL(`../../../docs/${props.id}.md`, import.meta.url),
    "utf8"
  );
  return new Response(md, {
    headers: { "content-type": "text/markdown; charset=utf-8" },
  });
};
