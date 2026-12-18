"""Draws the KVPhoto Admin icon and start-up screen into the Android admin flavour.

The KVPhoto aperture on amber, with a dark key badge, so it is never taken for the customer app.
Run from the project root after changing it:  python scripts/android-icons-admin.py
(PREVIEW=some/file.png also saves a large picture of the icon there.)
The app needs Android 8 or later, which always uses the adaptive (vector) icon, so no PNG icons are made.
"""
import glob
import os
from PIL import Image, ImageChops, ImageDraw

MAIN, RES = 'android/app/src/main/res', 'android/app/src/admin/res'
AMBER_A, AMBER_B, INK, NIGHT = (0xFF, 0xC1, 0x4D), (0xFF, 0x9A, 0x3D), (0x1D, 0x13, 0x00), (0x07, 0x08, 0x08)
SS = 4  # drawn larger, then shrunk, for smooth edges

# On the 108 x 108 adaptive canvas (the launcher shows about the middle 72): the aperture up and left,
# a key badge down and right, cut out of the aperture by a ring of the background.
APERTURE = ('M12,2a10,10 0 1,0 0,20a10,10 0 1,0 0,-20z M14.31,8l5.74,9.94 M9.69,8h11.48 '
            'M7.38,12l5.74,-9.94 M9.69,16L3.95,6.06 M14.31,16H2.83 M16.62,12l-5.74,9.94')
BLADES = [((14.31, 8), (20.05, 17.94)), ((9.69, 8), (21.17, 8)), ((7.38, 12), (13.12, 2.06)),
          ((9.69, 16), (3.95, 6.06)), ((14.31, 16), (2.83, 16)), ((16.62, 12), (10.88, 21.94))]
AP_AT, AP_SCALE = 28.4, 1.8            # the aperture's 24 grid placed at 28.4 and scaled 1.8: centre 50, 43 across
BADGE, BADGE_R, GAP_R = 68, 12.5, 15.5  # the badge's centre (x = y), radius, and the cut around it
KEY = 'M7,8.5a3.5,3.5 0 1,0 0,7a3.5,3.5 0 1,0 0,-7z M10.5,12H19 M16,12v3 M19,12v3'
KEY_SCALE = 0.95
KEY_AT = (BADGE - 11.25 * KEY_SCALE, BADGE - 12 * KEY_SCALE)  # the key's middle (11.25, 12) on the badge's
MONO_SCALE = 2.2                                              # themed icons: the key alone, large
MONO_AT = (54 - 11.25 * MONO_SCALE, 54 - 12 * MONO_SCALE)


def hexa(rgb):
    return '#FF%02X%02X%02X' % rgb


def mix(t):
    return tuple(round(a + (b - a) * t) for a, b in zip(AMBER_A, AMBER_B))


GAP = mix(2 * BADGE / 216)  # the background colour under the badge


def gradient(size):
    """Amber from the top left to the bottom right."""
    w, h = size
    down = Image.linear_gradient('L').resize((w, h))
    across = Image.linear_gradient('L').rotate(90).resize((w, h))
    ramp = ImageChops.add(down, across, scale=2)
    return Image.composite(Image.new('RGB', size, AMBER_B), Image.new('RGB', size, AMBER_A), ramp)


def stroke(draw, at, a, b, width, color):
    draw.line((at(a), at(b)), fill=color, width=round(width))
    for x, y in (at(a), at(b)):
        draw.ellipse((x - width / 2, y - width / 2, x + width / 2, y + width / 2), fill=color)


def art(draw, unit, off):
    """The whole foreground; `unit` pixels per canvas unit, `off` the canvas unit at pixel 0."""
    px = lambda x, y: ((x - off) * unit, (y - off) * unit)
    disc = lambda cx, r, fill: draw.ellipse((*px(cx - r, cx - r), *px(cx + r, cx + r)), fill=fill)
    k = AP_SCALE * unit
    w = 2.1 * k
    c = px(AP_AT + 12 * AP_SCALE, AP_AT + 12 * AP_SCALE)
    r = 10 * k
    draw.ellipse((c[0] - r - w / 2, c[1] - r - w / 2, c[0] + r + w / 2, c[1] + r + w / 2), outline=INK, width=round(w))
    on_ap = lambda p: px(AP_AT + p[0] * AP_SCALE, AP_AT + p[1] * AP_SCALE)
    for a, b in BLADES:
        stroke(draw, on_ap, a, b, w, INK)
    disc(BADGE, GAP_R, GAP)
    disc(BADGE, BADGE_R, INK)
    kw = 2.4 * KEY_SCALE * unit
    on_key = lambda p: px(KEY_AT[0] + p[0] * KEY_SCALE, KEY_AT[1] + p[1] * KEY_SCALE)
    bow = on_key((7, 12))
    br = 3.5 * KEY_SCALE * unit
    draw.ellipse((bow[0] - br - kw / 2, bow[1] - br - kw / 2, bow[0] + br + kw / 2, bow[1] + br + kw / 2), outline=AMBER_A, width=round(kw))
    for a, b in (((10.5, 12), (19, 12)), ((16, 12), (16, 15)), ((19, 12), (19, 15))):
        stroke(draw, on_key, a, b, kw, AMBER_A)


def tile(size, radius):
    """The icon as the launcher shows it (the middle 72 of 108), as a rounded tile."""
    big = size * SS
    mask = Image.new('L', (big, big), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, big - 1, big - 1), radius=big * radius, fill=255)
    picture = gradient((big, big)).convert('RGBA')
    art(ImageDraw.Draw(picture), big / 72, 18)
    picture.putalpha(mask)
    return picture.resize((size, size), Image.LANCZOS)


def splash(size):
    w, h = size
    picture = Image.new('RGBA', size, NIGHT + (255,))
    side = round(min(w, h) * 0.24)
    picture.alpha_composite(tile(side, 0.26), ((w - side) // 2, (h - side) // 2))
    return picture.convert('RGB')


def write(name, text):
    path = f'{RES}/{name}'
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8', newline='\n') as f:
        f.write(text)


def circle(c, r):
    return f'M{c},{c - r}a{r},{r} 0 1,0 0,{2 * r}a{r},{r} 0 1,0 0,{-2 * r}z'


VECTOR = '''<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"%s
    android:width="108dp"
    android:height="108dp"
    android:viewportWidth="108"
    android:viewportHeight="108">
%s
</vector>
'''
LINES = '''    <group android:translateX="%s" android:translateY="%s" android:scaleX="%s" android:scaleY="%s">
        <path
            android:pathData="%s"
            android:fillColor="#00000000"
            android:strokeColor="%s"
            android:strokeWidth="%s"
            android:strokeLineCap="round"
            android:strokeLineJoin="round" />
    </group>'''
FOREGROUND = '\n'.join([
    LINES % (AP_AT, AP_AT, AP_SCALE, AP_SCALE, APERTURE, hexa(INK), 2.1),
    f'    <path android:pathData="{circle(BADGE, GAP_R)}" android:fillColor="{hexa(GAP)}" />',
    f'    <path android:pathData="{circle(BADGE, BADGE_R)}" android:fillColor="{hexa(INK)}" />',
    LINES % (round(KEY_AT[0], 2), round(KEY_AT[1], 2), KEY_SCALE, KEY_SCALE, KEY, hexa(AMBER_A), 2.4),
])
MONOCHROME = LINES % (round(MONO_AT[0], 2), round(MONO_AT[1], 2), MONO_SCALE, MONO_SCALE, KEY, hexa(INK), 2.4)
BACKGROUND = f'''    <path android:pathData="M0,0h108v108h-108z">
        <aapt:attr name="android:fillColor">
            <gradient android:type="linear" android:startX="0" android:startY="0" android:endX="108" android:endY="108">
                <item android:offset="0" android:color="{hexa(AMBER_A)}" />
                <item android:offset="1" android:color="{hexa(AMBER_B)}" />
            </gradient>
        </aapt:attr>
    </path>'''
ADAPTIVE = '''<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@drawable/ic_admin_background"/>
    <foreground android:drawable="@drawable/ic_admin_foreground"/>
    <monochrome android:drawable="@drawable/ic_admin_monochrome"/>
</adaptive-icon>
'''
# Own drawable names, so nothing of the customer icon is overridden by accident; the mipmap names are the
# ones the manifest asks for, and the admin flavour's win over main's.
write('drawable/ic_admin_foreground.xml', VECTOR % ('', FOREGROUND))
write('drawable/ic_admin_monochrome.xml', VECTOR % ('', MONOCHROME))
write('drawable/ic_admin_background.xml', VECTOR % ('\n    xmlns:aapt="http://schemas.android.com/aapt"', BACKGROUND))
write('mipmap-anydpi-v26/ic_launcher.xml', ADAPTIVE)
write('mipmap-anydpi-v26/ic_launcher_round.xml', ADAPTIVE)
for source in glob.glob(f'{MAIN}/drawable*/splash.png'):
    target = source.replace(MAIN, RES)
    os.makedirs(os.path.dirname(target), exist_ok=True)
    splash(Image.open(source).size).save(target)
if os.environ.get('PREVIEW'):
    tile(512, 0.24).save(os.environ['PREVIEW'])
print('admin icons written')
