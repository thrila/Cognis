#!/usr/bin/env python3
"""Build the Cognis web brand assets from the supplied logo.

The source is a dark canvas with two raster marks: a large hex-flow mark and a smaller
version below it. There is no wordmark in the source, so this script keys the dark canvas
out, keeps the logo's #AEF244 accent, and sets the name in Inter beside the mark.

Run from the repository root:

    python3 web/scripts/brand.py

Outputs (transparent PNG unless stated):
    web/public/brand/cognis-mark-light.png      mark for dark surfaces
    web/public/brand/cognis-mark-dark.png       mark for light surfaces
    web/public/brand/cognis-wordmark-light.png  horizontal lockup for dark surfaces
    web/public/brand/cognis-wordmark-dark.png   horizontal lockup for light surfaces
    web/public/brand/favicon.png                512 px mark, transparent
    web/public/brand/apple-touch-icon.png       180 px mark on a dark rounded tile
    web/public/brand/og.png                     1200x630 social card
"""

from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "brand" / "cognislogo-source.png"
FONT = ROOT / "scripts" / "fonts" / "Inter-SemiBold.ttf"
OUT = ROOT / "public" / "brand"

GREEN = (174, 242, 68)
INK = (11, 11, 12)
WHITE = (255, 255, 255)
PAPER = (245, 245, 247)


def bands(image: Image.Image) -> list[tuple[int, int]]:
    """Rows that contain something other than the near-black canvas."""
    width, height = image.size
    rows: list[bool] = []
    for y in range(height):
        hit = False
        for x in range(0, width, 2):
            r, g, b = image.getpixel((x, y))[:3]
            if max(r, g, b) > 40:
                hit = True
                break
        rows.append(hit)
    found: list[tuple[int, int]] = []
    start: int | None = None
    for y, hit in enumerate(rows):
        if hit and start is None:
            start = y
        elif not hit and start is not None:
            found.append((start, y - 1))
            start = None
    if start is not None:
        found.append((start, height - 1))
    return found


def bbox(image: Image.Image, top: int, bottom: int) -> tuple[int, int, int, int]:
    width, _ = image.size
    xs: list[int] = []
    ys: list[int] = []
    for y in range(top, bottom + 1):
        for x in range(width):
            r, g, b = image.getpixel((x, y))[:3]
            if max(r, g, b) > 40:
                xs.append(x)
                ys.append(y)
    return min(xs), min(ys), max(xs) + 1, max(ys) + 1


def is_green(r: int, g: int, b: int) -> bool:
    return g > r + 10 and g > b + 10 and g > 90


def keyed(image: Image.Image, box: tuple[int, int, int, int], foreground: tuple[int, int, int]) -> Image.Image:
    """Remove the dark canvas; recolour the neutral mark, keep the green accent."""
    crop = image.crop(box).convert("RGB")
    out = Image.new("RGBA", crop.size, (0, 0, 0, 0))
    pixels = crop.load()
    target = out.load()
    width, height = crop.size
    for y in range(height):
        for x in range(width):
            r, g, b = pixels[x, y]
            strength = max(r, g, b)
            # 18..235 keeps the anti-aliased edge soft instead of hard.
            alpha = max(0, min(255, round((strength - 18) * 255 / (235 - 18))))
            if alpha == 0:
                continue
            if is_green(r, g, b):
                target[x, y] = (r, g, b, alpha)
            else:
                target[x, y] = (*foreground, alpha)
    return trim(out)


def trim(image: Image.Image, pad: int = 12) -> Image.Image:
    box = image.getbbox()
    if box is None:
        return image
    left, top, right, bottom = box
    left = max(0, left - pad)
    top = max(0, top - pad)
    right = min(image.width, right + pad)
    bottom = min(image.height, bottom + pad)
    return image.crop((left, top, right, bottom))


def resized_height(image: Image.Image, height: int) -> Image.Image:
    width = round(image.width * height / image.height)
    return image.resize((width, height), Image.Resampling.LANCZOS)


def draw_tracked(draw: ImageDraw.ImageDraw, xy: tuple[int, int], text: str, font: ImageFont.FreeTypeFont, fill: tuple[int, int, int, int], tracking: int) -> int:
    x, y = xy
    for char in text:
        draw.text((x, y), char, font=font, fill=fill, anchor="lm")
        x += round(draw.textlength(char, font=font)) + tracking
    return x


def wordmark(mark: Image.Image, colour: tuple[int, int, int], height: int = 320) -> Image.Image:
    mark = resized_height(mark, round(height * 0.82))
    font = ImageFont.truetype(str(FONT), round(height * 0.66))
    tracking = -round(height * 0.018)
    gap = round(height * 0.16)
    pad = round(height * 0.12)

    probe = Image.new("RGBA", (10, 10))
    measure = ImageDraw.Draw(probe)
    text_width = 0
    for char in "Cognis":
        text_width += round(measure.textlength(char, font=font)) + tracking
    text_width -= tracking

    canvas = Image.new("RGBA", (pad * 2 + mark.width + gap + text_width, pad * 2 + height), (0, 0, 0, 0))
    canvas.alpha_composite(mark, (pad, (canvas.height - mark.height) // 2))
    draw = ImageDraw.Draw(canvas)
    draw_tracked(
        draw,
        (pad + mark.width + gap, canvas.height // 2),
        "Cognis",
        font,
        (*colour, 255),
        tracking,
    )
    return trim(canvas, pad=round(height * 0.08))


def square(mark: Image.Image, size: int, pad_ratio: float = 0.12) -> Image.Image:
    inner = round(size * (1 - pad_ratio * 2))
    art = resized_height(mark, inner)
    if art.width > inner:
        art = art.resize((inner, round(art.height * inner / art.width)), Image.Resampling.LANCZOS)
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    canvas.alpha_composite(art, ((size - art.width) // 2, (size - art.height) // 2))
    return canvas


def og_card(wordmark_light: Image.Image) -> Image.Image:
    width, height = 1200, 630
    card = Image.new("RGB", (width, height), INK)
    draw = ImageDraw.Draw(card)
    # A restrained green rule and the wordmark; no invented product screenshot.
    draw.rectangle((0, 0, width, 6), fill=GREEN)
    art = resized_height(wordmark_light, 120)
    card.paste(art, ((width - art.width) // 2, 210), art)
    font = ImageFont.truetype(str(FONT), 30)
    line = "Stress-test Solana strategies before they touch money."
    text_width = draw.textlength(line, font=font)
    draw.text(((width - text_width) / 2, 380), line, font=font, fill=(161, 161, 166))
    return card


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    source = Image.open(SOURCE).convert("RGB")
    found = bands(source)
    if len(found) < 1:
        raise SystemExit("no logo content found")
    big = bbox(source, *found[0])

    light = keyed(source, big, WHITE)
    dark = keyed(source, big, (29, 29, 31))

    light.save(OUT / "cognis-mark-light.png", optimize=True)
    dark.save(OUT / "cognis-mark-dark.png", optimize=True)

    word_light = wordmark(light, WHITE)
    word_dark = wordmark(dark, (29, 29, 31))
    word_light.save(OUT / "cognis-wordmark-light.png", optimize=True)
    word_dark.save(OUT / "cognis-wordmark-dark.png", optimize=True)

    favicon = square(light, 512)
    favicon.save(OUT / "favicon.png", optimize=True)

    tile = Image.new("RGBA", (180, 180), (0, 0, 0, 0))
    round_mask = Image.new("L", (180, 180), 0)
    ImageDraw.Draw(round_mask).rounded_rectangle((0, 0, 179, 179), radius=40, fill=255)
    background = Image.new("RGBA", (180, 180), (*INK, 255))
    tile.paste(background, (0, 0), round_mask)
    tile.alpha_composite(square(light, 180, 0.18))
    tile.save(OUT / "apple-touch-icon.png", optimize=True)

    og_card(word_light).save(OUT / "og.png", optimize=True, quality=92)

    for path in sorted(OUT.glob("*.png")):
        image = Image.open(path)
        print(f"{path.relative_to(ROOT)}  {image.size[0]}x{image.size[1]}  {image.mode}")


if __name__ == "__main__":
    main()
