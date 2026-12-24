"""Draws api/src/spinning-record.webp, shown for songs without cover art.

It is 64x64 for LED displays. One turn takes 1.8 seconds, like a real LP at 33 1/3 rpm.
Run it with: uv run --with pillow tools/draw_spinning_record.py
"""

import math
from pathlib import Path

from PIL import Image, ImageDraw

SIZE, SCALE, FRAMES, TURN_MS = 64, 12, 18, 1800
WOOD, WOOD_DARK = (140, 78, 34), (118, 64, 27)
VINYL, GROOVE, SHINE = (14, 14, 18), (34, 34, 42), (120, 126, 144)
LABEL, CREAM = (214, 40, 40), (255, 226, 170)
METAL, METAL_DARK = (226, 230, 236), (120, 124, 132)
CENTER, RADIUS = (28.5, 32), 27


def s(*values):
    return tuple(v * SCALE for v in values)


def ring(draw, radius, **style):
    x, y = CENTER
    draw.ellipse(s(x - radius, y - radius, x + radius, y + radius), **style)


def frame(turn):
    img = Image.new("RGB", s(SIZE, SIZE), WOOD)
    draw = ImageDraw.Draw(img)
    for y in range(0, SIZE, 8):
        draw.rectangle(s(0, y, SIZE, y + 1), fill=WOOD_DARK)
    ring(draw, RADIUS, fill=VINYL)
    for radius in range(13, RADIUS, 3):
        ring(draw, radius, outline=GROOVE, width=SCALE)

    # The light falls from one side, so the shine stays where it is while the record turns.
    x, y = CENTER
    shine = Image.new("L", img.size, 0)
    light = ImageDraw.Draw(shine)
    box = s(x - RADIUS + 1, y - RADIUS + 1, x + RADIUS - 1, y + RADIUS - 1)
    for middle in (-128, 52):
        for spread, strength in ((17, 50), (11, 100), (5, 165)):
            light.pieslice(box, middle - spread, middle + spread, fill=strength)
    img.paste(SHINE, mask=shine)

    ring(draw, 10.5, fill=LABEL)
    angle = math.degrees(turn * 2 * math.pi)
    label = s(x - 10.5, y - 10.5, x + 10.5, y + 10.5)
    draw.pieslice(label, angle, angle + 90, fill=CREAM)
    draw.pieslice(label, angle + 180, angle + 270, fill=CREAM)
    ring(draw, 4.5, fill=LABEL)
    ring(draw, 1.5, fill=VINYL)

    # The tonearm
    draw.ellipse(s(53, 4, 63, 14), fill=METAL_DARK)
    draw.line(s(58, 9, 58, 37, 47, 49), fill=METAL, width=int(2.4 * SCALE), joint="curve")
    draw.line(s(48.5, 47.5, 44, 52.5), fill=METAL, width=int(5 * SCALE))
    draw.ellipse(s(55.5, 6.5, 60.5, 11.5), fill=METAL)
    return img.resize((SIZE, SIZE), Image.Resampling.LANCZOS)


# The label looks the same after half a turn, so half a turn is a whole loop.
frames = [frame(i / FRAMES) for i in range(FRAMES // 2)]
out = Path(__file__).parent.parent / "api/src/spinning-record.webp"
frames[0].save(out, save_all=True, append_images=frames[1:], duration=TURN_MS // FRAMES, loop=0, lossless=True)
print(out, out.stat().st_size, "bytes")
