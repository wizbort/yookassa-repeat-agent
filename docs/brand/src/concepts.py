"""Concept sheet for the «Регуляр» mark: 10 symbol directions + wordmarks.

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


# key: (title, idea, font, case, draw(fg, accent, knockout) -> SVG on a 64x64 grid)
CONCEPTS = {
    "01-guillemets": ("01 · «•» Ёлочки", "Слоган «в одно «да»» — русские кавычки-ёлочки, внутри точка-момент. Типографский, ни на кого не похож.",
        "Onest", "Регуляр",
        lambda fg, ac, ko: st(fg, "M16 21 7 32l9 11M27 21l-9 11 9 11M37 21l9 11-9 11M48 21l9 11-9 11", 6) + dot(32, 32, 4.5, ac)),
    "02-r-drop": ("02 · «Р» с каплей", "Ножка «Р» обрывается точкой: запас кончается — и в этот момент приходит магазин.",
        "Manrope", "Регуляр",
        lambda fg, ac, ko: st(fg, "M22 42V10h11a12 12 0 0 1 0 24H22") + dot(22, 54, 4.8, ac)),
    "03-r-level": ("03 · «Р»-уровень", "Чаша «Р» — банка с запасом: уровень виден, агент следит за ним сам.",
        "Onest", "Регуляр",
        lambda fg, ac, ko: f'<defs><clipPath id="c3{fg[1:]}"><circle cx="33" cy="24" r="9.5"/></clipPath></defs>'
        f'<rect x="20" y="25" width="28" height="12" fill="{ac}" clip-path="url(#c3{fg[1:]})"/>'
        + st(fg, "M20 56V24a13 13 0 1 1 13 13H20", 6.5)),
    "04-toggle": ("04 · Тумблер «да»", "Один раз включил — дальше само. Тумблер в положении «да» с галочкой.",
        "Manrope", "регуляр",
        lambda fg, ac, ko: f'<rect x="3" y="16" width="58" height="32" rx="16" fill="{fg}"/>' + dot(45, 32, 11.5, ko)
        + st(ac, "M40 32.5l3.5 3.5 6.5-7", 3.6)),
    "05-loop": ("05 · Петля", "Линия времени делает петлю и идёт дальше: повтор без календаря.",
        "Unbounded", "регуляр",
        lambda fg, ac, ko: st(fg, "M5 47c14 0 31-5 31-21a9.5 9.5 0 0 0-19 0c0 16 17 21 31 21", 6.5) + dot(57, 47, 4.5, ac)),
    "06-r-check": ("06 · «Р»-да", "Ножка буквы «Р» заканчивается галочкой: буква и «да» в одном знаке.",
        "Onest", "Регуляр",
        lambda fg, ac, ko: st(ac, "M10 43l10 10", 7) + st(fg, "M20 53V11h12a12 12 0 0 1 0 24H20")),
    "07-hourglass": ("07 · Часы расхода", "Песочные часы: товар убывает в своём темпе, не по календарю.",
        "Manrope", "Регуляр",
        lambda fg, ac, ko: f'<path fill="{ac}" d="M32 40l9.5 9H22.5z"/>' + st(fg, "M18 9h28M18 55h28M22 9c0 14 20 14 20 23S22 41 22 55M42 9c0 14-20 14-20 23s20 9 20 23", 5.5)),
    "08-bubble": ("08 · Реплика «да»", "Сообщение в чате с галочкой: весь сервис — один ответ покупателя.",
        "Onest", "регуляр",
        lambda fg, ac, ko: f'<path fill="{fg}" d="M32 6a26 25 0 1 1-13.5 46.2L7 56l3.6-10.6A25 25 0 0 1 32 6z"/>'
        + st(ko, "M21 31.5l7.5 7.5L44 23.5", 6) + dot(47, 13, 5, ac)),
    "09-infinity": ("09 · Бесконечность", "Одна линия без конца; точка — товар, который едет по кругу.",
        "Unbounded", "регуляр",
        lambda fg, ac, ko: st(fg, "M32 32c-6-8-10-12-16-12a12 12 0 0 0 0 24c6 0 10-4 16-12s10-12 16-12a12 12 0 0 1 0 24c-6 0-10-4-16-12", 6.5)
        + dot(48, 20, 4.6, ac)),
    "10-rhythm": ("10 · Ритм расхода", "Точки с разным шагом — расход, а не расписание; в конце — «да».",
        "Manrope", "Регуляр",
        lambda fg, ac, ko: dot(7, 40, 4, fg) + dot(17, 40, 4, fg) + dot(30, 40, 4, fg) + st(ac, "M41 37l6 6 12-15", 6.5)),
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
<title>Регуляр — 10 направлений знака</title><style>
body{{font:14px/1.4 system-ui,sans-serif;background:{PAPER};color:{INK};margin:0;padding:24px;width:1240px}}
h1{{margin:0 0 4px;font-size:24px}} .grid{{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-top:14px}}
section{{background:#fff;border-radius:14px;padding:16px 18px}} h2{{margin:0 0 2px;font-size:17px}} p{{margin:0 0 8px;color:#4a5a56;min-height:38px}}
.row{{display:flex;gap:14px;align-items:flex-end}} .sz{{text-align:center}} small{{display:block;color:#8a9894;font-size:11px}}
.tile{{width:96px;height:96px;display:grid;place-items:center;border-radius:12px}} .dk{{background:{DARK}}}
.circ{{width:96px;height:96px;border-radius:50%;overflow:hidden}} .lock{{margin-top:10px}}
</style></head><body><h1>Регуляр — 10 направлений знака</h1>
<p>В каждой карточке: размеры 16–64 px, тёмная тема, аватар бота (круг), логотип со словом. Шрифты Onest / Manrope / Unbounded (OFL), в кривых. Палитра: хвоя #0B6E5F, мята #6FD3B9 (тёмная тема), янтарь #F0A23B.</p>
<div class="grid">{"".join(cards)}</div></body></html>''')


if __name__ == "__main__":
    main(sys.argv[1])
