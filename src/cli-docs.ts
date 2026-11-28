import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

/**
 * `kino docs` — read the shipped documentation from a terminal.
 *
 * Kino's docs are written for an agent as much as a person: they are the source
 * of truth for the API, and until this existed the only way to consult them was
 * to open a browser or read the repo. An agent working from a shell should not
 * have to guess at `duck` options from memory when `kino docs sound` answers in
 * a second.
 *
 * Docs are resolved relative to the running module so the command works both in
 * a checkout (`src/` beside `docs/`) and from the published package (`dist/`
 * beside `docs/`). `package.json` lists `docs` in `files` for that reason.
 */

/** Where `docs/` lives, relative to this module (src/ or dist/). */
export function docsDir(moduleUrl: string = import.meta.url): string {
  const here = dirname(moduleUrl.startsWith("file:") ? fileURLToPathLocal(moduleUrl) : moduleUrl);
  // Published: dist/cli-docs.js -> ../docs. Checkout: src/cli-docs.ts -> ../docs.
  return resolve(here, "../docs");
}

/** `fileURLToPath` without importing `node:url` in a CJS/ESM dual build. */
function fileURLToPathLocal(url: string): string {
  const withoutScheme = url.replace(/^file:\/\//, "");
  const decoded = decodeURIComponent(withoutScheme);
  // Windows paths arrive as /C:/... and need the leading slash dropped.
  return /^\/[a-zA-Z]:/.test(decoded) ? decoded.slice(1) : decoded;
}

/** Every doc topic, by file name without `.md`, sorted for stable output. */
export function listTopics(dir: string = docsDir()): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".md"))
    .map((f) => basename(f, ".md"))
    .sort();
}

/** The first heading line of a doc, used as its one-line description. */
function firstHeading(text: string): string {
  const line = text.split(/\r?\n/).find((l) => /^#\s+/.test(l));
  return line ? line.replace(/^#\s+/, "").trim() : "";
}

/**
 * Extract one `##` section, excluding the heading.
 *
 * Case-insensitive and matches on a prefix so `kino docs rendering --section
 * incremental` finds "Incremental renders". Returns `undefined` when nothing
 * matches, so the caller can list what is available instead of printing nothing.
 */
export function extractSection(markdown: string, name: string): string | undefined {
  const lines = markdown.split(/\r?\n/);
  const wanted = name.trim().toLowerCase();
  const start = lines.findIndex((l) => /^##\s+/.test(l) && l.replace(/^##\s+/, "").trim().toLowerCase().includes(wanted));
  if (start === -1) return undefined;

  // Walk to the next heading of the same or higher level.
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^#{1,2}\s+/.test(lines[i])) {
      end = i;
      break;
    }
  }
  return lines.slice(start + 1, end).join("\n").trim();
}

export interface DocsResult {
  /** Text to print, already formatted for a terminal. */
  output: string;
  /** Non-zero when the requested topic or section does not exist. */
  exitCode: number;
}

/** Resolves a `kino docs` invocation into printable text. */
export function runDocs(topic: string | undefined, section: string | undefined, dir: string = docsDir()): DocsResult {
  const topics = listTopics(dir);

  if (topics.length === 0) {
    return {
      output:
        `[kino] No docs found at ${dir}.\n` +
        `  The docs directory ships with the package; if you are running from a\n` +
        `  checkout, the docs live in ./docs.`,
      exitCode: 1,
    };
  }

  if (!topic) {
    const rows = topics.map((t) => {
      const text = readFileSync(join(dir, `${t}.md`), "utf8");
      return `  ${t.padEnd(20)}${firstHeading(text)}`;
    });
    return {
      output:
        `kino docs — ${topics.length} topics\n\n${rows.join("\n")}\n\n` +
        `  npx kino docs <topic>                  print a page\n` +
        `  npx kino docs <topic> --section <name>  print one section`,
      exitCode: 0,
    };
  }

  const file = join(dir, `${topic.replace(/\.md$/, "")}.md`);
  if (!existsSync(file)) {
    const close = topics.filter((t) => t.startsWith(topic.slice(0, 3).toLowerCase()));
    return {
      output:
        `[kino] No doc topic '${topic}'.\n` +
        (close.length ? `  Did you mean: ${close.join(", ")}\n` : "") +
        `  Topics: ${topics.join(", ")}`,
      exitCode: 1,
    };
  }

  const markdown = readFileSync(file, "utf8");
  if (!section) return { output: markdown.trim(), exitCode: 0 };

  const found = extractSection(markdown, section);
  if (found === undefined) {
    const headings = markdown
      .split(/\r?\n/)
      .filter((l) => /^##\s+/.test(l))
      .map((l) => `  - ${l.replace(/^##\s+/, "").trim()}`);
    return {
      output: `[kino] '${topic}' has no section matching '${section}'.\n` + headings.join("\n"),
      exitCode: 1,
    };
  }
  return { output: found, exitCode: 0 };
}
