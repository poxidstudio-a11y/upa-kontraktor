"""Buat ikon aplikasi (PWA/Android/iOS) dari LOGO.jpg: ambil simbol rumah di kiri, taruh di kanvas gelap persegi."""
import sys
from PIL import Image

src, outdir = sys.argv[1], sys.argv[2]
logo = Image.open(src).convert("RGB")
w, h = logo.size
mark = logo.crop((0, 0, int(w * 0.385), h))  # simbol rumah emas
bg = (0, 0, 0)  # sama dengan latar LOGO.jpg

def make(size, pad_ratio, name):
    canvas = Image.new("RGB", (size, size), bg)
    inner = int(size * (1 - 2 * pad_ratio))
    m = mark.copy()
    m.thumbnail((inner, inner), Image.LANCZOS)
    canvas.paste(m, ((size - m.width) // 2, (size - m.height) // 2))
    canvas.save(f"{outdir}/{name}", "PNG", optimize=True)

make(192, 0.14, "icon-192.png")
make(512, 0.14, "icon-512.png")
make(512, 0.24, "maskable-512.png")   # area aman ikon adaptif Android
make(180, 0.14, "apple-touch-icon.png")
print("ok")

# Ikon launcher Android (jika folder android ada)
import os
res = os.path.join(os.path.dirname(os.path.abspath(outdir)), "..", "android", "app", "src", "main", "res")
res = os.path.normpath(res)
if os.path.isdir(os.path.dirname(res)):
    for density, px in {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}.items():
        d = os.path.join(res, f"mipmap-{density}")
        os.makedirs(d, exist_ok=True)
        make_to = os.path.join(d, "ic_launcher.png")
        canvas = Image.new("RGB", (px, px), bg)
        m = mark.copy(); inner = int(px * 0.76); m.thumbnail((inner, inner), Image.LANCZOS)
        canvas.paste(m, ((px - m.width) // 2, (px - m.height) // 2))
        canvas.save(make_to, "PNG", optimize=True)
    print("android icons ok")
