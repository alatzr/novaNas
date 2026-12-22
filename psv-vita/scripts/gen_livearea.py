#!/usr/bin/env python3
"""Generate Obsidian Smoked Glass + Warm Champagne LiveArea assets (8-bit indexed PNGs) for NovaVita.vpk."""

import os
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCE_SYS = os.path.join(ROOT, "sce_sys")
CONTENTS = os.path.join(SCE_SYS, "livearea", "contents")
os.makedirs(CONTENTS, exist_ok=True)

BG_VOID = (11, 13, 19)
GLASS = (20, 24, 36)
GOLD = (212, 180, 131)
GOLD_DIM = (120, 100, 72)
PEARL = (245, 242, 235)
MUTED = (141, 150, 168)


def load_font(size: int):
    for p in (
        "/usr/share/fonts/google-noto-sans-sc-fonts/NotoSansSC-Medium.otf",
        "/usr/share/fonts/google-droid-sans-fonts/DroidSansFallbackFull.ttf",
        "/usr/share/fonts/dejavu-sans-fonts/DejaVuSans-Bold.ttf",
    ):
        if os.path.isfile(p):
            try:
                return ImageFont.truetype(p, size)
            except Exception:
                pass
    return ImageFont.load_default()


def save_indexed(img: Image.Image, path: str):
    # Vita LiveArea strictly requires 8-bit indexed palette PNGs!
    pal = img.convert("RGB").quantize(colors=256, method=Image.Quantize.MEDIANCUT)
    pal.save(path, format="PNG", optimize=True)
    chk = Image.open(path)
    assert chk.mode == "P", f"{path} is mode {chk.mode}, expected P"
    print(f"Saved {path} ({chk.size[0]}x{chk.size[1]}, mode={chk.mode})")


def draw_star_glyph(draw: ImageDraw.ImageDraw, cx: int, cy: int, r: int, color):
    pts = [
        (cx, cy - r),
        (cx + int(r * 0.28), cy - int(r * 0.28)),
        (cx + r, cy),
        (cx + int(r * 0.28), cy + int(r * 0.28)),
        (cx, cy + r),
        (cx - int(r * 0.28), cy + int(r * 0.28)),
        (cx - r, cy),
        (cx - int(r * 0.28), cy - int(r * 0.28)),
    ]
    draw.polygon(pts, fill=color)


def make_icon0():
    w, h = 128, 128
    img = Image.new("RGB", (w, h), BG_VOID)
    d = ImageDraw.Draw(img)
    for y in range(h):
        shade = int(11 + 14 * (y / h))
        d.line([(0, y), (w, y)], fill=(shade, shade + 2, shade + 8))
    d.ellipse((14, 14, 114, 114), fill=GLASS, outline=GOLD, width=3)
    d.ellipse((22, 22, 106, 106), outline=GOLD_DIM, width=1)
    draw_star_glyph(d, 64, 52, 22, GOLD)
    f = load_font(16)
    txt = "NOVA"
    bb = d.textbbox((0, 0), txt, font=f)
    tw = bb[2] - bb[0]
    d.text((64 - tw // 2, 82), txt, font=f, fill=PEARL)
    save_indexed(img, os.path.join(SCE_SYS, "icon0.png"))


def make_bg():
    w, h = 840, 500
    img = Image.new("RGB", (w, h), BG_VOID)
    d = ImageDraw.Draw(img)
    for y in range(h):
        t = y / float(h)
        r = int(11 + 12 * t)
        g = int(13 + 13 * t)
        b = int(19 + 20 * t)
        d.line([(0, y), (w, y)], fill=(r, g, b))
    # Subtle radial warm champagne glow rings
    for i, alpha_r in enumerate((320, 240, 170)):
        c = (28 + i * 7, 26 + i * 6, 30 + i * 4)
        d.ellipse((420 - alpha_r, 250 - alpha_r, 420 + alpha_r, 250 + alpha_r), outline=c, width=2)
    # Smoked glass top/bottom bars
    d.rectangle((48, 36, w - 48, 38), fill=GOLD_DIM)
    d.rectangle((48, h - 38, w - 48, h - 36), fill=GOLD_DIM)
    ft = load_font(42)
    fs = load_font(20)
    t1 = "NovaVita"
    b1 = d.textbbox((0, 0), t1, font=ft)
    d.text((420 - (b1[2] - b1[0]) // 2, 74), t1, font=ft, fill=PEARL)
    t2 = "阅读 · 游戏 · 影音 · 桌搭  |  NovaNAS 伴侣"
    b2 = d.textbbox((0, 0), t2, font=fs)
    d.text((420 - (b2[2] - b2[0]) // 2, 412), t2, font=fs, fill=MUTED)
    save_indexed(img, os.path.join(CONTENTS, "bg.png"))


def make_startup():
    w, h = 280, 158
    img = Image.new("RGB", (w, h), GLASS)
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((4, 4, w - 4, h - 4), radius=18, fill=GLASS, outline=GOLD, width=3)
    draw_star_glyph(d, 72, 79, 26, GOLD)
    ft = load_font(30)
    fs = load_font(15)
    d.text((112, 46), "进入", font=ft, fill=PEARL)
    d.text((112, 86), "NovaNAS", font=fs, fill=GOLD)
    save_indexed(img, os.path.join(CONTENTS, "startup.png"))


def make_template_xml():
    xml = """<?xml version="1.0" encoding="utf-8"?>
<livearea style="a1" format-ver="01.00" content-rev="1">
  <livearea-background>
    <image>bg.png</image>
  </livearea-background>
  <gate>
    <startup-image>startup.png</startup-image>
  </gate>
</livearea>
"""
    p = os.path.join(CONTENTS, "template.xml")
    with open(p, "w", encoding="utf-8") as f:
        f.write(xml)
    print(f"Saved {p}")


if __name__ == "__main__":
    make_icon0()
    make_bg()
    make_startup()
    make_template_xml()
