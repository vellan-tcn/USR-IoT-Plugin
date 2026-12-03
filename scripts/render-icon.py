"""Render the plugin icon as a PNG with Pillow (no SVG rasterizer available).

Reproduces icon.svg at 512x512: a device body with an antenna and three
widening signal arcs, plus a status dot. Run once from the repository root
when the mark changes:  python scripts/render-icon.py
"""

from pathlib import Path

from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent.parent / "assets" / "icon.png"

S = 512
SCALE = S / 36.0

NAVY = (31, 58, 95, 255)
ORANGE = (194, 65, 12, 255)
W = round(2 * SCALE)


def p(x: float, y: float) -> tuple[float, float]:
    return (x * SCALE, y * SCALE)


img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)

# Device body.
d.rounded_rectangle(
    [p(5, 17), p(15, 29)],
    radius=round(1.5 * SCALE),
    outline=NAVY,
    width=W,
)

# Antenna stem.
d.line([p(10, 17), p(10, 11)], fill=NAVY, width=W)

# Three signal arcs, drawn as arc segments centred on the antenna tip.
tip_x, tip_y = 10.0, 11.0
for radius, start, end in ((5, 300, 20), (9.5, 295, 15), (14, 292, 12)):
    box = [
        (tip_x - radius) * SCALE,
        (tip_y - radius) * SCALE,
        (tip_x + radius) * SCALE,
        (tip_y + radius) * SCALE,
    ]
    d.arc(box, start=start, end=end, fill=ORANGE, width=W)

# Status dot on the device face.
r = 1.8 * SCALE
cx, cy = p(10, 23)
d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=ORANGE)

OUT.parent.mkdir(parents=True, exist_ok=True)
img.save(OUT, "PNG")
print(f"wrote {OUT.relative_to(OUT.parent.parent)} ({img.size[0]}x{img.size[1]})")
