import { describe, expect, it, afterAll } from "vitest";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { extractSection, listTopics, runDocs, docsDir } from "../src/cli-docs.js";

/** Every directory this file creates, removed when it finishes. */
const made: string[] = [];
afterAll(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

function makeDocs(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "kino-docs-"));
  made.push(dir);
  mkdirSync(dir, { recursive: true });
  for (const [name, body] of Object.entries(files)) {
    writeFileSync(join(dir, `${name}.md`), body, "utf8");
  }
  return dir;
}

const RENDERING = `# Rendering

Intro line.

## The CLI

CLI body here.

## Incremental renders

Cache body here.

### Nested

Nested body.

## From code

Code body.
`;

describe("kino docs", () => {
  it("resolves a docs directory beside the module", () => {
    // Works from both src/ (checkout) and dist/ (published).
    expect(docsDir().endsWith("docs")).toBe(true);
  });

  it("lists topics with their first heading", () => {
    const dir = makeDocs({ rendering: RENDERING, cli: "# Command line\n" });
    expect(listTopics(dir)).toEqual(["cli", "rendering"]);

    const result = runDocs(undefined, undefined, dir);
    expect(result.exitCode).toBe(0);
    expect(result.output).toContain("Rendering");
    expect(result.output).toContain("Command line");
    expect(result.output).toContain("2 topics");
  });

  it("prints a whole topic", () => {
    const dir = makeDocs({ rendering: RENDERING });
    const result = runDocs("rendering", undefined, dir);
    expect(result.exitCode).toBe(0);
    expect(result.output).toContain("Cache body here.");
    expect(result.output).toContain("Intro line.");
  });

  it("accepts a topic with the .md extension", () => {
    const dir = makeDocs({ rendering: RENDERING });
    expect(runDocs("rendering.md", undefined, dir).exitCode).toBe(0);
  });

  it("extracts one section and stops at the next heading", () => {
    const dir = makeDocs({ rendering: RENDERING });
    const result = runDocs("rendering", "Incremental renders", dir);
    expect(result.exitCode).toBe(0);
    expect(result.output).toContain("Cache body here.");
    // Must not leak into the neighbouring sections.
    expect(result.output).not.toContain("CLI body here.");
    expect(result.output).not.toContain("Code body.");
  });

  it("matches a section case-insensitively on a prefix", () => {
    const dir = makeDocs({ rendering: RENDERING });
    expect(runDocs("rendering", "incremental", dir).output).toContain("Cache body here.");
  });

  it("lists available sections when one is not found", () => {
    const dir = makeDocs({ rendering: RENDERING });
    const result = runDocs("rendering", "nope", dir);
    expect(result.exitCode).toBe(1);
    expect(result.output).toContain("Incremental renders");
    expect(result.output).toContain("The CLI");
  });

  it("suggests close topics and exits non-zero for an unknown one", () => {
    const dir = makeDocs({ rendering: RENDERING, remoting: "# Remote\n" });
    const result = runDocs("rend", undefined, dir);
    expect(result.exitCode).toBe(1);
    expect(result.output).toContain("rendering");
    expect(result.output).toContain("remoting");
  });

  it("explains itself when no docs directory exists", () => {
    const result = runDocs(undefined, undefined, join(tmpdir(), "kino-docs-missing-xyz"));
    expect(result.exitCode).toBe(1);
    expect(result.output).toContain("No docs found");
  });

  it("extractSection returns undefined for a missing heading", () => {
    expect(extractSection(RENDERING, "absent")).toBeUndefined();
  });

  it("reads the real shipped docs", () => {
    const dir = docsDir();
    const topics = listTopics(dir);
    // Guard against the docs silently falling out of the package.
    expect(topics).toContain("rendering");
    expect(topics).toContain("api-reference");
    expect(runDocs("rendering", "Incremental renders", dir).output).toContain("cache: true");
  });
});
