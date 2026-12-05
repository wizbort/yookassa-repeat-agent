"""Final «Регуляр» mark: two counter-clockwise arrows around a product dot.

Run:  python docs/brand/src/build.py <dir with Manrope.ttf> [--refine]
--refine writes only docs/brand/concepts/refine.html (drawing options).
Otherwise writes the full asset set into docs/brand/ (needs rsvg-convert for PNGs).
"""
import math, sys, pathlib, subprocess
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen

BRAND = pathlib.Path(__file__).resolve().parent.parent
PRIMARY, ACCENT, INK, PAPER, MINT, DARK = "#0B6E5F", "#F0A23B", "#13211E", "#F7F5EF", "#6FD3B9", "#0F1A18"

# Drawing parameters of the mark on a 64x64 grid. `end` = angle of the top arrow tip,
# clockwise from 12 o'clock; the bottom arrow is the same shape rotated 180°.
OPTIONS = {
    "a": dict(r=21, w=6, span=150, end=-55, L=10, spread=50, dot=6.5),
    "b": dict(r=20.5, w=7, span=145, end=-55, L=10, spread=52, dot=6.5),
    "c": dict(r=21, w=6, span=150, end=-90, L=10, spread=50, dot=6.5),
    "d": dict(r=21.5, w=5, span=155, end=-50, L=11, spread=48, dot=6),
}
FINAL = "b"


def pt(a, r, c=32):
    t = math.radians(a)
    return c + r * math.sin(t), c - r * math.cos(t)


def arrow(a_start, a_end, r, w, L, spread, color):
    """Counter-clockwise arc ending at the centre of an open chevron whose tip is at angle a_end.

    The arc stops `L*cos(spread)` short of the tip, so it enters the middle of the V
    (not one of its wings); the V points along the chord base -> tip.
    """
    back = math.degrees(L * math.cos(math.radians(spread)) / r)
    (x0, y0), (xb, yb), (x1, y1) = pt(a_start, r), pt(a_end + back, r), pt(a_end, r)
    n = math.hypot(x1 - xb, y1 - yb)
    dx, dy = (x1 - xb) / n, (y1 - yb) / n
    wings = []
    for s in (spread, -spread):
        k = math.radians(180 + s)
        wings.append((x1 + L * (dx * math.cos(k) - dy * math.sin(k)), y1 + L * (dx * math.sin(k) + dy * math.cos(k))))
    (ax, ay), (bx, by) = wings
    d = (f"M{x0:.2f} {y0:.2f}A{r} {r} 0 0 0 {xb:.2f} {yb:.2f}L{x1:.2f} {y1:.2f}"
         f"M{ax:.2f} {ay:.2f}L{x1:.2f} {y1:.2f}L{bx:.2f} {by:.2f}")
    return f'<path fill="none" stroke="{color}" stroke-width="{w}" stroke-linecap="round" stroke-linejoin="round" d="{d}"/>'


def mark(fg, ac, o):
    a = [arrow(o["end"] + o["span"] + k, o["end"] + k, o["r"], o["w"], o["L"], o["spread"], fg) for k in (0, 180)]
    return "".join(a) + f'<circle cx="32" cy="32" r="{o["dot"]}" fill="{ac}"/>'


def svg(inner, vb="0 0 64 64", w=None, h=None, bg=None):
    size = (f' width="{w}"' if w else "") + (f' height="{h}"' if h else "")
    r = f'<rect x="-10000" y="-10000" width="20000" height="20000" fill="{bg}"/>' if bg else ""
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vb}"{size}>{r}{inner}</svg>\n'


def text_path(font, text, tracking=0):
    gs, cmap, hmtx = font.getGlyphSet(), font.getBestCmap(), font["hmtx"]
    pen, x = SVGPathPen(gs), 0
    for ch in text:
        g = cmap[ord(ch)]
        gs[g].draw(TransformPen(pen, (1, 0, 0, -1, x, 0)))
        x += hmtx[g][0] + tracking
    return pen.getCommands(), x - tracking


def refine():
    cards = ""
    for k, o in OPTIONS.items():
        sizes = "".join(f'<div>{svg(mark(PRIMARY, ACCENT, o), w=s, h=s)}<small>{s}</small></div>' for s in (16, 24, 32, 64))
        cards += (f'<section><h2>4{k}</h2><div class="row"><div class="big">{svg(mark(PRIMARY, ACCENT, o), w=220, h=220)}</div>'
                  f'<div class="big dk">{svg(mark(MINT, ACCENT, o), w=220, h=220)}</div>'
                  f'<div class="big av">{svg(f"<g transform=\"translate(12.8 12.8) scale(.6)\">{mark("#fff", ACCENT, o)}</g>", w=220, h=220, bg=PRIMARY)}</div>'
                  f'</div><div class="row">{sizes}</div><code>{o}</code></section>')
    (BRAND / "concepts" / "refine.html").write_text(f'''<!doctype html><meta charset="utf-8"><title>Регуляр — доработка №4</title>
<style>body{{font:14px system-ui;background:{PAPER};color:{INK};padding:24px;width:1240px;margin:0}}
section{{background:#fff;border-radius:14px;padding:14px 18px;margin-bottom:14px;display:inline-block;width:560px;vertical-align:top;margin-right:10px}}
h2{{margin:0 0 8px}} .row{{display:flex;gap:12px;align-items:flex-end;margin-bottom:8px}} .big{{border-radius:12px;border:1px solid #eee;line-height:0}}
.big svg{{width:170px;height:170px}} .dk{{background:{DARK}}} .av{{border-radius:50%;overflow:hidden;border:0}} small{{display:block;color:#889;text-align:center}} code{{font-size:10px;color:#889}}</style>
<h1>Регуляр — №4, чистовая отрисовка</h1>{cards}''')


def main(font_dir):
    o = OPTIONS[FINAL]
    font = instancer.instantiateVariableFont(TTFont(f"{font_dir}/Manrope.ttf"), {"wght": 740})
    cap, xh = font["OS/2"].sCapHeight, font["OS/2"].sxHeight
    wd, ww = text_path(font, "регуляр", tracking=-14)
    tag = instancer.instantiateVariableFont(TTFont(f"{font_dir}/Manrope.ttf"), {"wght": 600})
    sd, sw = text_path(tag, "Повторные заказы в одно «да»", tracking=-6)

    def word(color, x, baseline, xheight):  # wordmark scaled so its x-height = xheight
        s = xheight / xh
        return f'<g transform="translate({x:.2f} {baseline:.2f}) scale({s:.5f})"><path fill="{color}" d="{wd}"/></g>', ww * s

    for theme, fg, tx in (("", PRIMARY, INK), ("-dark", MINT, "#fff")):
        m = mark(fg, ACCENT, o)
        (BRAND / f"symbol{theme}.svg").write_text(svg(m))
        # Horizontal: wordmark x-height = 0.42 of the symbol, x-height centred on the dot.
        g, w = word(tx, 78, 32 + 0.42 * 64 / 2, 0.42 * 64)
        (BRAND / f"logo{theme}.svg").write_text(svg(m + g, vb=f"0 0 {78 + w:.1f} 64"))
        # Stacked: symbol above, wordmark centred below.
        g, w = word(tx, 0, 0, 0.36 * 64)
        x = (max(64, w) - w) / 2
        g2, _ = word(tx, x, 64 + 14 + 0.36 * 64, 0.36 * 64)
        W = max(64, w)
        (BRAND / f"logo-stacked{theme}.svg").write_text(svg(f'<g transform="translate({(W - 64) / 2:.2f} 0)">{m}</g>{g2}', vb=f"0 0 {W:.1f} {64 + 14 + 0.36 * 64 + 8:.1f}"))

    white = f'<g transform="translate(12.8 12.8) scale(.6)">{mark("#fff", ACCENT, o)}</g>'
    # Telegram crops a circle: the mark sits inside 60% of the side, on a full-bleed square.
    (BRAND / "bot-avatar.svg").write_text(svg(white, bg=PRIMARY))
    (BRAND / "favicon.svg").write_text(svg(f'<rect width="64" height="64" rx="14" fill="{PRIMARY}"/><g transform="translate(6.4 6.4) scale(.8)">{mark("#fff", ACCENT, dict(o, w=8, L=11, dot=7.5))}</g>'))
    (BRAND / "apple-touch-icon.svg").write_text(svg(f'<g transform="translate(9.6 9.6) scale(.7)">{mark("#fff", ACCENT, o)}</g>', bg=PRIMARY))
    # OG cover 1200x630: horizontal logo + slogan, all outlined.
    g, w = word(INK, 0, 0, 0)
    s = 150 / 64  # symbol height 150 px
    lw = (78 + ww * (0.42 * 64 / xh)) * s
    x0 = (1200 - lw) / 2
    logo = (BRAND / "logo.svg").read_text().split(">", 1)[1].rsplit("</svg>", 1)[0]
    ts = 46 / cap
    og = (f'<rect width="1200" height="630" fill="{PAPER}"/><g transform="translate({x0:.1f} 200) scale({s:.4f})">{logo}</g>'
          f'<g transform="translate({(1200 - sw * ts) / 2:.1f} 462) scale({ts:.5f})"><path fill="#3E5450" d="{sd}"/></g>')
    (BRAND / "og-cover.svg").write_text(svg(og, vb="0 0 1200 630"))

    for src, out, size in (("bot-avatar.svg", "bot-avatar-640.png", (640, 640)), ("favicon.svg", "favicon-32.png", (32, 32)),
                           ("apple-touch-icon.svg", "apple-touch-icon-180.png", (180, 180)), ("og-cover.svg", "og-cover-1200x630.png", (1200, 630))):
        subprocess.run(["rsvg-convert", "-w", str(size[0]), "-h", str(size[1]), "-o", str(BRAND / out), str(BRAND / src)], check=True)
    for tmp in ("apple-touch-icon.svg", "og-cover.svg"):
        (BRAND / tmp).unlink()


if __name__ == "__main__":
    refine() if "--refine" in sys.argv else main(sys.argv[1])
