"""Round 4: rules taken from a board of 36 real brand marks.

One solid silhouette, one saturated colour, readable at 16 px in one colour,
avatar mark fills the circle. Run:  python docs/brand/src/round4.py <dir with Manrope.ttf>
"""
import math, sys, pathlib
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import round3 as r3

OUT = pathlib.Path(__file__).resolve().parent.parent / "concepts" / "round4"
COLORS = [("Фиолет", "#5B3BF0"), ("Коралл", "#F0532E"), ("Слива", "#7A1FA2"), ("Мандарин", "#FF7A1A")]
MAIN = COLORS[0][1]
INK, PAPER = "#14141F", "#F6F5F2"


def pt(a, r, cx=32, cy=32):
    t = math.radians(a)
    return cx + r * math.sin(t), cy - r * math.cos(t)


def P(p):
    return f"{p[0]:.2f} {p[1]:.2f}"


# ---- marks: solid, one colour, 64x64 ----

def m_uturn(c):
    """«Р»-разворот: the bowl turns back towards the stem as a solid arrow."""
    return (f'<rect x="9" y="5" width="13" height="54" fill="{c}"/>'
            f'<path fill="none" stroke="{c}" stroke-width="13" d="M15 11.5h17a12 12 0 0 1 0 24h-1"/>'
            f'<path fill="{c}" stroke="{c}" stroke-width=".6" d="M23.5 35.5 37.5 23v25z"/>')


def m_ring(c):
    """Кольцо-повтор: one thick ring whose pointed end overlaps its own start."""
    ro, ri = 27, 14
    rm = (ro + ri) / 2
    a0, a1 = 20, 340  # clockwise from a0 to a1
    body = (f'M{P(pt(a0, ro))}A{ro} {ro} 0 1 1 {P(pt(a1, ro))}'
            f'L{P(pt(a1 + 26, rm))}L{P(pt(a1, ri))}A{ri} {ri} 0 1 0 {P(pt(a0, ri))}z')
    return f'<path fill="{c}" d="{body}"/>'


def m_check(c):
    """«Р»-да: heavy «Р» whose stem foot kicks out as the short arm of a check."""
    return (f'<path fill="none" stroke="{c}" stroke-width="13" stroke-linejoin="miter" d="M4 44 17.5 56V6h15a12.5 12.5 0 0 1 0 25H17"/>')


def m_bubble(c):
    """«Р»-реплика: the bowl is a chat bubble, its tail is the stem — the buyer's «да» in the chat."""
    return (f'<path fill="{c}" fill-rule="evenodd" d="M34 4a23 23 0 1 1-12 42.6V60H9V27A25 25 0 0 1 34 4z'
            f'M34 18a9 9 0 1 0 0 18a9 9 0 1 0 0-18z"/>')


def m_hook(c):
    """Lowercase «р» whose descender hooks back to the left — the order comes round again."""
    return (f'<circle cx="37" cy="24" r="13" fill="none" stroke="{c}" stroke-width="11"/>'
            f'<path fill="none" stroke="{c}" stroke-width="11" d="M24 11v33a14 14 0 0 1-14 14H5"/>')


CONCEPTS = [
    ("1 · «Р»-разворот", "Чаша «Р» разворачивается стрелкой обратно к ножке: заказ возвращается. Одна сплошная фигура, как R у Revolut или M у Monzo.", m_uturn),
    ("2 · Кольцо-повтор", "Одно толстое кольцо: заострённый конец заходит на собственное начало. Цикл одной формой, без деталей.", m_ring),
    ("3 · «Р»-да", "Ножка «Р» снизу уходит в короткое плечо галочки: буква и «да» одним силуэтом.", m_check),
    ("4 · «Р»-реплика", "Чаша «Р» — облачко сообщения, хвостик облачка — ножка буквы. Сервис — это ответ «да» в чате.", m_bubble),
    ("5 · «р» с возвратом", "Строчная «р», хвост которой загибается обратно. Та же «р» стоит в конце слова — подпись бренда.", m_hook),
]


def svg(inner, size=64, bg=None, w=None, vb="0 0 64 64"):
    r = f'<rect x="-999" y="-999" width="3000" height="3000" fill="{bg}"/>' if bg else ""
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vb}" width="{w or size}" height="{size}">{r}{inner}</svg>'


def lockup(f, c, text_c):
    d, w, pos = r3.glyphs("регуляр", tracking=-30)
    xh = r3.FONT["OS/2"].sxHeight
    s = 0.46 * 64 / xh
    word = f'<g transform="translate(76 {32 + xh * s / 2:.2f}) scale({s:.5f})"><path fill="{text_c}" d="{d}"/></g>'
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="-4 -4 {76 + w * s + 8:.1f} 72" height="62">{f(c)}{word}</svg>'


def main(font_dir):
    r3.FONT = instancer.instantiateVariableFont(TTFont(f"{font_dir}/Manrope.ttf"), {"wght": 800})
    OUT.mkdir(parents=True, exist_ok=True)
    cards = []
    for i, (title, idea, f) in enumerate(CONCEPTS, 1):
        (OUT / f"{i}.svg").write_text(svg(f(MAIN)))
        sizes = "".join(f'<div class="sz">{svg(f(MAIN), s)}<small>{s}</small></div>' for s in (16, 24, 32, 64))
        mono = f'<div class="sz">{svg(f(INK), 32)}<small>1 цвет</small></div>'
        white = '<g transform="translate(8.96 8.96) scale(.72)">' + f("#fff") + "</g>"
        avs = "".join(f'<div class="sz"><div class="circ" style="width:{s}px;height:{s}px">'
                      f'{svg(white, s, bg=col)}</div><small>{n}</small></div>'
                      for (n, col), s in zip(COLORS, (96, 72, 72, 72)))
        cards.append(f'''<section><h2>{title}</h2><p>{idea}</p>
<div class="row">{sizes}{mono}<div class="sep"></div>{avs}</div>
<div class="row lk"><div>{lockup(f, MAIN, INK)}</div><div class="dk">{lockup(f, "#fff", "#fff")}</div></div></section>''')
    (OUT / "index.html").write_text(f'''<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Регуляр — раунд 4</title><style>
body{{font:14px/1.45 system-ui,sans-serif;background:{PAPER};color:{INK};margin:0;padding:24px;width:1240px}}
h1{{margin:0 0 4px;font-size:24px}} .lead{{color:#555;margin:0 0 14px;max-width:1050px}}
section{{background:#fff;border-radius:14px;padding:16px 20px;margin-bottom:14px}} h2{{margin:0 0 2px;font-size:18px}} p{{margin:0 0 10px;color:#555}}
.row{{display:flex;gap:16px;align-items:flex-end}} .sz{{text-align:center}} small{{display:block;color:#999;font-size:11px}}
.circ{{border-radius:50%;overflow:hidden;line-height:0}} .sep{{width:1px;align-self:stretch;background:#eee}}
.lk{{margin-top:12px;align-items:stretch}} .lk>div{{padding:14px 18px;border-radius:12px;border:1px solid #eee}} .dk{{background:{MAIN}}}
</style></head><body><h1>Регуляр — раунд 4: правила с доски 36 брендов</h1>
<p class="lead">Один сплошной силуэт; один насыщенный цвет, не зелёный; читается в 16 px и одним цветом; в аватаре знак заполняет круг. Слово — Manrope 800 с плотной разрядкой. Справа в каждой строке — аватар в четырёх кандидатах цвета: фиолет #5B3BF0, коралл #F0532E, слива #7A1FA2, мандарин #FF7A1A.</p>
{"".join(cards)}</body></html>''')


if __name__ == "__main__":
    main(sys.argv[1])
