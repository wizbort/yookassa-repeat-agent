"""Round 3: directions built the way strong brand marks are built —
one idea tied to the name, solid geometric shapes (not uniform-stroke UI icons),
a wordmark with its own detail.

Run:  python docs/brand/src/round3.py <dir with Manrope.ttf>
Writes docs/brand/concepts/round3/*.svg and index.html.
"""
import math, sys, pathlib
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.recordingPen import DecomposingRecordingPen

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import build  # current final (4d) for reference

OUT = pathlib.Path(__file__).resolve().parent.parent / "concepts" / "round3"
PRIMARY, ACCENT, INK, PAPER, MINT, DARK = build.PRIMARY, build.ACCENT, build.INK, build.PAPER, build.MINT, build.DARK
FONT = None


def pt(a, r, c=32):
    t = math.radians(a)
    return c + r * math.sin(t), c - r * math.cos(t)


def P(x, y):
    return f"{x:.2f} {y:.2f}"


def glyphs(text, tracking=-14):
    """Outline text; returns (path d, width, [(char, x)])."""
    gs, cmap, hmtx = FONT.getGlyphSet(), FONT.getBestCmap(), FONT["hmtx"]
    pen, x, pos = SVGPathPen(gs), 0, []
    for ch in text:
        g = cmap[ord(ch)]
        gs[g].draw(TransformPen(pen, (1, 0, 0, -1, x, 0)))
        pos.append((ch, x))
        x += hmtx[g][0] + tracking
    return pen.getCommands(), x - tracking, pos


def counter_of(ch):
    """Centre and radius of the smallest contour (the counter) of a glyph, y-up font units."""
    gs = FONT.getGlyphSet()
    rec = DecomposingRecordingPen(gs)
    gs[FONT.getBestCmap()[ord(ch)]].draw(rec)
    contours, cur = [], []
    for op, args in rec.value:
        if op == "moveTo" and cur:
            contours.append(cur); cur = []
        cur += [p for p in args if p]
    contours.append(cur)
    boxes = [(min(p[0] for p in c), min(p[1] for p in c), max(p[0] for p in c), max(p[1] for p in c)) for c in contours if c]
    x0, y0, x1, y1 = min(boxes, key=lambda b: (b[2] - b[0]) * (b[3] - b[1]))
    return (x0 + x1) / 2, (y0 + y1) / 2, min(x1 - x0, y1 - y0) / 2


# ---- marks (64x64 grid; fg = main colour, ac = accent, ko = background for knock-outs) ----

def m_rr(fg, ac, ko):
    """Two lowercase «р» rotated 180° share one bowl: the name starts and ends with «р» — repeat."""
    ring = f'<path fill="{fg}" fill-rule="evenodd" d="M32 14a18 18 0 1 1 0 36a18 18 0 1 1 0-36zM32 23.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 1 0 0-17z"/>'
    return ring + f'<path fill="{fg}" d="M14 32h9.5v28H14zM40.5 4H50v28h-9.5z"/><circle cx="32" cy="32" r="4.6" fill="{ac}"/>'


def comet(a0, a1, fg, ro=27, ri=17, tip=16):
    """Solid annular sector, counter-clockwise from a0 to a1, with a pointed leading end."""
    rm = (ro + ri) / 2
    return (f'<path fill="{fg}" d="M{P(*pt(a0, ro))}A{ro} {ro} 0 0 0 {P(*pt(a1, ro))}'
            f'L{P(*pt(a1 - tip, rm))}L{P(*pt(a1, ri))}A{ri} {ri} 0 0 1 {P(*pt(a0, ri))}z"/>')


def m_comets(fg, ac, ko):
    """The owner's two-arrow cycle drawn as solid shapes: no arrowheads, motion from the pointed ends."""
    return comet(82, -48, fg) + comet(262, 132, fg) + f'<circle cx="32" cy="32" r="7" fill="{ac}"/>'


def m_bauhaus(fg, ac, ko):
    """Capital «Р» from a bar and a half-disc; the counter holds the amber dot."""
    return (f'<path fill="{fg}" fill-rule="evenodd" d="M13 6h21a17 17 0 0 1 0 34H26v18H13zM34 15.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 1 0 0-17z"/>'
            f'<circle cx="34" cy="24" r="4.6" fill="{ac}"/>')


def m_letter(fg, ac, ko):
    """Lowercase «р» from the wordmark with the amber dot in its counter."""
    d, w, _ = glyphs("р")
    cx, cy, cr = counter_of("р")
    xh, desc = FONT["OS/2"].sxHeight, 480  # Manrope «р» spans -480..x-height
    s = 46 / (xh + desc)  # glyph fills 46 of 64 units vertically
    tx, ty = 32 - (138 + 1158) / 2 * s, 9 + xh * s  # centre the glyph's bounds; ty = baseline
    return (f'<g transform="translate({tx:.2f} {ty:.2f}) scale({s:.5f})"><path fill="{fg}" d="{d}"/>'
            f'<circle cx="{cx:.1f}" cy="{-cy:.1f}" r="{cr * 0.72:.1f}" fill="{ac}"/></g>')


def m_current(fg, ac, ko):
    return build.mark(fg, ac, build.OPTIONS[build.FINAL])


CONCEPTS = {
    "r1-rr": ("1 · «р…р»: имя само повторяется", "«регуляр» начинается и кончается на «р». Две «р», повёрнутые друг к другу, делят одну чашу — получается вращение, как на эскизе, но из букв названия. Сплошные формы, не иконка.", m_rr, False),
    "r2-comets": ("2 · Эскиз как знак, а не иконка", "Те же две стрелки, но сплошными формами: без наконечников, движение задают заострённые концы. Так строят знаки Chase, Mastercard, Pepsi — геометрия вместо пиктограммы.", m_comets, False),
    "r3-bauhaus": ("3 · «Р» из брусков и полукруга", "Заглавная «Р» из двух простых фигур, в «окне» буквы — янтарная точка-товар. Строго и тяжело, как у Wise или Monzo.", m_bauhaus, False),
    "r4-wordmark": ("4 · Логотип = слово", "Как у Stripe, Ozon, Uber: главный знак — само слово. Подпись бренда — янтарные точки в обеих «р»: первая покупка и повторная. Аватар — одна «р» с точкой.", m_letter, True),
    "r5-bookends": ("5 · Слово «р…р»", "Тоже слово-логотип: первая и последняя «р» — в цвете бренда, середина — чернилами. Видно, что название повторяется само: р → р. Аватар — «р» с точкой, как в №4.", m_letter, "bookends"),
    "r0-current": ("Для сравнения: текущий 4d", "Значок «обновить» — так выглядит кнопка в интерфейсе, а не бренд.", m_current, False),
}


def svg(inner, size=64, bg=None, w=None, vb="0 0 64 64"):
    r = f'<rect x="-999" y="-999" width="3000" height="3000" fill="{bg}"/>' if bg else ""
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vb}" width="{w or size}" height="{size}">{r}{inner}</svg>'


def lockup(sym, fg_text, dots):
    d, w, pos = glyphs("регуляр")
    xh = FONT["OS/2"].sxHeight
    s = 0.42 * 64 / xh
    extra = ""
    if dots == "bookends":
        gs, cmap = FONT.getGlyphSet(), FONT.getBestCmap()
        parts = []
        for i, (ch, x) in enumerate(pos):
            pen = SVGPathPen(gs)
            gs[cmap[ord(ch)]].draw(TransformPen(pen, (1, 0, 0, -1, x, 0)))
            c = (MINT if fg_text == "#fff" else PRIMARY) if i in (0, len(pos) - 1) else fg_text
            parts.append(f'<path fill="{c}" d="{pen.getCommands()}"/>')
        d, fg_text = "", "none"
        extra = "".join(parts)
    elif dots:
        cx, cy, cr = counter_of("р")
        extra = "".join(f'<circle cx="{x + cx:.1f}" cy="{-cy:.1f}" r="{cr * 0.72:.1f}" fill="{ACCENT}"/>' for ch, x in pos if ch == "р")
    word = f'<g transform="translate({0 if dots else 80} {32 + xh * s / 2:.2f}) scale({s:.5f})"><path fill="{fg_text}" d="{d}"/>{extra}</g>'
    lead = 0 if dots else 80
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="-4 -4 {lead + w * s + 8:.1f} 72" height="60">{"" if dots else sym}{word}</svg>'


def main(font_dir):
    global FONT
    FONT = instancer.instantiateVariableFont(TTFont(f"{font_dir}/Manrope.ttf"), {"wght": 760})
    OUT.mkdir(parents=True, exist_ok=True)
    cards = []
    for key, (title, idea, f, dots) in CONCEPTS.items():
        light, dark = f(PRIMARY, ACCENT, "#fff"), f(MINT, ACCENT, DARK)
        (OUT / f"{key}.svg").write_text(svg(light))
        sizes = "".join(f'<div class="sz">{svg(light, s)}<small>{s}</small></div>' for s in (16, 24, 32, 64))
        avatar = svg(f'<g transform="translate(11.2 11.2) scale(.65)">{f("#fff", ACCENT, PRIMARY)}</g>', 96, bg=PRIMARY)
        cards.append(f'''<section class="{'ref' if key == 'r0-current' else ''}"><h2>{title}</h2><p>{idea}</p>
<div class="row">{sizes}<div class="tile dk">{svg(dark, 72)}</div><div class="circ">{avatar}</div></div>
<div class="row lk"><div>{lockup(light, INK, dots)}</div><div class="dkl">{lockup(dark, "#fff", dots)}</div></div></section>''')
    (OUT / "index.html").write_text(f'''<!doctype html><html lang="ru"><head><meta charset="utf-8">
<title>Регуляр — раунд 3</title><style>
body{{font:14px/1.45 system-ui,sans-serif;background:{PAPER};color:{INK};margin:0;padding:24px;width:1240px}}
h1{{margin:0 0 4px;font-size:24px}} .lead{{color:#4a5a56;margin:0 0 14px;max-width:1000px}}
section{{background:#fff;border-radius:14px;padding:16px 20px;margin-bottom:14px}} .ref{{opacity:.55}}
h2{{margin:0 0 2px;font-size:18px}} p{{margin:0 0 10px;color:#4a5a56;max-width:1000px}}
.row{{display:flex;gap:16px;align-items:flex-end}} .sz{{text-align:center}} small{{display:block;color:#8a9894;font-size:11px}}
.tile{{width:96px;height:96px;display:grid;place-items:center;border-radius:12px}} .dk,.dkl{{background:{DARK}}}
.circ{{width:96px;height:96px;border-radius:50%;overflow:hidden}} .lk{{margin-top:12px;align-items:stretch}} .lk>div{{padding:14px 18px;border-radius:12px;border:1px solid #eee}}
</style></head><body><h1>Регуляр — раунд 3: как строят сильные знаки</h1>
<p class="lead">Что общего у сильных знаков (Mastercard, Chase, FedEx, Wise, Stripe, Ozon): одна идея, связанная с названием; сплошные геометрические формы, а не контурная иконка; свой штрих в слове; один-два цвета. Наш 4d — пиктограмма «обновить» из набора иконок: однородная линия, круглые концы, слово стандартным шрифтом. Ниже пять направлений по этим правилам.</p>
{"".join(cards)}</body></html>''')


if __name__ == "__main__":
    main(sys.argv[1])
