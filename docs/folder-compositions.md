# Folder structure guide


A composition can be a single file — or a whole project folder with a
conventional layout. The folder is the project root: media, renders, caches
and save points all live beside the composition, and relative paths resolve
from there, so a project renders identically from any working directory.

## Scaffold one

```bash
npx kino new my-video        # creates ./my-video (asks about git on a terminal; --git / --no-git to decide upfront)
npx kino my-video            # render (default output: renders/out.mp4)
npx kino preview my-video    # live studio (same /live as file compositions)
```

```
my-video/
├── index.ts       settings (output dir) + the composition (default export)
├── serve.ts       thin entry: imports the composition, calls serve()
├── assets/
│   ├── images/    poster.jpg …
│   ├── audio/     music beds, SFX
│   ├── fonts/     font files
│   └── data/      JSON / SRT sidecars
├── clips/
│   ├── raw/       source footage
│   └── selects/   chosen takes
├── tts/           synthesized voice renders (per-voice subfolders)
├── renders/       finished MP4s — gitignored
└── cache/         render/segment caches — gitignored
```

## Importing media (`kino import`)

`kino import <file…>` copies media into the right conventional subfolder
(by type: video → `clips/raw/`, images → `assets/images/`, audio →
`assets/audio/`, fonts → `assets/fonts/`, data → `assets/data/`, wav →
`tts/`) and prints the registry variable to paste into your composition:

```bash
npx kino import ~/footage/My-Clip.mp4 poster.png --dir my-video
# [kino] clips/raw/My-Clip.mp4  ->  clips.raw.myClip
# [kino] assets/images/poster.png  ->  assets.images.poster
```

Options: `--dir <folder>` (default cwd), `--to <subdir>` (override the
classification), `--force` (overwrite an existing destination).

## `index.ts` — settings + composition

The entry exports the composition as default, and may export `settings`
(typed `CompositionSettings`) to control the default output:

```ts
import { composition, text, fadeIn } from "@glitchoff/kino";
import type { CompositionSettings } from "@glitchoff/kino";

export const settings: CompositionSettings = {
  output: "renders/final.mp4",   // or outputDir: "renders" (default)
};

export default composition({ width: 1080, height: 1920 })
  .scene({ duration: 3, background: "#0f172a" }, (s) =>
    s.text("Hello", { fontSize: 64, color: "#fff", x: "center", y: "center", grow: fadeIn(0.6) })
  )
  .build();
```

Output precedence: `render()` options > CLI `-o` > `index.ts` settings >
`<outputDir>/out.mp4` (default `renders/out.mp4`).

## Auto-detected media

Everything under `assets/`, `clips/` and `tts/` is scanned recursively and
imported directly — folders mirror into nested objects, filenames are
camelCased, values are paths relative to the project root. Media is
*referenced, never copied*:

```ts
import { assets, clips, ttsMedia } from "@glitchoff/kino";

clips.raw.source;         // "clips/raw/source.mp4"
assets.images.poster;     // "assets/images/poster.jpg"
assets.audio.sfx.whoosh;  // "assets/audio/sfx/whoosh.mp3"
ttsMedia.enUs.intro;      // "tts/en-us/intro.wav"
```

Files at a group root work too (`clips/intro.mp4` → `clips.intro`). A name
collision (e.g. `poster.jpg` and `poster.png` side by side) is a load-time
error listing both paths — rename one.

The registry is named `ttsMedia` because the root export `tts` is the TTS
builder function.

Registration is implicit: the CLI/preview set the project root (the folder,
or a file's folder in single-file mode) before importing the entry. In
hand-written scripts, set `process.env.KINO_PROJECT_ROOT` or call
`registerProject(dir)` *before* importing the composition (the scaffolded
`serve.ts` shows the pattern).

## Where everything goes

| Folder | Put in it | Registry access |
| --- | --- | --- |
| `assets/images/` | stills, posters, cutouts, logos | `assets.images.<name>` |
| `assets/audio/` | music beds, SFX one-shots | `assets.audio.<name>` |
| `assets/fonts/` | font files referenced by compositions | `assets.fonts.<name>` |
| `assets/data/` | JSON, SRT sidecars, data the composition reads | `assets.data.<name>` |
| `clips/raw/` | source footage (long, unedited) | `clips.raw.<name>` |
| `clips/selects/` | chosen/trimmed takes you actually use | `clips.selects.<name>` |
| `tts/<voice>/` | synthesized lines, one subfolder per voice | `ttsMedia.<voice>.<name>` |
| `renders/` | **outputs only** — never import from here; gitignored | — (path only) |
| `cache/` | render/segment caches — gitignored, safe to delete | — |

Rules of thumb:

- **Inputs on the left, outputs on the right.** `clips/` and `assets/` are
  things you bring *in*; `renders/` is what kino produces. Never hand-edit
  anything in `renders/` or `cache/` — both are regenerable.
- **One level of grouping is enough.** Subfolders mirror into the registry,
  so `assets/audio/sfx/whoosh.mp3` → `assets.audio.sfx.whoosh`. Deeper
  nesting works but makes expressions long; group by purpose, not by date.
- **Files at a group root are fine.** `clips/intro.mp4` → `clips.intro`.
  You don't have to force everything into `raw/` or `selects/`.
- **Names become variables.** Filenames are camelCased
  (`my-source_clip.mp4` → `mySourceClip`). Two files producing the same
  variable (`poster.jpg` + `poster.png`) are a load-time error — rename one.
- **Nothing is copied.** Media can live anywhere (absolute paths, `../`
  relatives) — the folders are the suggested home and the auto-scan roots,
  not a requirement. Big source clips can stay outside the project.

## Migrating a single file

For an existing `comp.ts` with assets beside it, no code changes are needed
beyond moving things into place — file mode already roots at the file's
folder:

```bash
mkdir -p my-video/clips/raw my-video/assets/data
mv comp.ts my-video/index.ts
mv clip.mp4 my-video/clips/raw/
mv captions.srt my-video/assets/data/
npx kino my-video --dry-run   # verify, then render for real
```

Then replace hand-written paths with registry variables
(`clips.raw.clip`, `assets.data.captionsSrt`) so renames stay refactorable.
Add `serve.ts` from the scaffold template (`kino new` in a scratch folder
shows the current shape) when you want `node serve.ts` previewing.

## Save points are git

Save points are ordinary git commits (git stores the diffs), so the folder
needs to be a git repo. `kino new` never creates one implicitly: it asks on
a terminal (`--git` / `--no-git` decide upfront), and non-interactive runs
skip it. `renders/` and `cache/` are gitignored either way.

```bash
git init my-video                                    # once, if you skipped it at scaffold
npx kino version save --dir my-video "first cut"     # commit sources
npx kino version list --dir my-video                 # history
npx kino version restore <commit> --dir my-video     # auto-saves current state first
```

Restore auto-saves whatever is dirty before checking out, so a restore is
itself undoable. Undo/redo while editing in the live studio is a separate,
session-only stack (a future serve-side feature); git is the durable history.

## Single files still work

`npx kino comp.ts` is unchanged as a workflow — the project root is simply
the file's folder, so `assets/` beside it auto-register the same way, and
relative paths resolve from there.
