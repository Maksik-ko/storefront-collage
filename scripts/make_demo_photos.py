#!/usr/bin/env python3
"""Создаёт собственные демонстрационные фото в public/demo/ (синтетические рисунки, без сторонних материалов).

Запуск: python3 scripts/make_demo_photos.py   (нужен Pillow). Результат детерминирован.
- mug.jpg, tshirt.jpg, sneakers.webp, backpack.png — «товары» на цветном фоне;
- lamp-portrait-exif6.jpg — пиксели лежат горизонтально 900×600, EXIF Orientation=6 (повернуть на 90° по часовой):
  браузер должен показать портрет 600×900 с красной меткой сверху;
- broken.jpg — обрезанный JPEG (заголовок есть, данных нет).
"""
from pathlib import Path
from PIL import Image, ImageDraw

OUT = Path("public/demo")
OUT.mkdir(parents=True, exist_ok=True)

def canvas(w, h, bg):
    im = Image.new("RGB", (w, h), bg)
    d = ImageDraw.Draw(im)
    for i in range(0, h, 12):  # мягкий градиент-«студийный фон»
        shade = tuple(max(0, c - i * 30 // h) for c in bg)
        d.rectangle([0, i, w, i + 12], fill=shade)
    return im, d

def mug():
    im, d = canvas(1200, 900, (232, 214, 190))
    d.ellipse([380, 700, 820, 780], fill=(190, 170, 150))
    d.rounded_rectangle([420, 300, 760, 740], 40, fill=(38, 84, 124))
    d.ellipse([720, 400, 900, 620], outline=(38, 84, 124), width=36)
    d.rectangle([470, 420, 710, 470], fill=(244, 196, 64))
    return im

def tshirt():
    im, d = canvas(1000, 1000, (214, 228, 222))
    d.polygon([(300, 220), (420, 180), (580, 180), (700, 220), (820, 360), (720, 430), (680, 380), (680, 820), (320, 820), (320, 380), (280, 430), (180, 360)], fill=(212, 72, 72))
    d.ellipse([440, 160, 560, 240], fill=(214, 228, 222))
    d.rectangle([430, 420, 570, 470], fill=(255, 255, 255))
    return im

def sneakers():
    im, d = canvas(1400, 800, (240, 236, 228))
    for dx in (0, 520):
        d.rounded_rectangle([200 + dx, 380, 700 + dx, 560], 70, fill=(60, 60, 64))
        d.rectangle([200 + dx, 520, 720 + dx, 580], fill=(250, 250, 250))
        d.line([(320 + dx, 420), (560 + dx, 420)], fill=(250, 200, 60), width=14)
    return im

def backpack():
    im = Image.new("RGBA", (900, 1100), (0, 0, 0, 0))  # PNG с прозрачностью: фон баннера должен быть виден
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([200, 220, 700, 980], 120, fill=(46, 125, 80, 255))
    d.rounded_rectangle([280, 560, 620, 900], 60, fill=(36, 100, 64, 255))
    d.arc([330, 100, 570, 340], 180, 360, fill=(30, 30, 30, 255), width=30)
    return im

def lamp_rotated():
    # Нарисовать портрет 600×900 с красной меткой сверху, затем повернуть пиксели на 90° против часовой
    # (так хранит снимок камера, повёрнутая вбок) и записать EXIF Orientation=6.
    im, d = canvas(600, 900, (40, 40, 52))
    d.rectangle([0, 0, 600, 60], fill=(220, 30, 30))          # метка «верх»
    d.polygon([(300, 180), (480, 420), (120, 420)], fill=(250, 214, 120))
    d.rectangle([285, 420, 315, 760], fill=(200, 200, 210))
    d.rectangle([180, 760, 420, 800], fill=(200, 200, 210))
    stored = im.transpose(Image.Transpose.ROTATE_90)  # 900×600, метка теперь слева
    exif = Image.Exif()
    exif[0x0112] = 6
    stored.save(OUT / "lamp-portrait-exif6.jpg", quality=88, exif=exif.tobytes())

mug().save(OUT / "mug.jpg", quality=88)
tshirt().save(OUT / "tshirt.jpg", quality=88)
sneakers().save(OUT / "sneakers.webp", quality=85)
backpack().save(OUT / "backpack.png", optimize=True)
lamp_rotated()
data = (OUT / "mug.jpg").read_bytes()
(OUT / "broken.jpg").write_bytes(data[:700])
for p in sorted(OUT.iterdir()):
    print(p.name, p.stat().st_size)
