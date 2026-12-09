# Third-party licenses

Kino itself is MIT (see `LICENSE`). This file records the third-party
material kino redistributes in its npm package, so downstream users can meet
their attribution obligations without auditing the tarball.

## Bundled fonts (`assets/`, `assets/fonts/`)

146 font files ship with kino so compositions can name a family
(`fontFamily: "Bebas Neue"`) in either engine. Every family below is under
the SIL Open Font License 1.1 unless marked Apache-2.0. The full license
text for each OFL family sits beside the fonts as
`assets/fonts/<family>-OFL.txt`; Apache families ship their `LICENSE.txt`
the same way. Font files themselves are © their respective designers,
credited in those license texts.

| Family | License | Text |
| --- | --- | --- |
| Alfa Slab One | OFL 1.1 | `assets/fonts/alfaslabone-OFL.txt` |
| Archivo Black | OFL 1.1 | `assets/fonts/archivoblack-OFL.txt` |
| Audiowide | OFL 1.1 | `assets/fonts/audiowide-OFL.txt` |
| Bangers | OFL 1.1 | `assets/fonts/bangers-OFL.txt` |
| Barlow Condensed | OFL 1.1 | `assets/fonts/barlowcondensed-OFL.txt` |
| Bebas Neue | OFL 1.1 | `assets/fonts/bebasneue-OFL.txt` |
| Caveat | OFL 1.1 | `assets/fonts/caveat-OFL.txt` |
| Cinzel | OFL 1.1 | `assets/fonts/cinzel-OFL.txt` |
| DM Sans | OFL 1.1 | `assets/fonts/dmsans-OFL.txt` |
| DM Serif Display | OFL 1.1 | `assets/fonts/dmserifdisplay-OFL.txt` |
| Fira Code | OFL 1.1 | `assets/fonts/firacode-OFL.txt` |
| IBM Plex Mono | OFL 1.1 | `assets/fonts/ibmplexmono-OFL.txt` |
| JetBrains Mono | OFL 1.1 | `assets/fonts/jetbrainsmono-OFL.txt` |
| Kalam | OFL 1.1 | `assets/fonts/kalam-OFL.txt` |
| Lexend | OFL 1.1 | `assets/fonts/lexend-OFL.txt` |
| Libre Baskerville | OFL 1.1 | `assets/fonts/librebaskerville-OFL.txt` |
| Lora | OFL 1.1 | `assets/fonts/lora-OFL.txt` |
| Luckiest Guy | Apache 2.0 | `assets/fonts/luckiestguy-LICENSE.txt` |
| Manrope | OFL 1.1 | `assets/fonts/manrope-OFL.txt` |
| Merriweather | OFL 1.1 | `assets/fonts/merriweather-OFL.txt` |
| Montserrat | OFL 1.1 | `assets/fonts/montserrat-OFL.txt` |
| Noto Sans | OFL 1.1 | `assets/fonts/notosans-OFL.txt` |
| Open Sans | OFL 1.1 | `assets/fonts/opensans-OFL.txt` |
| Orbitron | OFL 1.1 | `assets/fonts/orbitron-OFL.txt` |
| Oswald | OFL 1.1 | `assets/fonts/oswald-OFL.txt` |
| Outfit | OFL 1.1 | `assets/fonts/outfit-OFL.txt` |
| Patrick Hand | OFL 1.1 | `assets/fonts/patrickhand-OFL.txt` |
| Permanent Marker | Apache 2.0 | `assets/fonts/permanentmarker-LICENSE.txt` |
| Playfair Display | OFL 1.1 | `assets/fonts/playfairdisplay-OFL.txt` |
| Poppins | OFL 1.1 | `assets/fonts/poppins-OFL.txt` |
| Roboto | OFL 1.1 | `assets/fonts/roboto-OFL.txt` |
| Rubik | OFL 1.1 | `assets/fonts/rubik-OFL.txt` |
| Sora | OFL 1.1 | `assets/fonts/sora-OFL.txt` |
| Source Serif 4 | OFL 1.1 | `assets/fonts/sourceserif4-OFL.txt` |
| Space Grotesk | OFL 1.1 | `assets/fonts/spacegrotesk-OFL.txt` |
| Space Mono | OFL 1.1 | `assets/fonts/spacemono-OFL.txt` |
| Archivo | OFL 1.1 | `assets/fonts/archivo-OFL.txt` |
| Bagel Fat One | OFL 1.1 | `assets/fonts/bagelfatone-OFL.txt` |
| Besley | OFL 1.1 | `assets/fonts/besley-OFL.txt` |
| Big Shoulders | OFL 1.1 | `assets/fonts/bigshoulders-OFL.txt` |
| Bricolage Grotesque | OFL 1.1 | `assets/fonts/bricolagegrotesque-OFL.txt` |
| Danfo | OFL 1.1 | `assets/fonts/danfo-OFL.txt` |
| Epilogue | OFL 1.1 | `assets/fonts/epilogue-OFL.txt` |
| Funnel Display | OFL 1.1 | `assets/fonts/funneldisplay-OFL.txt` |
| Gabarito | OFL 1.1 | `assets/fonts/gabarito-OFL.txt` |
| Gloock | OFL 1.1 | `assets/fonts/gloock-OFL.txt` |
| Host Grotesk | OFL 1.1 | `assets/fonts/hostgrotesk-OFL.txt` |
| Kalnia | OFL 1.1 | `assets/fonts/kalnia-OFL.txt` |
| Mona Sans | OFL 1.1 | `assets/fonts/monasans-OFL.txt` |
| Ojuju | OFL 1.1 | `assets/fonts/ojuju-OFL.txt` |
| Schibsted Grotesk | OFL 1.1 | `assets/fonts/schibstedgrotesk-OFL.txt` |
| Silkscreen | OFL 1.1 | `assets/fonts/silkscreen-OFL.txt` |
| Syne | OFL 1.1 | `assets/fonts/syne-OFL.txt` |
| Unbounded | OFL 1.1 | `assets/fonts/unbounded-OFL.txt` |
| Young Serif | OFL 1.1 | `assets/fonts/youngserif-OFL.txt` |
| Zilla Slab | OFL 1.1 | `assets/fonts/zillaslab-OFL.txt` |
| Anton (`assets/Anton-Regular.ttf`) | OFL 1.1 | Anton copyright holders (2007) |
| Inter (`assets/Inter-Regular.ttf`, `assets/Inter-Bold.ttf`) | OFL 1.1 | Inter copyright holders (rsms) |

OFL fonts may be used, embedded and redistributed in products including
videos rendered with them; they may not be sold on their own or renamed.
Apache-2.0 fonts carry the usual notice-retention terms. The registry that
maps family keys to files is `src/fonts.ts`.

## Downloaded at install time (not redistributed in the package)

- **FFmpeg (Linux):** `scripts/install-ffmpeg.mjs` downloads a GPLv3 build
  from BtbN/FFmpeg-Builds during `pnpm install` on Linux only. It is not
  part of the npm tarball. On Windows/macOS kino uses the `ffmpeg-static`
  npm dependency, whose own license terms travel with that package.
- **Chrome/Chromium:** downloaded lazily by Puppeteer for `html` elements
  when needed. Not redistributed here.
- **`gpucap`:** built from the Rust sources in this repo (`rust/`) by CI
  and attached to GitHub releases; kino's MIT terms apply to it as part of
  this project.

## npm dependencies

Runtime and dev dependencies (listed in `package.json`) ship under their
own licenses, which travel with each package in `node_modules`. Notable
ones: `skia-canvas` (BSD 3-Clause), `tar` / `xz-decompress` (MIT),
`ffmpeg-static` (MIT wrapper around the FFmpeg binary above), Takumi,
Puppeteer, Piper via subprocess at render time (not bundled).
