"""Concept sheet for the «Регуляр» mark: 4 symbol directions + wordmark.

Run:  python docs/brand/src/concepts.py <path-to-Onest[wght].ttf>
Writes docs/brand/concepts/*.svg and docs/brand/concepts/index.html.
"""
import math, sys, pathlib
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen

OUT = pathlib.Path(__file__).resolve().parent.parent / "concepts"
PRIMARY, ACCENT, INK, PAPER, MINT, DARK = "#0B6E5F", "#F0A23B", "#13211E", "#F7F5EF", "#6FD3B9", "#0F1A18"


def p(a, r=22, c=32):
    """Point on a circle; angle in degrees clockwise from 12 o'clock."""
    t = math.radians(a)
    return f"{c + r * math.sin(t):.2f} {c - r * math.cos(t):.2f}"


S = 'fill="none" stroke-linecap="round" stroke-linejoin="round"'

# Each concept: f(fg, accent) -> inner SVG markup on a 64x64 grid.
CONCEPTS = {
    "a-arrow-r": ("A · «Р» из стрелки-повтора",
        "Чаша буквы «Р» — круговая стрелка: заказ возвращается сам.",
        lambda fg, ac: f'<g {S} stroke="{fg}" stroke-width="7">'
        f'<path d="M19 55V10h13a13 13 0 0 1 0 26h-1"/></g>'
        f'<path d="M25 36l7.5-6.5v13z" fill="{ac}"/>'),
    "b-level": ("B · Уровень, который пополняется",
        "Запас в «банке» на исходе — и снова до краёв. Точка-капля = пополнение.",
        lambda fg, ac: f'<defs><clipPath id="cb"><circle cx="32" cy="32" r="18.5"/></clipPath></defs>'
        f'<circle cx="32" cy="32" r="22" {S} stroke="{fg}" stroke-width="6"/>'
        f'<path clip-path="url(#cb)" fill="{fg}" d="M8 38c6-4 10-4 16 0s10 4 16 0 10-4 16 0V60H8z"/>'
        f'<circle cx="32" cy="23" r="4.5" fill="{ac}"/>'),
    "c-loop-check": ("C · Цикл, который замыкается в «да»",
        "Одна линия: галочка «да» переходит в круг повторения; точка — расход товара.",
        lambda fg, ac: f'<path {S} stroke="{fg}" stroke-width="7" '
        f'd="M20 33l8.5 8.5L{p(42)}A22 22 0 1 1 {p(300)}"/>'
        f'<circle cx="{p(338).split()[0]}" cy="{p(338).split()[1]}" r="4.5" fill="{ac}"/>'),
    "d-monogram": ("D · Монограмма «Р» для аватара",
        "Стержень + кольцо = «Р»; точка внутри — момент, когда пора заказать.",
        lambda fg, ac: f'<rect x="2" y="2" width="60" height="60" rx="18" fill="{fg}"/>'
        f'<g {S} stroke="{INK if fg == MINT else "#fff"}" stroke-width="7"><path d="M24 50V17"/>'
        f'<circle cx="33.5" cy="26.5" r="9.5"/></g>'
        f'<circle cx="33.5" cy="26.5" r="3.2" fill="{ac}"/>'),
}


def svg(inner, size=64, bg=None, vb="0 0 64 64"):
    r = f'<rect width="100%" height="100%" fill="{bg}"/>' if bg else ""
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vb}" width="{size}" height="{size}">{r}{inner}</svg>'


def wordmark(font_path, text="Регуляр", wght=620, tracking=-10):
    """Outline `text` with Onest at the given weight; returns (path_d, width, capHeight) in font units."""
    f = instancer.instantiateVariableFont(TTFont(font_path), {"wght": wght})
    gs, cmap, hmtx = f.getGlyphSet(), f.getBestCmap(), f["hmtx"]
    pen, x = SVGPathPen(gs), 0
    for ch in text:
        g = cmap[ord(ch)]
        gs[g].draw(TransformPen(pen, (1, 0, 0, -1, x, 0)))  # flip y for SVG
        x += hmtx[g][0] + tracking
    return pen.getCommands(), x - tracking, f["OS/2"].sCapHeight


def lockup(sym, d, w, cap, fg_text, scale=0.05):
    # symbol 64u tall; wordmark cap height = 0.56 of symbol, baseline aligned with optical centre.
    s = 64 * 0.56 / cap
    tw = w * s
    total = 64 + 18 + tw
    inner = (f'{sym}<g transform="translate(82 {32 + cap * s / 2:.2f}) scale({s:.5f})">'
             f'<path fill="{fg_text}" d="{d}"/></g>')
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {total:.1f} 64" height="64">{inner}</svg>'


def main(font):
    OUT.mkdir(parents=True, exist_ok=True)
    d, w, cap = wordmark(font)
    cards = []
    for key, (title, idea, f) in CONCEPTS.items():
        light, dark = f(PRIMARY, ACCENT), f(MINT, ACCENT)
        (OUT / f"{key}.svg").write_text(svg(light))
        sizes = "".join(f'<div class="sz">{svg(light, s)}<small>{s}</small></div>' for s in (16, 24, 32, 48, 96))
        avatar = svg(f(PRIMARY, ACCENT), 120, bg=PAPER) if key == "d-monogram" else svg(f'<g transform="translate(9.6 9.6) scale(.7)">{f("#fff", ACCENT)}</g>', 120, bg=PRIMARY)
        cards.append(f'''<section><h2>{title}</h2><p>{idea}</p>
<div class="row">{sizes}</div>
<div class="row"><div class="tile">{svg(light, 120)}</div><div class="tile dk">{svg(dark, 120)}</div>
<div class="tile av"><div class="circ">{avatar}</div><small>аватар, круг</small></div></div>
<div class="lock">{lockup(light, d, w, cap, INK)}</div>
<div class="lock dk">{lockup(dark, d, w, cap, "#fff")}</div></section>''')
    sw = "".join(f'<div class="swatch" style="background:{c};color:{t}"><b>{n}</b>{c}<br><small>{note}</small></div>' for n, c, t, note in [
        ("Хвоя · primary", PRIMARY, "#fff", "текст на белом 6.2:1 AA"),
        ("Мята · primary на тёмном", MINT, INK, "на #0F1A18 9.9:1 AA"),
        ("Янтарь · accent", ACCENT, INK, "только акцент; тёмный текст на нём 7.9:1"),
        ("Чернила · text", INK, "#fff", "на белом 16.6:1"),
        ("Бумага · фон", PAPER, INK, "чернила на ней 15.2:1"),
        ("Ночь · тёмный фон", DARK, "#fff", "белый на ней 17.8:1")])
    (OUT / "index.html").write_text(f'''<!doctype html><html lang="ru"><head><meta charset="utf-8">
<title>Регуляр — концепции логотипа</title><style>
body{{font:15px/1.45 system-ui,sans-serif;background:{PAPER};color:{INK};margin:0;padding:32px;max-width:1100px}}
h1{{margin:0 0 4px}} section{{background:#fff;border-radius:16px;padding:20px 24px;margin:20px 0}}
h2{{margin:0 0 4px;font-size:20px}} p{{margin:0 0 12px;color:#4a5a56}}
.row{{display:flex;gap:16px;align-items:flex-end;flex-wrap:wrap;margin:8px 0}} .sz{{text-align:center}} small{{display:block;color:#7a8a86;font-size:11px}}
.tile{{width:150px;height:150px;display:grid;place-items:center;border-radius:12px;background:#fff;border:1px solid #e6e3da}}
.dk{{background:{DARK}!important;border-color:{DARK}!important}} .av{{background:#eceae3;flex-direction:column}}
.circ{{width:120px;height:120px;border-radius:50%;overflow:hidden}}
.lock{{padding:16px;border-radius:12px;margin-top:8px}} .lock svg{{height:56px;width:auto}}
.swatches{{display:flex;flex-wrap:wrap;gap:10px}} .swatch{{width:170px;padding:12px;border-radius:12px;font-size:13px}} .swatch b{{display:block}}
</style></head><body><h1>Регуляр — 4 концепции знака</h1>
<p>Шрифт словесного знака — Onest (OFL, кириллица), вес 620, переведён в кривые. Цвета — одна палитра для всех концепций.</p>
<div class="swatches">{sw}</div>{"".join(cards)}</body></html>''')


if __name__ == "__main__":
    main(sys.argv[1])
