#!/usr/bin/env python3
"""Regenerate the web-optimised images in img/ from the originals in img/source/.

Run this after dropping a new photograph into img/source/:

    python3 tools/optimize-images.py

Requires Pillow (`pip install Pillow`). It never crops, rotates, recolours or
otherwise alters a photograph — it only resizes proportionally and re-encodes.
The one exception is the link preview, img/og.jpg, which shows part of one.

For every img/source/<name>.<ext> it writes:
    img/<name>.webp      full-size, capped at MAX_W
    img/md/<name>.webp   capped at MED_W
    img/sm/<name>.webp   capped at SMALL_W

index.html uses a few of these for its fixed pictures. Product photographs come
from the App and are never made here.

The logo is handled separately: it is only ever drawn ~54px tall, so it is
capped at LOGO_H and keeps its alpha channel.
"""

import sys
from pathlib import Path

try:
    from PIL import Image
except ImportError:
    sys.exit("Pillow is required:  pip install Pillow")

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "img" / "source"
IMG = ROOT / "img"
SM = IMG / "sm"
MD = IMG / "md"

MAX_W = 1400      # enough for a 2x hero on a 1440px-wide desktop
MED_W = 960       # enough for a 2x product card on a phone
SMALL_W = 560     # enough for a 2x product card on desktop (~280px wide)
QUALITY = 80
MED_QUALITY = 79
SMALL_QUALITY = 78
LOGO_H = 220      # the logo is never drawn taller than ~54px
LOGO_QUALITY = 90
OG_SOURCE = "p5"  # the photograph in the link preview
OG_SIZE = (1200, 630)          # the wide shape messaging apps show whole
OG_TOP = 170                   # where the visible part starts, in the original
OG_GROUND = (0xFB, 0xF8, 0xF4)  # --ground in styles.css
OG_LOGO_W = 440


def resize(im, max_w=None, max_h=None):
    w, h = im.size
    scale = 1.0
    if max_w:
        scale = min(scale, max_w / w)
    if max_h:
        scale = min(scale, max_h / h)
    if scale >= 1.0:
        return im
    return im.resize((round(w * scale), round(h * scale)), Image.LANCZOS)


def kb(path):
    return path.stat().st_size / 1024


def make_og_image():
    """The picture for link previews: the logo beside the photograph.

    A tall photograph on its own is cut by the apps wherever they like, often
    through the face. Both halves are the originals, only scaled, and the
    photograph is cut to its panel here instead. Social platforms prefer JPEG or
    PNG over WebP, hence the separate file.
    """
    photo, mark = SRC / f"{OG_SOURCE}.webp", SRC / "logo.png"
    if not photo.exists() or not mark.exists():
        return
    w, h = OG_SIZE
    half = w // 2
    out = Image.new("RGB", OG_SIZE, OG_GROUND)
    with Image.open(photo) as im:
        part = im.convert("RGB").crop((0, OG_TOP, im.width, OG_TOP + round(im.width * h / half)))
        out.paste(part.resize((half, h), Image.LANCZOS), (half, 0))
    with Image.open(mark) as im:
        logo = im.convert("RGBA")
        logo = resize(logo.crop(logo.getchannel("A").getbbox()), max_w=OG_LOGO_W)
        out.paste(logo, ((half - logo.width) // 2, (h - logo.height) // 2), logo)
    out.save(IMG / "og.jpg", "JPEG", quality=85, optimize=True, progressive=True)
    print(f"og.jpg        {w}x{h} {kb(IMG / 'og.jpg'):.0f}kB (logo beside {OG_SOURCE})")


def main():
    if not SRC.is_dir():
        sys.exit(f"no source directory: {SRC}")
    SM.mkdir(parents=True, exist_ok=True)
    MD.mkdir(parents=True, exist_ok=True)

    photos = sorted(p for p in SRC.iterdir()
                    if p.suffix.lower() in {".png", ".jpg", ".jpeg", ".webp", ".tif", ".tiff"}
                    and p.stem != "logo")

    total_before = total_after = 0.0

    for src in photos:
        with Image.open(src) as im:
            im = im.convert("RGB")
            full = resize(im, max_w=MAX_W)
            out = IMG / f"{src.stem}.webp"
            full.save(out, "WEBP", quality=QUALITY, method=6)

            # Only worth a separate rendition if it is genuinely narrower than
            # the full-size file — otherwise it would be a near-identical copy.
            out_md = MD / f"{src.stem}.webp"
            if MED_W < full.size[0]:
                resize(im, max_w=MED_W).save(out_md, "WEBP", quality=MED_QUALITY, method=6)
            elif out_md.exists():
                out_md.unlink()

            small = resize(im, max_w=SMALL_W)
            out_sm = SM / f"{src.stem}.webp"
            small.save(out_sm, "WEBP", quality=SMALL_QUALITY, method=6)

        md_kb = kb(out_md) if out_md.exists() else 0
        before, after = kb(src), kb(out) + md_kb + kb(out_sm)
        total_before += before
        total_after += after
        print(f"{src.name:14s} {im.size[0]}x{im.size[1]} {before:8.0f}kB"
              f"  ->  {full.size[0]}x{full.size[1]} {kb(out):6.0f}kB"
              f"  + md {md_kb:5.0f}kB + sm {kb(out_sm):5.0f}kB")

    make_og_image()

    logo_src = next((SRC / f"logo{e}" for e in (".png", ".webp", ".jpg")
                     if (SRC / f"logo{e}").exists()), None)
    if logo_src:
        with Image.open(logo_src) as im:
            im = im.convert("RGBA")
            logo = resize(im, max_h=LOGO_H)
            out = IMG / "logo.png"
            logo.save(out, "PNG", optimize=True)
            # small square mark for the browser tab / home screen
            icon = resize(im, max_w=180, max_h=180)
            canvas = Image.new("RGBA", (180, 180), (0, 0, 0, 0))
            canvas.paste(icon, ((180 - icon.width) // 2, (180 - icon.height) // 2), icon)
            canvas.save(IMG / "icon.png", "PNG", optimize=True)
        before, after = kb(logo_src), kb(out) + kb(IMG / "icon.png")
        total_before += before
        total_after += after
        print(f"{logo_src.name:14s} {im.size[0]}x{im.size[1]} {before:8.0f}kB"
              f"  ->  {logo.size[0]}x{logo.size[1]} {kb(out):6.0f}kB"
              f"  + icon 180x180 {kb(IMG / 'icon.png'):5.0f}kB")

    print(f"\ntotal {total_before/1024:.2f} MB  ->  {total_after/1024:.2f} MB"
          f"  ({100 * (1 - total_after / total_before):.0f}% smaller)")


if __name__ == "__main__":
    main()
