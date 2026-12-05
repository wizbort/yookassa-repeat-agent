"""Concept sheet for the «Регуляр» mark: cycle-arrow variations (owner sketch) + wordmarks.

Run:  python docs/brand/src/concepts.py <dir with Onest.ttf, Manrope.ttf, Unbounded.ttf>
(variable fonts from github.com/google/fonts, OFL). Writes docs/brand/concepts/.
"""
import math, sys, pathlib
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen

OUT = pathlib.Path(__file__).resolve().parent.parent / "concepts"
PRIMARY, ACCENT, INK, PAPER, MINT, DARK = "#0B6E5F", "#F0A23B", "#13211E", "#F7F5EF", "#6FD3B9", "#0F1A18"
S = 'fill="none" stroke-linecap="round" stroke-linejoin="round"'


def st(fg, d, w=7):
    return f'<path {S} stroke="{fg}" stroke-width="{w}" d="{d}"/>'


def dot(x, y, r, c):
    return f'<circle cx="{x}" cy="{y}" r="{r}" fill="{c}"/>'


def pt(a, r=22, c=32):
    """Point on a circle; angle in degrees clockwise from 12 o'clock."""
    t = math.radians(a)
    return c + r * math.sin(t), c - r * math.cos(t)


def arc(a0, a1, r=22):
    """Arc from a0 to a1 going counter-clockwise (a decreasing), like the owner's sketch."""
    (x0, y0), (x1, y1) = pt(a0, r), pt(a1, r)
    return f"M{x0:.2f} {y0:.2f}A{r} {r} 0 {int(a0 - a1 > 180)} 0 {x1:.2f} {y1:.2f}"


def head(a, r=22, L=9, spread=40, filled=False, fg="#000", w=6):
    """Arrowhead at angle a on the circle, pointing along the counter-clockwise tangent."""
    x, y = pt(a, r)
    t = math.radians(a)
    dx, dy = -math.cos(t), -math.sin(t)
    wings = []
    for s in (spread, -spread):
        k = math.radians(180 + s)
        wx = dx * math.cos(k) - dy * math.sin(k)
        wy = dx * math.sin(k) + dy * math.cos(k)
        wings.append((x + L * wx, y + L * wy))
    (ax, ay), (bx, by) = wings
    if filled:
        tx, ty = x + dx * 4, y + dy * 4
        return f'<path fill="{fg}" stroke="{fg}" stroke-width="2" stroke-linejoin="round" d="M{ax:.2f} {ay:.2f}L{tx:.2f} {ty:.2f}L{bx:.2f} {by:.2f}z"/>'
    return st(fg, f"M{ax:.2f} {ay:.2f}L{x:.2f} {y:.2f}L{bx:.2f} {by:.2f}", w)


def cyc(c1, c2, r=22, w=6, top=(80, -55), bot=(250, 115), L=9, filled=False):
    """Two counter-clockwise arcs with arrowheads, colours c1 (top) and c2 (bottom)."""
    return (st(c1, arc(*top, r), w) + head(top[1], r, L, fg=c1, w=w, filled=filled)
            + st(c2, arc(*bot, r), w) + head(bot[1], r, L, fg=c2, w=w, filled=filled))


R_GLYPH = {}


def letter_r(fg, cx=32, cy=32, cap=20):
    d, w, capu, _ = R_GLYPH["d"]
    s = cap / capu
    return f'<g transform="translate({cx - w * s / 2:.2f} {cy + cap / 2:.2f}) scale({s:.4f})"><path fill="{fg}" d="{d}"/></g>'


# key: (title, idea, font, case, draw(fg, accent, knockout) -> SVG on a 64x64 grid)
CONCEPTS = {
    "c1-sketch": ("1 · Как на эскизе", "Две стрелки по кругу, открытые головки. Повтор: покупка → покупка.",
        "Onest", "Регуляр", lambda fg, ac, ko: cyc(fg, fg)),
    "c2-two-sides": ("2 · Магазин и покупатель", "Одна стрелка — магазин привозит, вторая (янтарь) — покупатель говорит «да».",
        "Onest", "Регуляр", lambda fg, ac, ko: cyc(fg, ac)),
    "c3-yes-inside": ("3 · Цикл с «да» внутри", "Каждый круг заканчивается одним «да» — галочка в центре.",
        "Manrope", "Регуляр", lambda fg, ac, ko: cyc(fg, fg, r=24, w=5.5) + st(ac, "M24 32.5l5.5 5.5L41 26.5", 5.5)),
    "c4-dot-inside": ("4 · Цикл вокруг товара", "Товар в центре, сервис ходит вокруг него. Самый спокойный вариант.",
        "Manrope", "регуляр", lambda fg, ac, ko: cyc(fg, fg) + dot(32, 32, 6, ac)),
    "c5-arrow-dot": ("5 · Расход → пополнение", "Верхняя стрелка — пополнение, нижняя дуга кончается точкой: товар на исходе.",
        "Onest", "Регуляр", lambda fg, ac, ko: st(fg, arc(80, -55), 6) + head(-55, fg=fg) + st(fg, arc(250, 125), 6) + dot(*pt(112), 4.8, ac)),
    "c6-bold": ("6 · Плотный", "Толстая линия, залитые головки, повёрнут: читается в 16 px и на аватаре.",
        "Unbounded", "регуляр", lambda fg, ac, ko: f'<g transform="rotate(-20 32 32)">{cyc(fg, fg, r=21, w=8, L=8, filled=True)}</g>'),
    "c7-r-inside": ("7 · «Р» в цикле", "Буква «Р» внутри круговых стрелок: имя + повтор, хорошо для аватара.",
        "Onest", "Регуляр", lambda fg, ac, ko: cyc(fg, ac, r=25, w=5) + letter_r(fg, cap=21)),
    "c8-long-short": ("8 · Долго и коротко", "Длинная дуга — товар расходуется, короткая янтарная — момент «да».",
        "Manrope", "Регуляр", lambda fg, ac, ko: cyc(fg, ac, top=(150, -55), bot=(262, 205))),
}

FONTS = {"Onest": 620, "Manrope": 740, "Unbounded": 560}


def svg(inner, size=64, bg=None, w=None):
    r = f'<rect width="100%" height="100%" fill="{bg}"/>' if bg else ""
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="{w or size}" height="{size}">{r}{inner}</svg>'


_cache = {}


def wordmark(font_dir, family, text, tracking=-12):
    """Outline text; returns (svg path d, advance width, cap height) in font units."""
    if family not in _cache:
        _cache[family] = instancer.instantiateVariableFont(TTFont(f"{font_dir}/{family}.ttf"), {"wght": FONTS[family]})
    f = _cache[family]
    gs, cmap, hmtx = f.getGlyphSet(), f.getBestCmap(), f["hmtx"]
    pen, x = SVGPathPen(gs), 0
    for ch in text:
        g = cmap[ord(ch)]
        gs[g].draw(TransformPen(pen, (1, 0, 0, -1, x, 0)))
        x += hmtx[g][0] + tracking
    return pen.getCommands(), x - tracking, f["OS/2"].sCapHeight, f["OS/2"].sxHeight


def lockup(sym, wm, fg_text):
    d, w, cap, xh = wm
    s = 64 * 0.5 / cap  # cap height = half the symbol
    inner = f'{sym}<g transform="translate(80 {32 + cap * s / 2:.2f}) scale({s:.5f})"><path fill="{fg_text}" d="{d}"/></g>'
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="-4 -4 {80 + w * s + 8:.1f} 72" height="56">{inner}</svg>'


def main(font_dir):
    OUT.mkdir(parents=True, exist_ok=True)
    for old in OUT.glob("*.svg"):
        old.unlink()
    R_GLYPH["d"] = wordmark(font_dir, "Onest", "Р", 0)
    cards = []
    for key, (title, idea, fam, text, f) in CONCEPTS.items():
        light, dark = f(PRIMARY, ACCENT, "#fff"), f(MINT, ACCENT, DARK)
        (OUT / f"{key}.svg").write_text(svg(light))
        wm = wordmark(font_dir, fam, text)
        sizes = "".join(f'<div class="sz">{svg(light, s)}<small>{s}</small></div>' for s in (16, 24, 32, 64))
        avatar = svg(f'<g transform="translate(11.2 11.2) scale(.65)">{f("#fff", ACCENT, PRIMARY)}</g>', 96, bg=PRIMARY)
        cards.append(f'''<section><h2>{title}</h2><p>{idea}</p>
<div class="row">{sizes}<div class="tile dk">{svg(dark, 64)}</div><div class="circ">{avatar}</div></div>
<div class="lock">{lockup(light, wm, INK)}</div><small>{fam}</small></section>''')
    (OUT / "index.html").write_text(f'''<!doctype html><html lang="ru"><head><meta charset="utf-8">
<title>Регуляр — круговые стрелки (по эскизу)</title><style>
body{{font:14px/1.4 system-ui,sans-serif;background:{PAPER};color:{INK};margin:0;padding:24px;width:1240px}}
h1{{margin:0 0 4px;font-size:24px}} .grid{{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-top:14px}}
section{{background:#fff;border-radius:14px;padding:16px 18px}} h2{{margin:0 0 2px;font-size:17px}} p{{margin:0 0 8px;color:#4a5a56;min-height:38px}}
.row{{display:flex;gap:14px;align-items:flex-end}} .sz{{text-align:center}} small{{display:block;color:#8a9894;font-size:11px}}
.tile{{width:96px;height:96px;display:grid;place-items:center;border-radius:12px}} .dk{{background:{DARK}}}
.circ{{width:96px;height:96px;border-radius:50%;overflow:hidden}} .lock{{margin-top:10px}}
</style></head><body><h1>Регуляр — круговые стрелки (по эскизу)</h1>
<p>В каждой карточке: размеры 16–64 px, тёмная тема, аватар бота (круг), логотип со словом. Шрифты Onest / Manrope / Unbounded (OFL), в кривых. Палитра: хвоя #0B6E5F, мята #6FD3B9 (тёмная тема), янтарь #F0A23B.</p>
<div class="grid">{"".join(cards)}</div></body></html>''')


if __name__ == "__main__":
    main(sys.argv[1])
