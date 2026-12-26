# Background removal

`removeBg` cuts an image's background out and keeps the subject as alpha. Use it
when the background is not a flat colour and a chroma key is the wrong tool.

## Use it on an image

```ts
import { composition, render } from "@glitchoff/kino";

const comp = composition({ width: 720, height: 1280, fps: 30 })
  .scene({ id: "s1", duration: 1, background: "#111" }, (s) => {
    s.image("./stall.jpg", { x: 0, y: 0, width: 720, height: 1280, fit: "cover" });
    s.image("./bowl.jpg", {
      x: 0, y: 0, width: 720, height: 1280, fit: "cover",
      removeBg: true, // default engine: u2net
      animation: { x: { from: -720, to: 0, duration: 0.45, easing: "easeOut" } },
    });
  })
  .build();

await render(comp, { output: "out.mp4", engine: "frames" });
```

## Pop-in helper

For the common "subject slides in over the previous shot, then full image reveals" edit, use `s.popOver()`:

```ts
const comp = composition({ width: 720, height: 1280, fps: 30 })
  .scene({ id: "pop", duration: 2 }, (s) => {
    s.popOver({
      base: "./stall.jpg",
      over: "./bowl.jpg",
      x: 0, y: 0, width: 720, height: 1280, fit: "cover",
      direction: "left", // left | right | up | down
      duration: 0.25,
      at: 0.4,
      removeBg: "u2net",
    });
  })
  .build();
```

It adds three layers: the base image, the background-removed cutout sliding in, and the full `over` image revealed after the slide.

Pick an engine by name:

```ts
s.image("./photo.jpg", { removeBg: "silueta" });
s.image("./photo.jpg", { removeBg: { engine: "birefnet-lite" } });
```

## Engines

Short alias or full id both work: `u2net`, `silueta`, `birefnet-lite`.

| Engine | Size | License | Speed (CPU, one 1280px photo) | Notes |
| --- | ---: | --- | ---: | --- |
| `u2net` | 168 MB | Apache-2.0 | ~0.4-1.2 s | default; fast, clean on simple/product shots |
| `silueta` | 43 MB | see upstream | ~0.5-1.8 s | smaller U2Net variant |
| `birefnet-lite` | 214 MB | MIT | ~8-58 s | best edge on busy/low-contrast backgrounds |

The numbers above are single-run CPU measurements on one machine (Windows,
ONNX Runtime CPU), not a benchmark suite. Quality depends on the photo: U2Net
and Silueta are close on simple backgrounds; BiRefNet-lite holds edges better on
busy backgrounds.

Original:

![Original photo](/images/bg-remove/pin-girl-original.jpg)

U2Net cutout:

![U2Net cutout](/images/bg-remove/pin-girl-u2net.png)

Silueta cutout:

![Silueta cutout](/images/bg-remove/pin-girl-silueta.png)

BiRefNet-lite cutout:

![BiRefNet-lite cutout](/images/bg-remove/pin-girl-birefnet-lite.png)

Original:

![Original photo](/images/bg-remove/pin-2-original.jpg)

U2Net cutout:

![U2Net cutout](/images/bg-remove/pin-2-u2net.png)

Silueta cutout:

![Silueta cutout](/images/bg-remove/pin-2-silueta.png)

BiRefNet-lite cutout:

![BiRefNet-lite cutout](/images/bg-remove/pin-2-birefnet-lite.png)

## Standalone use (tree-shakeable)

The remover is a separate subpath so apps that never use it do not pay for it:

```ts
import { removeBackground } from "@glitchoff/kino/bg-remove";

const out = await removeBackground("./photo.jpg", { engine: "u2net" });
console.log(out.path); // cached transparent PNG
```

`removeBackground` downloads the model on first use and returns a cached RGBA
PNG path. It needs `onnxruntime-node` installed in the project.

## Models and cache

- Models are downloaded on first use into `KINO_CACHE` (default
  `~/.cache/kino/models`) and reused. They are not bundled in the npm package.
- The cutout PNG is cached under `KINO_CACHE/cutouts/` by source + engine, so a
  re-render does not run inference again.
- The standalone function and the `removeBg` image option both use the same
  cache.

## GPU (CUDA)

The session tries the CUDA execution provider first and falls back to CPU
when none is available, so the same composition renders anywhere:

```ts
s.image("./photo.jpg", { removeBg: { engine: "birefnet-lite", device: "cuda" } });
s.image("./photo.jpg", { removeBg: { engine: "birefnet-lite", device: "cpu" } }); // force CPU
```

`device` is `"auto"` (default), `"cuda"`, or `"cpu"`. `"auto"` and `"cuda"`
both fall back to CPU with a warning if CUDA is missing — pick `"cpu"` to
skip the attempt (and its log line). `KINO_BG_DEVICE=cpu|cuda|auto` in the
environment overrides the default when the option is unset; an explicit
`device` always wins over the environment. CUDA needs the CUDA build of
`onnxruntime-node` for your platform plus a GPU/CUDA driver visible to it.

## Notes

- `onnxruntime-node` is loaded with a dynamic import, so it is
  only required when `removeBg` is actually used.
- `compile()` is synchronous; run background removal through `render()` or call
  `removeBackground()` yourself and pass the resulting PNG path.
- BiRefNet models output logits (sigmoid). U2Net/Silueta output probabilities
  (clipped to 0-1). The engine spec handles this per model.
