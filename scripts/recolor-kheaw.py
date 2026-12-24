"""Dyes the committed Kheaw artwork into one colourway per premium theme.

A one-off asset generator, like build-kheaw-assets.mjs: its outputs
(public/brand/themed/*.webp) are committed, so nothing needs Python to build.

    pip install numpy pillow scipy
    python scripts/recolor-kheaw.py

The sources are only read. PortKheaw keeps the original files, so there is no
"portkheaw" output, and the portfolio mood stickers are never touched.

How it dyes. Not a hue rotation, which would also turn the cheeks, mouth and
eyes. In OKLab each pixel's colour is split into "how much jelly green" plus
"everything else"; only the green part is swapped for the theme's colour. White
highlights hold almost no green and stay white, anti-aliased edges hold some
and move by exactly that much, and the face is masked out and copied back.
"""
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

BRAND = Path(__file__).resolve().parent.parent / 'public' / 'brand'
OUT = BRAND / 'themed'

# Body colour per theme as OKLCh (lightness, chroma, hue). Candy pastels, about
# as bright as the original lime: the theme's hue decides which colour Kheaw is,
# but a body as deep as the accent looks heavy and swallows the black eyes.
THEMES = {
    'bitswap': (0.86, 0.120, 190),
    'dokturek': (0.78, 0.130, 300),
    'cosmic': (0.80, 0.085, 282),
    'orchid': (0.80, 0.130, 338),
}
# name -> (source, longest output side)
ART = {
    'mark': ('kheaw-mark.png', 256),
    'loading': ('kheaw-loading.webp', 360),
    'laptop': ('10_empty_laptop.png', 256),
}

M1 = np.array([[0.4122214708, 0.5363325363, 0.0514459929],
               [0.2119034982, 0.6806995451, 0.1073969566],
               [0.0883024619, 0.2817188376, 0.6299787005]])
M2 = np.array([[0.2104542553, 0.7936177850, -0.0040720468],
               [1.9779984951, -2.4285922050, 0.4505937099],
               [0.0259040371, 0.7827717662, -0.8086757660]])


def to_oklab(rgb):
    linear = np.where(rgb <= 0.04045, rgb / 12.92, ((rgb + 0.055) / 1.055) ** 2.4)
    return np.cbrt(linear @ M1.T) @ M2.T


def to_linear(lab):
    return ((lab @ np.linalg.inv(M2).T) ** 3) @ np.linalg.inv(M1).T


def in_gamut(linear):
    return ((linear >= -1e-4) & (linear <= 1 + 1e-4)).all(axis=2)


def with_chroma(lab, scale):
    return np.dstack([lab[..., 0], lab[..., 1:] * scale[..., None]])


def to_srgb(lab):
    """Back to sRGB, giving up chroma (never hue or lightness) when out of gamut."""
    low, high = np.zeros(lab.shape[:2]), np.ones(lab.shape[:2])
    for _ in range(12):
        mid = (low + high) / 2
        fits = in_gamut(to_linear(with_chroma(lab, mid)))
        low, high = np.where(fits, mid, low), np.where(fits, high, mid)
    scale = np.where(in_gamut(to_linear(lab)), 1.0, low)
    linear = np.clip(to_linear(with_chroma(lab, scale)), 0, 1)
    return np.where(linear <= 0.0031308, linear * 12.92, 1.055 * linear ** (1 / 2.4) - 0.055)


def smoothstep(low, high, value):
    t = np.clip((value - low) / (high - low), 0, 1)
    return t * t * (3 - 2 * t)


def face_mask(lab, alpha):
    """1 where the original must survive: eyes, mouth, tongue and cheeks."""
    solid = alpha > 0.5
    pink = smoothstep(0.03, 0.07, lab[..., 1])
    # Dark areas fully inside the body. The laptop sticker's outline is dark
    # too, but it touches the outside of the silhouette, so it is dyed.
    labels, count = ndimage.label(solid & (lab[..., 0] < 0.38))
    sizes = np.bincount(labels.ravel(), minlength=count + 1)
    rim = ~ndimage.binary_erosion(solid, iterations=3)
    touches_rim = np.bincount(labels[rim], minlength=count + 1) > 0
    inner = (sizes >= solid.sum() * 0.0004) & ~touches_rim
    inner[0] = False
    eyes_and_mouth = ndimage.binary_fill_holes(inner[labels])
    return np.maximum(pink, eyes_and_mouth.astype(float))


def dye(lab, rgb, alpha, target):
    face = face_mask(lab, alpha)
    jelly = (alpha > 0.5) & (face < 0.01) & (lab[..., 1] < -0.05) & (lab[..., 0] > 0.55)
    base = np.median(lab[jelly], axis=0)
    length = np.hypot(base[1], base[2])
    along = np.array([base[1], base[2]]) / length
    across = np.array([-along[1], along[0]])

    lightness, chroma, hue = target
    aim = np.array([np.cos(np.radians(hue)), np.sin(np.radians(hue))])
    aim_across = np.array([-aim[1], aim[0]])
    green = np.clip((lab[..., 1:] @ along) / length, 0, None)
    amount = np.minimum(green, 1.0)
    # Whatever is not jelly green. On the jelly it is the yellow-to-green drift,
    # kept at a fraction and turned with the hue so shadows still shift slightly;
    # off the jelly (the laptop's blue-grey lid) it is the colour itself.
    rest = lab[..., 1:] - (green * length)[..., None] * along
    drift = (rest @ across) * amount * 0.3

    shifted = lab[..., 0] * (1 - amount * (1 - lightness / base[0]))
    colour = (np.minimum(green, 1.15) * chroma)[..., None] * aim + drift[..., None] * aim_across
    colour += rest * (1 - amount)[..., None]
    dyed = np.clip(to_srgb(np.dstack([shifted, colour])), 0, 1)
    return rgb * face[..., None] + dyed * (1 - face[..., None])


def render(job):
    art, theme = job
    source, side = ART[art]
    original = Image.open(BRAND / source).convert('RGBA')
    original.thumbnail((side * 2, side * 2), Image.LANCZOS)
    pixels = np.asarray(original, dtype=float) / 255
    rgb, alpha = pixels[..., :3], pixels[..., 3]
    dyed = np.dstack([dye(to_oklab(rgb), rgb, alpha, THEMES[theme]), alpha])
    image = Image.fromarray(np.round(dyed * 255).astype('uint8'), 'RGBA')
    image.thumbnail((side, side), Image.LANCZOS)
    path = OUT / f'{art}-{theme}.webp'
    image.save(path, quality=90, alpha_quality=100, method=6)
    return f'{path.name}: {image.size} {path.stat().st_size // 1024} KB'


def main():
    OUT.mkdir(exist_ok=True)
    with ProcessPoolExecutor(max_workers=4) as pool:
        for line in pool.map(render, [(art, theme) for art in ART for theme in THEMES]):
            print(line)


if __name__ == '__main__':
    main()
