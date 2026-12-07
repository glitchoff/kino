# Bundled fonts

Curated free fonts kino ships so compositions can name a family
(`fontFamily: "Bebas Neue"`) instead of knowing a path. Weights and italics
are separate TTF files; pick an exact face with `fontFile`, or a weight with
`fontStyle: "700"` in the frame engine.

Licenses: every family here is SIL Open Font License 1.1 unless noted; the
license text sits beside the files as `<family>-OFL.txt`. `Luckiest Guy`
and `Permanent Marker` are Apache 2.0 in the Google Fonts repo
(`<family>-LICENSE.txt`). The first batch (Bebas Neue, Poppins, Bangers,
Patrick Hand, Kalam, Space Mono, Barlow Condensed, Archivo Black, Alfa Slab
One) came from `google/fonts` `ofl/`; the rest are static instances served
by the Google Fonts CSS API.

No Japanese faces are bundled (4–10 MB each); a composition that needs CJK
should pass its own `fontFile`.
