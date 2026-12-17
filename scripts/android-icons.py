"""Draws the EditPhoto logo into the Android project: launcher icons and the start-up screen.

Run from the project root after changing the logo:  python scripts/android-icons.py
"""
import glob
from PIL import Image, ImageDraw

RES = 'android/app/src/main/res'
GREEN_A, GREEN_B, INK, NIGHT = (0x2D, 0xFF, 0x8F), (0x17, 0xCF, 0xA0), (0x02, 0x17, 0x0B), (0x07, 0x08, 0x08)
SS = 4  # drawn larger, then shrunk, for smooth edges
# The aperture, on a 24 x 24 grid: a ring and six blades.
BLADES = [((14.31, 8), (20.05, 17.94)), ((9.69, 8), (21.17, 8)), ((7.38, 12), (13.12, 2.06)),
          ((9.69, 16), (3.95, 6.06)), ((14.31, 16), (2.83, 16)), ((16.62, 12), (10.88, 21.94))]
PATH = ('M12,2a10,10 0 1,0 0,20a10,10 0 1,0 0,-20z M14.31,8l5.74,9.94 M9.69,8h11.48 '
        'M7.38,12l5.74,-9.94 M9.69,16L3.95,6.06 M14.31,16H2.83 M16.62,12l-5.74,9.94')


def gradient(size):
    w, h = size
    ramp = Image.linear_gradient('L').resize((w + h, w + h)).rotate(45).crop((h // 2, w // 2, h // 2 + w, w // 2 + h))
    return Image.composite(Image.new('RGB', size, GREEN_B), Image.new('RGB', size, GREEN_A), ramp)


def aperture(draw, cx, cy, size, stroke=2.1):
    """The logo mark, `size` pixels across, centred on (cx, cy)."""
    k = size / 24
    at = lambda p: (cx + (p[0] - 12) * k, cy + (p[1] - 12) * k)
    half = stroke * k / 2
    r = 10 * k
    draw.ellipse((cx - r - half, cy - r - half, cx + r + half, cy + r + half), outline=INK, width=round(stroke * k))
    for a, b in BLADES:
        draw.line((at(a), at(b)), fill=INK, width=round(stroke * k))
        for x, y in (at(a), at(b)):
            draw.ellipse((x - half, y - half, x + half, y + half), fill=INK)


def tile(size, radius):
    """The logo as a filled tile; `radius` is the share of the side that is rounded away."""
    big = size * SS
    mask = Image.new('L', (big, big), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, big - 1, big - 1), radius=big * radius, fill=255)
    art = gradient((big, big)).convert('RGBA')
    aperture(ImageDraw.Draw(art), big / 2, big / 2, big * 0.6)
    art.putalpha(mask)
    return art.resize((size, size), Image.LANCZOS)


def foreground(size):
    big = size * SS
    art = Image.new('RGBA', (big, big), (0, 0, 0, 0))
    aperture(ImageDraw.Draw(art), big / 2, big / 2, big * 52.8 / 108)
    return art.resize((size, size), Image.LANCZOS)


def splash(size):
    w, h = size
    art = Image.new('RGBA', size, NIGHT + (255,))
    side = round(min(w, h) * 0.24)
    art.alpha_composite(tile(side, 0.26), ((w - side) // 2, (h - side) // 2))
    return art.convert('RGB')


for path in glob.glob(f'{RES}/mipmap-*/ic_launcher*.png'):
    size = Image.open(path).size[0]
    if path.endswith('foreground.png'):
        foreground(size).save(path)
    else:
        tile(size, 0.5 if path.endswith('round.png') else 0.24).save(path)
for path in glob.glob(f'{RES}/drawable*/splash.png'):
    splash(Image.open(path).size).save(path)

VECTOR = '''<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"%s
    android:width="108dp"
    android:height="108dp"
    android:viewportWidth="108"
    android:viewportHeight="108">
%s
</vector>
'''
FOREGROUND = f'''    <group android:translateX="27.6" android:translateY="27.6" android:scaleX="2.2" android:scaleY="2.2">
        <path
            android:pathData="{PATH}"
            android:fillColor="#00000000"
            android:strokeColor="#02170B"
            android:strokeWidth="2.1"
            android:strokeLineCap="round"
            android:strokeLineJoin="round" />
    </group>'''
BACKGROUND = '''    <path android:pathData="M0,0h108v108h-108z">
        <aapt:attr name="android:fillColor">
            <gradient android:type="linear" android:startX="0" android:startY="0" android:endX="108" android:endY="108">
                <item android:offset="0" android:color="#FF2DFF8F" />
                <item android:offset="1" android:color="#FF17CFA0" />
            </gradient>
        </aapt:attr>
    </path>'''
ADAPTIVE = '''<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@drawable/ic_launcher_background"/>
    <foreground android:drawable="@drawable/ic_launcher_foreground"/>
    <monochrome android:drawable="@drawable/ic_launcher_foreground"/>
</adaptive-icon>
'''
files = {
    'drawable-v24/ic_launcher_foreground.xml': VECTOR % ('', FOREGROUND),
    'drawable/ic_launcher_background.xml': VECTOR % ('\n    xmlns:aapt="http://schemas.android.com/aapt"', BACKGROUND),
    'mipmap-anydpi-v26/ic_launcher.xml': ADAPTIVE,
    'mipmap-anydpi-v26/ic_launcher_round.xml': ADAPTIVE,
}
for name, text in files.items():
    with open(f'{RES}/{name}', 'w', encoding='utf-8', newline='\n') as f:
        f.write(text)
print('icons written')
