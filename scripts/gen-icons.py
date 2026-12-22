"""Generate 灯下 (GoRead) PWA icons: a warm lamp over an open book on charcoal.
Usage: python scripts/gen-icons.py
"""
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "icons"
OUT.mkdir(parents=True, exist_ok=True)


def cubic(p0, p1, p2, p3, steps=24):
    pts = []
    for i in range(steps + 1):
        t = i / steps
        mt = 1 - t
        x = mt**3 * p0[0] + 3 * mt**2 * t * p1[0] + 3 * mt * t**2 * p2[0] + t**3 * p3[0]
        y = mt**3 * p0[1] + 3 * mt**2 * t * p1[1] + 3 * mt * t**2 * p2[1] + t**3 * p3[1]
        pts.append((x, y))
    return pts


def draw_icon(size: int, maskable: bool = False, rounded: bool = True) -> Image.Image:
    ss = 4
    n = size * ss
    img = Image.new("RGBA", (n, n), (0, 0, 0, 0))
    # Vertical/diagonal charcoal gradient background
    grad = Image.new("RGBA", (n, n), (0, 0, 0, 0))
    gp = grad.load()
    for y in range(n):
        for x in range(n):
            t = (x / n * 0.45 + y / n * 0.55)
            r = int(34 * (1 - t) + 19 * t)
            g = int(41 * (1 - t) + 25 * t)
            b = int(52 * (1 - t) + 33 * t)
            gp[x, y] = (r, g, b, 255)

    # Soft warm halo
    halo = Image.new("RGBA", (n, n), (0, 0, 0, 0))
    hd = ImageDraw.Draw(halo)
    hd.ellipse((-n * 0.15, -n * 0.2, n * 0.72, n * 0.68), fill=(224, 160, 99, 40))
    halo = halo.filter(__import__("PIL.ImageFilter", fromlist=["GaussianBlur"]).GaussianBlur(n * 0.12))
    grad = Image.alpha_composite(grad, halo)
    img = Image.alpha_composite(img, grad)
    d = ImageDraw.Draw(img)

    if rounded and not maskable:
        # Rounded-square mask
        mask = Image.new("L", (n, n), 0)
        md = ImageDraw.Draw(mask)
        md.rounded_rectangle((0, 0, n - 1, n - 1), radius=int(n * 0.24), fill=255)
        img.putalpha(mask)
        d = ImageDraw.Draw(img)

    # Ornament rings
    ring = Image.new("RGBA", (n, n), (0, 0, 0, 0))
    rd = ImageDraw.Draw(ring)
    for rr, alpha, w in ((0.40, 30, 0.004), (0.48, 18, 0.003)):
        box = (n * (0.5 - rr), n * (0.45 - rr), n * (0.5 + rr), n * (0.45 + rr))
        rd.ellipse(box, outline=(244, 232, 213, alpha), width=max(1, int(n * w)))
    img = Image.alpha_composite(img, ring)
    d = ImageDraw.Draw(img)

    # Emblem coordinates in a 48-unit viewbox, scaled and centred.
    scale = 0.72 if maskable else 1.0
    emblem_units = 48
    unit = n * scale / emblem_units
    ox = (n - unit * emblem_units) / 2
    oy = (n - unit * emblem_units) / 2
    if maskable:
        # Keep the book centred and slightly above geometric centre for optical balance.
        oy -= n * 0.006

    def pt(p):
        return (ox + p[0] * unit, oy + p[1] * unit)

    # Sun / seal
    cx, cy, cr = pt((24, 11.3)), None, unit * 3.25
    d.ellipse((cx[0] - cr, cx[1] - cr, cx[0] + cr, cx[1] + cr), fill=(231, 169, 104, 255))

    # Left page
    left = (
        [pt((10.5, 15.4))]
        + [pt(p) for p in cubic((10.5, 15.4), (15.5, 13.2), (19.8, 13.8), (24, 16.7))]
        + [pt((24, 34.8))]
        + [pt(p) for p in cubic((24, 34.8), (19.8, 32.1), (15.5, 31.5), (10.5, 33.7))]
    )
    d.polygon(left, fill=(244, 231, 208, 255))
    # Right page (slightly darker cream for depth)
    right = (
        [pt((37.5, 15.4))]
        + [pt(p) for p in cubic((37.5, 15.4), (32.5, 13.2), (28.2, 13.8), (24, 16.7))]
        + [pt((24, 34.8))]
        + [pt(p) for p in cubic((24, 34.8), (28.2, 32.1), (32.5, 31.5), (37.5, 33.7))]
    )
    d.polygon(right, fill=(220, 199, 167, 255))
    # Spine
    d.line([pt((24, 16.7)), pt((24, 34.8))], fill=(184, 154, 114, 255), width=max(2, int(unit * 1.05)))

    # Page text lines
    line_color = (59, 47, 34, 160)
    lw = max(2, int(unit * 1.5))
    for offset, half in ((5.1, 4.6), (8.9, 5.2)):
        y = 16.2 + offset
        d.line([pt((14.5, y)), pt((14.5 + half, y + 0.55))], fill=line_color, width=lw)
        d.line([pt((33.5, y)), pt((33.5 - half, y + 0.55))], fill=line_color, width=lw)

    # Rounded transparent corners for non-maskable icon
    if rounded and not maskable:
        mask = Image.new("L", (n, n), 0)
        md = ImageDraw.Draw(mask)
        md.rounded_rectangle((0, 0, n - 1, n - 1), radius=int(n * 0.235), fill=255)
        img.putalpha(mask)

    return img.resize((size, size), Image.Resampling.LANCZOS)


def main():
    draw_icon(192).save(OUT / "icon-192.png", optimize=True)
    draw_icon(512).save(OUT / "icon-512.png", optimize=True)
    draw_icon(512, maskable=True, rounded=False).save(OUT / "icon-maskable-512.png", optimize=True)
    draw_icon(180, maskable=True, rounded=True).convert("RGB").save(OUT / "apple-touch-icon.png", optimize=True)
    print("Generated icons in", OUT)


if __name__ == "__main__":
    main()
