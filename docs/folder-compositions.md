# Folder compositions

A composition can be a single file — or a whole project folder with a
conventional layout. The folder is the project root: media, renders, caches
and save points all live beside the composition, and relative paths resolve
from there, so a project renders identically from any working directory.

## Scaffold one

```bash
npx kino new my-video        # creates ./my-video (+ a git repo, if git exists)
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

## Save points are git

`kino new` initializes a git repo, so save points are ordinary commits
(git stores the diffs). `renders/` and `cache/` are gitignored.

```bash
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
