"""Build public/brand/kheaw-blank.webp: the brand mark with its face lifted off.

The login page's Kheaw (src/components/auth/KheawBuddy.tsx) changes expression,
so the eyes, cheeks and mouth are drawn live over the body. The body itself is
the committed artwork untouched: only the face area is filled, by letting the
surrounding jelly colour flow in (Laplace fill).

    python scripts/build-kheaw-blank.py
"""
from PIL import Image, ImageDraw, ImageFilter
import numpy as np

SOURCE = 'public/brand/kheaw-mark.png'
TARGET = 'public/brand/kheaw-blank.webp'
# Ellipses in the 960px artwork: left, top, right, bottom.
FACE = [(210, 470, 366, 660), (574, 470, 730, 660),   # eyes
        (150, 612, 274, 700), (664, 612, 788, 700),   # cheeks
        (366, 572, 572, 748)]                         # mouth

art = Image.open(SOURCE).convert('RGBA')
mask = Image.new('L', art.size, 0)
draw = ImageDraw.Draw(mask)
for box in FACE:
    draw.ellipse(box, fill=255)
hole = np.asarray(mask) > 0
rgb = np.asarray(art.convert('RGB')).astype(np.float64)


def solve(image, unknown, steps):
    for _ in range(steps):
        mean = (np.roll(image, 1, 0) + np.roll(image, -1, 0) + np.roll(image, 1, 1) + np.roll(image, -1, 1)) / 4
        image[unknown] = mean[unknown]
    return image


# Coarse to fine: each level starts from the one below, so few steps are needed.
filled = None
for scale in (16, 8, 4, 2, 1):
    level = rgb[::scale, ::scale].copy()
    unknown = hole[::scale, ::scale]
    if filled is None:
        level[unknown] = level[~unknown & (np.asarray(art)[::scale, ::scale, 3] > 250)].mean(0)
    else:
        up = filled.repeat(2, 0).repeat(2, 1)[:level.shape[0], :level.shape[1]]
        level[unknown] = up[unknown]
    filled = solve(level, unknown, 400 if scale > 1 else 120)

body = Image.fromarray(np.clip(filled, 0, 255).astype(np.uint8)).convert('RGBA')
soft = body.filter(ImageFilter.GaussianBlur(3))
body.paste(soft, (0, 0), mask)
body.putalpha(art.getchannel('A'))
body.resize((640, 640), Image.LANCZOS).save(TARGET, quality=88, method=6)
print(TARGET)
