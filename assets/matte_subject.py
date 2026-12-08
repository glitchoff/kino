"""Matte the subject out of a single video (face + background in one plate).

Bundled with kino for `matte: true` video elements; usually invoked by
render(), not by hand:

    python matte_subject.py in.mp4 fg-alpha.webm [--model u2net_human_seg] [--feather 1.0]

Output: VP9 WebM with alpha (yuva420p) — subject pixels, transparent
elsewhere, original audio carried over. Images (png/jpg) produce a
transparent PNG instead.

The billboard stack this feeds: the same footage as the plate, billboard
captions, then this matte layer on top — the head occludes the word. No
chroma/green screen needed: the alpha comes from rembg's
human-segmentation model (u2net_human_seg by default, ~170 MB downloaded
on first run to U2NET_HOME, which kino sets under its cache root).

Requires: rembg + onnxruntime installed for the chosen interpreter
(`pip install rembg onnxruntime`), pillow, numpy, and ffmpeg/ffprobe on
PATH. Per-frame matting can shimmer at hair edges; --feather softens the
alpha edge.
"""

import argparse
import json
import os
import shutil
import subprocess
import sys

os.environ.setdefault(
    "U2NET_HOME", os.path.join(os.path.expanduser("~"), ".cache", "kino", "rembg")
)

import numpy as np
from PIL import Image, ImageFilter
# Register pip CUDA wheel DLL dirs BEFORE importing rembg/onnxruntime:
# their bin/ folders are not on the default DLL search path, and the CUDA
# provider then fails to load (cublasLt64_13.dll missing). Must run before
# the onnxruntime import inside rembg, hence the early placement.
_DLL_HANDLES = []


def _add_nvidia_dll_dirs() -> None:
    import site as _site

    dirs = []
    for root in _site.getsitepackages():
        base = os.path.join(root, "nvidia")
        if not os.path.isdir(base):
            continue
        for dirpath, _dirs, files in os.walk(base):
            if any(f.lower().endswith(".dll") for f in files):
                dirs.append(dirpath)
    for dirpath in dirs:
        try:
            _DLL_HANDLES.append(os.add_dll_directory(dirpath))
        except OSError:
            pass
    if dirs:
        os.environ["PATH"] = ";".join(dirs) + ";" + os.environ.get("PATH", "")


_add_nvidia_dll_dirs()

from rembg import new_session, remove

IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".bmp"}


def tool(name: str) -> str:
    p = shutil.which(name)
    if not p:
        sys.exit(f"{name} not on PATH (the Gyan ffmpeg build provides both)")
    return p


def probe(path: str) -> dict:
    out = subprocess.run(
        [tool("ffprobe"), "-v", "quiet", "-print_format", "json",
         "-show_streams", "-show_format", path],
        capture_output=True, text=True, check=True,
    )
    return json.loads(out.stdout)


def pick_providers(want: str):
    """onnxruntime provider list for the requested device (auto = CUDA if present)."""
    _add_nvidia_dll_dirs()
    import onnxruntime as ort

    available = ort.get_available_providers()
    if want == "cpu":
        return ["CPUExecutionProvider"]
    if "CUDAExecutionProvider" in available:
        print("matte: using CUDAExecutionProvider", flush=True)
        return ["CUDAExecutionProvider", "CPUExecutionProvider"]
    if want == "cuda":
        print("warning: CUDA provider requested but not available; falling back to CPU", file=sys.stderr)
    return None


def clean_alpha(im: Image.Image) -> Image.Image:
    """Keep only the largest foreground component and fill its holes.

    rembg sometimes sweeps nearby objects (a hat on the wall by the head)
    into the mask and drops interior regions (a bright forehead). The
    subject is one connected mass: keep its largest component, fill holes
    inside it, zero everything else.
    """
    if im.mode != "RGBA":
        return im
    try:
        from scipy import ndimage
    except ImportError:
        return im
    a = np.asarray(im.getchannel("A")).copy()
    mask = a > 128
    lab, n = ndimage.label(mask)
    if n == 0:
        return im
    if n > 1:
        sizes = ndimage.sum_labels(mask, lab, range(1, n + 1))
        mask = lab == (1 + int(np.argmax(sizes)))
    filled = ndimage.binary_fill_holes(mask)
    a[~filled] = 0
    a[filled & (a < 128)] = 255
    im.putalpha(Image.fromarray(a, mode="L"))
    return im


def feather_alpha(im: Image.Image, radius: float) -> Image.Image:
    if radius <= 0 or im.mode != "RGBA":
        return im
    alpha = im.getchannel("A").filter(ImageFilter.GaussianBlur(radius))
    im.putalpha(alpha)
    return im


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("input")
    ap.add_argument("output")
    ap.add_argument("--model", default="u2net_human_seg")
    ap.add_argument("--provider", choices=["auto", "cpu", "cuda"], default="auto",
                    help="onnxruntime execution provider (auto: CUDA when available)")
    ap.add_argument("--feather", type=float, default=1.0, help="alpha edge blur radius px")
    args = ap.parse_args()

    session = new_session(args.model, providers=pick_providers(args.provider))
    ext = os.path.splitext(args.input)[1].lower()

    if ext in IMAGE_EXTS:
        im = Image.open(args.input).convert("RGB")
        out = feather_alpha(clean_alpha(remove(im, session=session, alpha_matting=False)), args.feather)
        out.save(args.output)
        print(f"wrote {args.output} ({out.size[0]}x{out.size[1]})")
        return 0

    info = probe(args.input)
    video = next(s for s in info["streams"] if s["codec_type"] == "video")
    has_audio = any(s["codec_type"] == "audio" for s in info["streams"])
    w, h = int(video["width"]), int(video["height"])
    num, den = (video.get("avg_frame_rate") or "30/1").split("/")
    fps = float(num) / float(den) if float(den) else 30.0

    decode = subprocess.Popen(
        [tool("ffmpeg"), "-v", "error", "-i", args.input,
         "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"],
        stdout=subprocess.PIPE,
    )
    enc_args = [
        tool("ffmpeg"), "-y", "-v", "error",
        "-f", "rawvideo", "-pix_fmt", "rgba", "-s", f"{w}x{h}", "-r", str(fps), "-i", "pipe:0",
        "-i", args.input,
        "-map", "0:v",
    ]
    if has_audio:
        enc_args += ["-map", "1:a", "-c:a", "copy"]
    # Alpha survival differs by codec in ffmpeg: libvpx-vp9 silently drops
    # the alpha plane on encode (verified: yuva420p in, yuv420p out), and
    # the vendored ffmpeg 6.1 cannot decode ProRes alpha. FFV1 keeps
    # yuva420p end to end (verified round-trip) — the .mkv default.
    if args.output.lower().endswith(".mkv"):
        vcodec = ["-c:v", "ffv1", "-level", "3", "-pix_fmt", "yuva420p"]
    elif args.output.lower().endswith(".mov"):
        vcodec = ["-c:v", "prores_ks", "-pix_fmt", "yuva444p10le", "-profile:v", "4444xq"]
    else:
        vcodec = [
            "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-b:v", "0", "-crf", "25",
            "-deadline", "good", "-cpu-used", "2",
        ]
    enc_args += vcodec + ["-shortest", args.output]
    encode = subprocess.Popen(enc_args, stdin=subprocess.PIPE)

    frame_bytes = w * h * 3
    n = 0
    try:
        while True:
            raw = decode.stdout.read(frame_bytes)
            if len(raw) < frame_bytes:
                break
            im = Image.frombytes("RGB", (w, h), raw)
            cut = feather_alpha(clean_alpha(remove(im, session=session, alpha_matting=False)), args.feather)
            encode.stdin.write(np.asarray(cut).tobytes())
            n += 1
            if n % 100 == 0:
                print(f"  {n} frames…", flush=True)
    finally:
        decode.stdout.close()
        decode.wait()
        encode.stdin.close()
        encode.wait()
    if encode.returncode != 0:
        print(f"ffmpeg encode failed ({encode.returncode})", file=sys.stderr)
        return 1
    print(f"wrote {args.output} ({w}x{h} @{fps:g}fps, {n} frames)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
