"""Final «Регуляр» mark: one solid ring with an equilateral arrowhead (round 5, variant 2a),
hand-finished by the owner in docs/brand/symbol.svg — that file is the master; this script builds the rest from it.

Run:  python docs/brand/src/build.py <dir with Manrope.ttf (Google Fonts Manrope[wght])> [--tilt]
--tilt only writes docs/brand/concepts/round5/tilt.html (arrowhead tilt options).
Otherwise writes the full asset set into docs/brand/ (needs rsvg-convert for PNGs).
"""
import math, re, sys, pathlib, subprocess
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen

BRAND = pathlib.Path(__file__).resolve().parent.parent
VIOLET, LILAC, INK, PAPER, NIGHT = "#5B3BF0", "#A496FF", "#14141F", "#F6F5F2", "#15122B"

# Ring: clockwise from START to END (degrees clockwise from 12 o'clock), centre-line radius RM,
# thickness T. Arrowhead: equilateral, side = 2*HW, its axis turned inwards by TILT * (half the
# angle the head covers on the circle) so it follows the curve. TILT 0 = along the tangent.
START, END, RM, T, HW = 50, 300, 19, 12, 10.5
TILT = 0.5


def pt(a, r, c=32):
    t = math.radians(a)
    return c + r * math.sin(t), c - r * math.cos(t)


def P(p):
    return f"{p[0]:.2f} {p[1]:.2f}"


def shapes(tilt=TILT):
    """Ring path and arrowhead points in a 64x64 box, before centring."""
    ro, ri = RM + T / 2, RM - T / 2
    bx, by = pt(END, RM)
    a = math.radians(END)
    tx, ty = math.cos(a), math.sin(a)                 # clockwise tangent
    nx, ny = (32 - bx) / RM, (32 - by) / RM           # towards the centre
    h = HW * math.sqrt(3)                             # equilateral: height = side * √3/2
    phi = tilt * (h / RM) / 2
    ux, uy = tx * math.cos(phi) + nx * math.sin(phi), ty * math.cos(phi) + ny * math.sin(phi)
    vx, vy = -uy, ux
    b0x, b0y = bx - ux * 1.5, by - uy * 1.5           # overlap the ring a little: no seam
    head = [(b0x + vx * HW, b0y + vy * HW), (b0x + ux * h, b0y + uy * h), (b0x - vx * HW, b0y - vy * HW)]

    # Cut the ring's end parallel to the arrowhead base (just inside the triangle), so no corner
    # of the ring pokes out past the base and both wings look the same width.
    qx, qy = b0x + ux * 0.8, b0y + uy * 0.8

    def cut(r):
        px, py = qx - 32, qy - 32
        k = vx * px + vy * py
        disc = math.sqrt(k * k - (px * px + py * py - r * r))
        ex, ey = pt(END, r)
        return min(((qx + vx * s, qy + vy * s) for s in (-k + disc, -k - disc)),
                   key=lambda p: math.hypot(p[0] - ex, p[1] - ey))

    ring = (f"M{P(pt(START, ro))}A{ro} {ro} 0 1 1 {P(cut(ro))}"
            f"L{P(cut(ri))}A{ri} {ri} 0 1 0 {P(pt(START, ri))}z")
    return ring, head


def mark(color, tilt=TILT):
    """The mark centred in a 64x64 box by its real bounds."""
    ring, head = shapes(tilt)
    ro = RM + T / 2
    pts = head + [pt(a, ro) for a in range(START, END + 1, 2)]
    x0, x1 = min(p[0] for p in pts), max(p[0] for p in pts)
    y0, y1 = min(p[1] for p in pts), max(p[1] for p in pts)
    dx, dy = 32 - (x0 + x1) / 2, 32 - (y0 + y1) / 2
    tri = "M" + "L".join(P(p) for p in head) + "z"
    return f'<g transform="translate({dx:.2f} {dy:.2f})"><path fill="{color}" d="{ring}"/><path fill="{color}" d="{tri}"/></g>'


def master_mark(color):
    """The mark as drawn by hand in docs/brand/symbol.svg (the master since 2026-12-06): its paths, recoloured."""
    paths = re.findall(r'<path[^>]*\sd="([^"]+)"', (BRAND / "symbol.svg").read_text())
    return "".join(f'<path fill="{color}" d="{d}"/>' for d in paths)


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


def tilt_sheet():
    cells = "".join(f'<div><b>наклон {t}</b>{svg(mark(VIOLET, t), w=220, h=220)}{svg(mark(VIOLET, t), w=32, h=32)}{svg(mark(VIOLET, t), w=16, h=16)}</div>'
                    for t in (0, 0.5, 1))
    (BRAND / "concepts" / "round5" / "tilt.html").write_text(
        f'<!doctype html><meta charset=utf-8><style>body{{font:14px system-ui;background:{PAPER};padding:20px;margin:0;width:760px}}'
        f'div{{display:inline-flex;flex-direction:column;align-items:center;gap:8px;background:#fff;border-radius:12px;padding:12px;margin:4px}}</style>{cells}')


def main(font_dir):
    font = instancer.instantiateVariableFont(TTFont(f"{font_dir}/Manrope.ttf"), {"wght": 800})
    xh = font["OS/2"].sxHeight
    wd, ww = text_path(font, "регуляр", tracking=-30)

    def word(color, x, baseline, xheight):
        s = xheight / xh
        return f'<g transform="translate({x:.2f} {baseline:.2f}) scale({s:.5f})"><path fill="{color}" d="{wd}"/></g>', ww * s

    XH = 0.46 * 64  # wordmark x-height relative to the 64-unit symbol
    mark = master_mark  # build everything from the hand-edited master; symbol.svg itself is never rewritten
    for theme, mc, tc in (("", VIOLET, INK), ("-dark", LILAC, "#fff")):
        m = mark(mc)
        if theme:
            (BRAND / f"symbol{theme}.svg").write_text(svg(m))
        g, w = word(tc, 76, 32 + XH / 2, XH)
        (BRAND / f"logo{theme}.svg").write_text(svg(m + g, vb=f"0 0 {76 + w:.1f} 64"))
        _, w = word(tc, 0, 0, 0.4 * 64)
        W = max(64, w)
        g, _ = word(tc, (W - w) / 2, 64 + 12 + 0.4 * 64, 0.4 * 64)
        (BRAND / f"logo-stacked{theme}.svg").write_text(
            svg(f'<g transform="translate({(W - 64) / 2:.2f} 0)">{m}</g>{g}', vb=f"0 0 {W:.1f} {64 + 12 + 0.4 * 64 + 10:.1f}"))

    def white(scale):
        o = 32 * (1 - scale)
        return f'<g transform="translate({o:.2f} {o:.2f}) scale({scale})">{mark("#fff")}</g>'

    (BRAND / "bot-avatar.svg").write_text(svg(white(0.72), bg=VIOLET))  # Telegram crops a circle
    (BRAND / "favicon.svg").write_text(svg(f'<rect width="64" height="64" rx="15" fill="{VIOLET}"/>{white(0.8)}'))
    (BRAND / "apple-touch-icon.svg").write_text(svg(white(0.68), bg=VIOLET))
    # OG cover 1200x630: violet field, white logo, nothing else.
    s = 170 / 64
    lw = (76 + ww * XH / xh) * s
    g, _ = word("#fff", 76, 32 + XH / 2, XH)
    og = (f'<rect width="1200" height="630" fill="{VIOLET}"/>'
          f'<g transform="translate({(1200 - lw) / 2:.1f} {315 - 32 * s:.1f}) scale({s:.4f})">{mark("#fff")}{g}</g>')
    (BRAND / "og-cover.svg").write_text(svg(og, vb="0 0 1200 630"))

    for src, out, (w, h) in (("bot-avatar.svg", "bot-avatar-640.png", (640, 640)), ("favicon.svg", "favicon-32.png", (32, 32)),
                             ("apple-touch-icon.svg", "apple-touch-icon-180.png", (180, 180)), ("og-cover.svg", "og-cover-1200x630.png", (1200, 630))):
        subprocess.run(["rsvg-convert", "-w", str(w), "-h", str(h), "-o", str(BRAND / out), str(BRAND / src)], check=True)
    for tmp in ("apple-touch-icon.svg", "og-cover.svg"):
        (BRAND / tmp).unlink()


if __name__ == "__main__":
    tilt_sheet() if "--tilt" in sys.argv else main(sys.argv[1])
