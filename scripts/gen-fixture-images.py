"""Generate cover and illustration used by the repository's EPUB/FB2 fixtures."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "tests" / "fixtures" / "assets"
OUT.mkdir(parents=True, exist_ok=True)

W, H = 600, 900
img = Image.new("RGB", (W, H), "#1d352f")
px = img.load()
for y in range(H):
    for x in range(W):
        t = (x / W) * 0.35 + (y / H) * 0.65
        r = int(24 + 20 * (1 - t) + 14 * t)
        g = int(53 + 25 * (1 - t) + 8 * t)
        b = int(46 + 20 * (1 - t) + 10 * t)
        px[x, y] = (r, g, b)

glow = Image.new("RGB", (W, H), "#1d352f")
gd = ImageDraw.Draw(glow)
gd.ellipse((230, -190, 810, 390), fill="#9f6a45")
glow = glow.filter(ImageFilter.GaussianBlur(140))
img = Image.blend(img, glow, 0.26)
d = ImageDraw.Draw(img, "RGBA")

# Fog / sea / lighthouse beam
for i in range(8):
    y = 410 + i * 30
    d.ellipse((-220 + i * 25, y, 440 + i * 30, y + 130), fill=(234, 217, 188, 9 + i * 2))
d.polygon([(428, 246), (600, 140), (600, 355)], fill=(246, 214, 155, 27))
d.polygon([(428, 246), (270, 122), (330, 350)], fill=(246, 214, 155, 22))
d.rectangle((411, 228, 445, 464), fill=(238, 226, 201, 235))
d.rectangle((407, 204, 449, 234), fill=(246, 230, 194, 245))
d.polygon([(408, 204), (428, 176), (448, 204)], fill=(134, 59, 43, 255))
d.ellipse((416, 212, 440, 232), fill=(250, 214, 141, 255))
d.rectangle((392, 462, 464, 503), fill=(35, 48, 45, 255))
d.polygon([(350, 520), (505, 520), (590, 620), (250, 620)], fill=(21, 38, 33, 235))
for i in range(7):
    y = 635 + i * 24
    d.line([(70 + (i % 3) * 30, y), (530 - (i % 2) * 40, y)], fill=(224, 199, 161, 34), width=2)
d.rectangle((29, 27, W - 29, H - 27), outline=(238, 221, 192, 95), width=2)
d.rectangle((40, 38, W - 40, H - 38), outline=(238, 221, 192, 38), width=1)

title_font = ImageFont.truetype(r"C:\Windows\Fonts\simsun.ttc", 102)
sub_font = ImageFont.truetype(r"C:\Windows\Fonts\simsun.ttc", 28)
small_font = ImageFont.truetype(r"C:\Windows\Fonts\msyh.ttc", 17)

d.text((W / 2, 128), "雾 港 手 记", font=title_font, fill=(245, 232, 209, 250), anchor="mm")
d.line((215, 215, 385, 215), fill=(223, 174, 122, 190), width=1)
d.text((W / 2, 250), "灯 塔 · 潮 汐 · 来 信", font=sub_font, fill=(236, 209, 174, 235), anchor="mm")
d.text((W / 2, 836), "沈 知 白  著", font=sub_font, fill=(242, 227, 203, 235), anchor="mm")
d.text((70, 62), "GOREAD · FIXTURE EDITION", font=small_font, fill=(239, 221, 193, 160))
d.text((W - 70, 838), "01", font=small_font, fill=(239, 221, 193, 160), anchor="ra")
img.save(OUT / "cover.png", optimize=True)

# Small interior illustration
art = Image.new("RGB", (720, 420), "#e9dcc5")
ad = ImageDraw.Draw(art, "RGBA")
for y in range(420):
    for x in range(720):
        t = x / 720 * 0.5 + y / 420 * 0.5
        ad.point((x, y), fill=(int(236 - 26 * t), int(225 - 21 * t), int(204 - 18 * t)))
ad.ellipse((466, 50, 598, 182), fill=(190, 88, 58, 205))
for i in range(5):
    y = 264 + i * 28
    ad.polygon([(0, y), (720, y - 52), (720, y - 14), (0, y + 52)], fill=(39, 73, 64, 38 + i * 14))
ad.rectangle((0, 344, 720, 420), fill=(32, 61, 53, 230))
for i, x in enumerate((110, 258, 405, 558)):
    ad.ellipse((x - 36, 325, x + 36, 373), fill=(28, 49, 43, 235))
    ad.polygon([(x - 26, 350), (x + 26, 350), (x + 11, 286 + (i % 2) * 12), (x - 11, 286 + (i % 2) * 12)], fill=(31, 54, 47, 238))
    ad.ellipse((x - 9, 286 + (i % 2) * 12, x + 9, 304 + (i % 2) * 12), fill=(226, 190, 147, 230))
ad.rectangle((11, 11, 709, 409), outline=(60, 51, 40, 95), width=2)
art.save(OUT / "illustration.png", optimize=True)
print("fixture images generated")
