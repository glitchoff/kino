import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  COMPOSITION_SUBDIRS,
  initCompositionFolder,
  mediaVarName,
  registerProject,
  resolveCompositionInput,
  scanMediaGroup,
} from "../src/pipeline/project.js";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "kino-project-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function touch(rel: string): void {
  const full = join(root, rel);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, "x");
}

describe("resolveCompositionInput", () => {
  it("passes files through with root = file's folder", () => {
    touch("comp.ts");
    const r = resolveCompositionInput(join(root, "comp.ts"));
    expect(r.entry).toBe(join(root, "comp.ts"));
    expect(r.root).toBe(root);
    expect(r.isFolder).toBe(false);
  });

  it("finds index.ts in a folder, composition.ts as fallback", () => {
    touch("proj/index.ts");
    expect(resolveCompositionInput(join(root, "proj")).entry).toBe(join(root, "proj", "index.ts"));
    touch("proj2/composition.mjs");
    expect(resolveCompositionInput(join(root, "proj2")).entry).toBe(join(root, "proj2", "composition.mjs"));
  });

  it("throws for a folder with no entry", () => {
    mkdirSync(join(root, "empty"));
    expect(() => resolveCompositionInput(join(root, "empty"))).toThrow(/no composition entry/);
  });
});

describe("media registry scanning", () => {
  it("mirrors folders, camelCases names, returns relative paths", () => {
    registerProject(root);
    touch("clips/raw/my-source_clip.mp4");
    touch("clips/intro.mp4");
    touch("assets/images/poster.jpg");
    touch("assets/audio/sfx/whoosh.mp3");
    const clipsReg = scanMediaGroup(root, "clips") as any;
    expect(clipsReg.raw.mySourceClip).toBe("clips/raw/my-source_clip.mp4");
    expect(clipsReg.intro).toBe("clips/intro.mp4");
    const assetsReg = scanMediaGroup(root, "assets") as any;
    expect(assetsReg.images.poster).toBe("assets/images/poster.jpg");
    expect(assetsReg.audio.sfx.whoosh).toBe("assets/audio/sfx/whoosh.mp3");
  });

  it("errors on name collisions", () => {
    touch("assets/poster.jpg");
    touch("assets/poster.png");
    expect(() => scanMediaGroup(root, "assets")).toThrow(/collision/);
  });

  it("mediaVarName camelCases", () => {
    expect(mediaVarName("my-source_clip")).toBe("mySourceClip");
    expect(mediaVarName("en-us")).toBe("enUs");
    expect(mediaVarName("poster")).toBe("poster");
  });
});

describe("initCompositionFolder", () => {
  it("scaffolds the tree, starters, gitignore", () => {
    const target = join(root, "my-video");
    const res = initCompositionFolder(target);
    expect(res.starterEntry).toBe(join(target, "index.ts"));
    for (const sub of COMPOSITION_SUBDIRS) expect(existsSync(join(target, sub))).toBe(true);
    expect(existsSync(join(target, "serve.ts"))).toBe(true);
    expect(existsSync(join(target, ".gitignore"))).toBe(true);
    const gi = readFileSync(join(target, ".gitignore"), "utf8");
    expect(gi).toContain("renders/");
    // No git repo by default — scaffolding must not git-init implicitly.
    expect(existsSync(join(target, ".git"))).toBe(false);
    expect(res.gitInitialized).toBe(false);
  });

  it("creates a git repo only when asked", () => {
    const target = join(root, "with-git");
    const res = initCompositionFolder(target, { git: true });
    // git may be unavailable in some environments; then it reports false.
    if (res.gitInitialized) expect(existsSync(join(target, ".git"))).toBe(true);
  });
});
