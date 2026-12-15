"""
Makes every app icon from the brand SVGs (design/brand), so the Android app and the Windows installer show Pahuna:
  Android  apps/mobile/android/app/src/main/res: launcher icons (legacy, round, adaptive foreground + background)
           and the splash screens, in every density
  Windows  apps/offline/installer: pahuna.ico (shortcut, pahuna.exe, Apps & features) and the installer's small image

Renders with Microsoft Edge (headless), then scales with Pillow. Run on the Windows build PC:
  python design/brand/make-app-icons.py
"""
import os, subprocess, tempfile
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[2]
BRAND = ROOT / 'design' / 'brand'
RES = ROOT / 'apps' / 'mobile' / 'android' / 'app' / 'src' / 'main' / 'res'
WIN = ROOT / 'apps' / 'offline' / 'installer'
EDGE = r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
NIGHT = '#0B0D1F'

app_icon = (BRAND / 'pahuna-app-icon.svg').read_text(encoding='utf-8')
logo_dark = (BRAND / 'pahuna-logo-dark.svg').read_text(encoding='utf-8')
# The mark alone (the "P" doorway with the lamp), lifted from the app icon: its inner group, on a 48-unit box.
mark = app_icon[app_icon.index('<g transform'):app_icon.rindex('</g>') + 4]
mark_svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48">' + mark + '</svg>'
bg_svg = app_icon.replace('rx="11"', 'rx="0"')[:app_icon.index('<g transform')] + '</svg>'

tmp = Path(tempfile.mkdtemp(prefix='pahuna-icons-'))

def render(name: str, body: str, w: int, h: int, css: str = '') -> Image.Image:
    html = tmp / f'{name}.html'
    html.write_text('<!doctype html><html><head><meta charset="utf-8">'
                    '<link href="https://fonts.googleapis.com/css2?family=Manrope:wght@800&display=block" rel="stylesheet">'
                    f'<style>html,body{{margin:0;background:transparent;width:{w}px;height:{h}px;overflow:hidden}}{css}</style></head>'
                    f'<body>{body}</body></html>', encoding='utf-8')
    png = tmp / f'{name}.png'
    subprocess.run([EDGE, '--headless=new', '--disable-gpu', '--hide-scrollbars', '--default-background-color=00000000',
                    '--virtual-time-budget=6000', f'--window-size={w},{h}', f'--screenshot={png}', html.as_uri()],
                   check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return Image.open(png).convert('RGBA')

def full(svg: str) -> str:
    return svg.replace('<svg ', '<svg style="display:block;width:100%;height:100%" ', 1)

S = 1024
icon = render('icon', full(app_icon), S, S)                         # rounded square, transparent corners
bg = render('bg', full(bg_svg), S, S)                               # the night-indigo glow, edge to edge
# Adaptive foreground: the mark inside Android's safe zone (the middle 66 of 108).
fg = Image.new('RGBA', (S, S), (0, 0, 0, 0))
m = render('mark', full(mark_svg), S, S).resize((int(S * 0.78), int(S * 0.78)), Image.LANCZOS)
fg.alpha_composite(m, ((S - m.width) // 2, (S - m.height) // 2))
# Round: the full icon in a circle.
round_ = bg.copy(); round_.alpha_composite(render('mark2', full(mark_svg), S, S))
mask = Image.new('L', (S, S), 0); ImageDraw.Draw(mask).ellipse((0, 0, S - 1, S - 1), fill=255)
round_.putalpha(mask)

DENS = {'mdpi': 1, 'hdpi': 1.5, 'xhdpi': 2, 'xxhdpi': 3, 'xxxhdpi': 4}
for d, k in DENS.items():
    out = RES / f'mipmap-{d}'
    icon.resize((round(48 * k),) * 2, Image.LANCZOS).save(out / 'ic_launcher.png')
    round_.resize((round(48 * k),) * 2, Image.LANCZOS).save(out / 'ic_launcher_round.png')
    fg.resize((round(108 * k),) * 2, Image.LANCZOS).save(out / 'ic_launcher_foreground.png')
    bg.resize((round(108 * k),) * 2, Image.LANCZOS).save(out / 'ic_launcher_background.png')

# Splash: the logo (mark + PAHUNA) in the middle of the night-indigo screen, for every size Capacitor made.
logo = render('logo', full(logo_dark), 2320, 480)
logo = logo.crop(logo.getbbox())                                    # the drawn part only, so it sits truly in the middle
for p in sorted(RES.glob('drawable*/splash.png')):
    w, h = Image.open(p).size
    lw = int(min(w, h) * 0.56)
    l = logo.resize((lw, round(logo.height * lw / logo.width)), Image.LANCZOS)
    screen = Image.new('RGBA', (w, h), NIGHT); screen.alpha_composite(l, ((w - l.width) // 2, (h - l.height) // 2))
    screen.convert('RGB').save(p)

# Windows: one .ico with every size Explorer asks for, and the installer's small top-right image.
WIN.mkdir(parents=True, exist_ok=True)
icon.save(WIN / 'pahuna.ico', sizes=[(16, 16), (20, 20), (24, 24), (32, 32), (40, 40), (48, 48), (64, 64), (128, 128), (256, 256)])
small = Image.new('RGB', (110, 116), 'white'); s = icon.resize((96, 96), Image.LANCZOS); small.paste(s, (7, 10), s)
small.save(WIN / 'wizard-small.bmp')
print('Icons written:', RES, 'and', WIN)
