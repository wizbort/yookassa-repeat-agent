"""Round 5: round-4 #2 (one thick ring) with a real solid arrowhead.

Run:  python docs/brand/src/round5.py <dir with Manrope.ttf>
"""
import math, sys, pathlib
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import round3 as r3
import round4 as r4

OUT = pathlib.Path(__file__).resolve().parent.parent / "concepts" / "round5"


def pt(a, r, c=32):
    t = math.radians(a)
    return c + r * math.sin(t), c - r * math.cos(t)


def P(p):
    return f"{p[0]:.2f} {p[1]:.2f}"


def ring_arrow(c, start, end, rm=19, t=12, hw=10.5, head=16, cw=True):
    """Solid ring from `start` to `end` (degrees clockwise from 12 o'clock) plus a solid
    arrowhead: base across the ring at `end` (half-width hw), tip `head` units further along the circle."""
    s = 1 if cw else -1
    ro, ri = rm + t / 2, rm - t / 2
    span = (end - start) * s % 360
    large = int(span > 180)
    sweep_o, sweep_i = (1, 0) if cw else (0, 1)
    body = (f"M{P(pt(start, ro))}A{ro} {ro} 0 {large} {sweep_o} {P(pt(end, ro))}"
            f"L{P(pt(end, ri))}A{ri} {ri} 0 {large} {sweep_i} {P(pt(start, ri))}z")
    bx, by = pt(end, rm)
    a = math.radians(end)
    tx, ty = bx + s * math.cos(a) * head, by + s * math.sin(a) * head  # straight along the tangent
    # pull the tip 60% of the way back towards the circle so the head follows the curve
    d = math.hypot(tx - 32, ty - 32)
    k = (rm + (d - rm) * 0.4) / d
    tip = (32 + (tx - 32) * k, 32 + (ty - 32) * k)
    arrow = f"M{P(pt(end - s * 3, rm + hw))}L{P(tip)}L{P(pt(end - s * 3, rm - hw))}z"
    return f'<path fill="{c}" d="{body}"/><path fill="{c}" d="{arrow}"/>'


VARIANTS = [
    ("2a · Стрелка сверху", "Кольцо по часовой, наконечник наверху смотрит вправо: «едет дальше». Зазор умеренный.",
     lambda c: ring_arrow(c, 50, 300)),
    ("2b · Почти замкнуто", "Наконечник почти догоняет хвост: цикл замыкается, но не закрыт. Самый «один знак».",
     lambda c: ring_arrow(c, 22, 300)),
    ("2c · Как на эскизе", "Против часовой, как стрелки на твоём рисунке; наконечник слева сверху.",
     lambda c: ring_arrow(c, 310, 60, cw=False)),
    ("2d · Крупный наконечник", "Наконечник шире и длиннее, кольцо тоньше: стрелка главная, читается даже в 16 px.",
     lambda c: ring_arrow(c, 55, 295, rm=19, t=10, hw=12.5, head=19)),
]


def main(font_dir):
    r3.FONT = instancer.instantiateVariableFont(TTFont(f"{font_dir}/Manrope.ttf"), {"wght": 800})
    OUT.mkdir(parents=True, exist_ok=True)
    cards = []
    for i, (title, idea, f) in enumerate(VARIANTS):
        key = title.split(" ")[0]
        (OUT / f"{key}.svg").write_text(r4.svg(f(r4.MAIN)))
        sizes = "".join(f'<div class="sz">{r4.svg(f(r4.MAIN), s)}<small>{s}</small></div>' for s in (16, 24, 32, 64))
        big = f'<div class="sz">{r4.svg(f(r4.MAIN), 150)}</div>'
        mono = f'<div class="sz">{r4.svg(f(r4.INK), 32)}<small>1 цвет</small></div>'
        white = '<g transform="translate(8.96 8.96) scale(.72)">' + f("#fff") + "</g>"
        avs = "".join(f'<div class="sz"><div class="circ" style="width:{s}px;height:{s}px">{r4.svg(white, s, bg=col)}</div><small>{n}</small></div>'
                      for (n, col), s in zip(r4.COLORS[:2], (110, 72)))
        cards.append(f'''<section><h2>{title}</h2><p>{idea}</p>
<div class="row">{big}{sizes}{mono}<div class="sep"></div>{avs}</div>
<div class="row lk"><div>{r4.lockup(f, r4.MAIN, r4.INK)}</div><div class="dk">{r4.lockup(f, "#fff", "#fff")}</div></div></section>''')
    (OUT / "index.html").write_text(f'''<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Регуляр — кольцо со стрелкой</title><style>
body{{font:14px/1.45 system-ui,sans-serif;background:{r4.PAPER};color:{r4.INK};margin:0;padding:24px;width:1240px}}
h1{{margin:0 0 14px;font-size:24px}} .grid{{display:grid;grid-template-columns:1fr 1fr;gap:14px}}
section{{background:#fff;border-radius:14px;padding:16px 18px}} h2{{margin:0 0 2px;font-size:18px}} p{{margin:0 0 10px;color:#555;min-height:40px}}
.row{{display:flex;gap:12px;align-items:flex-end;flex-wrap:wrap}} .sz{{text-align:center}} small{{display:block;color:#999;font-size:11px}}
.circ{{border-radius:50%;overflow:hidden;line-height:0}} .sep{{width:1px;align-self:stretch;background:#eee}}
.lk{{margin-top:12px;align-items:stretch;flex-wrap:nowrap}} .lk>div{{padding:10px 12px;border-radius:12px;border:1px solid #eee}} .lk svg{{height:46px;width:auto}} .dk{{background:{r4.MAIN}}}
</style></head><body><h1>Регуляр — кольцо с настоящей стрелкой</h1><div class="grid">{"".join(cards)}</div></body></html>''')


if __name__ == "__main__":
    main(sys.argv[1])
