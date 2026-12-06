import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { typo } from '../format';
import { Icon, Menu, navigate } from '../ui';
import './tour.css';

// Demo tour on the REAL interface: spotlights an element, and on «Далее» types and clicks it
// the way a person would, waits for the real API, then moves on. State lives in sessionStorage,
// so the tour survives route changes; each visitor gets their own test shop and buyer.

const KEY = 'regulyar.tour';
const SHOP_KEY = 'regulyar.tour.shop';
export const TOUR_EVENT = 'regulyar:tour';

type Ctx = { shop: { id: string; inviteCode: string; name: string } | null };
interface Step {
  path?: (c: Ctx) => string | null;
  /** Before the step shows (e.g. switch tab, reset the buyer). */
  before?: (c: Ctx) => Promise<void> | void;
  target?: string;
  /** Spotlight this while `target` has not appeared yet (e.g. the AI progress). */
  pending?: string;
  title: string;
  text: string;
  /** What «Далее» does on the real page before advancing. */
  run?: (c: Ctx) => Promise<void>;
  final?: boolean;
  /** What «Далее» will click next: if it is below the spotlight, the card goes above so it never covers it. */
  next?: string;
}

export const tourActive = () => readState().active;
function readState(): { i: number; active: boolean } {
  try {
    return { i: 0, active: false, ...JSON.parse(sessionStorage.getItem(KEY) ?? '{}') };
  } catch {
    return { i: 0, active: false };
  }
}
const writeState = (s: { i: number; active: boolean }) => {
  sessionStorage.setItem(KEY, JSON.stringify(s));
  dispatchEvent(new Event(TOUR_EVENT));
};
const BUYER_FLAG = 'regulyar.tour.buyerShop';
const has = (sel: string) => !!document.querySelector(sel);
const resetBuyer = () => {
  sessionStorage.removeItem('regulyar.t');
  sessionStorage.removeItem('regulyar.demoNote');
  localStorage.removeItem('regulyar.buyer');
};
/** «Начать тур»: a clean run — own new shop, own new buyer. */
export const startTour = () => {
  sessionStorage.removeItem(SHOP_KEY);
  sessionStorage.removeItem(BUYER_FLAG);
  writeState({ i: 0, active: true });
};
/** The start card never shows a stale popover; resuming is offered by the floating button. */
export const pauseTour = () => {
  const s = readState();
  if (s.active) writeState({ i: s.i, active: false });
};
export const rememberTourShop = (shop: { id: string; inviteCode: string; name: string }) => sessionStorage.setItem(SHOP_KEY, JSON.stringify(shop));
const ctx = (): Ctx => {
  try {
    return { shop: JSON.parse(sessionStorage.getItem(SHOP_KEY) ?? 'null') };
  } catch {
    return { shop: null };
  }
};

// ---------- helpers that act like a person ----------
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor(sel: string, ms = 15000): Promise<HTMLElement> {
  const t0 = Date.now();
  for (;;) {
    const el = document.querySelector<HTMLElement>(sel);
    if (el) return el;
    if (Date.now() - t0 > ms) throw new Error('Страница не ответила вовремя — нажмите «Далее» ещё раз или сделайте шаг сами');
    await sleep(200);
  }
}
async function waitText(scope: string, re: RegExp, ms = 20000) {
  const t0 = Date.now();
  while (!re.test(document.querySelector(scope)?.textContent ?? '')) {
    if (Date.now() - t0 > ms) throw new Error('Ответ сервера задерживается — подождите и нажмите «Далее» ещё раз');
    await sleep(300);
  }
}
async function click(sel: string) {
  const el = await waitFor(sel);
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  await sleep(250);
  el.click();
}
async function clickText(scope: string, re: RegExp, ms = 20000) {
  const t0 = Date.now();
  for (;;) {
    const btn = [...document.querySelectorAll<HTMLButtonElement>(`${scope} button`)].find((b) => re.test(b.textContent ?? '') && !b.disabled);
    if (btn) {
      btn.scrollIntoView({ block: 'center', behavior: 'smooth' });
      await sleep(300);
      btn.click();
      return;
    }
    if (Date.now() - t0 > ms) throw new Error('Кнопка ещё не появилась — подождите и нажмите «Далее» ещё раз');
    await sleep(300);
  }
}
const setValue = (el: HTMLInputElement, v: string) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, v);
  el.dispatchEvent(new Event('input', { bubbles: true }));
};
async function typeInto(sel: string, text: string) {
  const el = (await waitFor(sel)) as HTMLInputElement;
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  el.focus();
  setValue(el, '');
  for (let i = 1; i <= text.length; i++) {
    setValue(el, text.slice(0, i));
    await sleep(40);
  }
}

// ---------- the script ----------
const STEPS: Step[] = [
  {
    path: () => '/shop/new',
    target: '[data-tour=shop-name]',
    next: '[data-tour=cat-pets]',
    title: 'Магазин подключается сам',
    text: 'Без разработки: название, ключ ЮKassa и прайс. Тур заполнит сам.',
    run: async () => {
      if (has('[data-tour=token-hint]') || has('[data-tour=sample]') || has('[data-tour=share]')) return;
      await typeInto('[data-tour=shop-name]', 'Зоомагазин у дома');
      await click('[data-tour=cat-pets]');
      await click('[data-tour=next0]');
      await waitFor('[data-tour=token-hint]');
    },
  },
  {
    target: '[data-tour=token-hint]',
    next: '[data-tour=demo-shop]',
    title: 'Ключ ЮKassa',
    text: 'Магазин берёт MCP-токен в личном кабинете ЮKassa. Для демо подключим тестовый магазин — у каждого свой.',
    run: async () => {
      if (!has('[data-tour=checked-line]')) await click('[data-tour=demo-shop]');
      await waitFor('[data-tour=checked-line]', 20000);
    },
  },
  {
    target: '[data-tour=checked-line]',
    next: '[data-tour=sample]',
    title: 'Ключ проверен через MCP',
    text: 'Регуляр вызвал get_payments — ЮKassa ответила. Это настоящий вызов MCP ЮKassa.',
    run: async () => {
      if (!has('[data-tour=edit-row]') && !has('[data-tour=ai-progress]')) await click('[data-tour=sample]');
    },
  },
  {
    target: '[data-tour=edit-row]',
    pending: '[data-tour=ai-progress]',
    title: 'ИИ собрал витрину',
    text: 'ИИ привёл названия, фасовку и данные для чека. Видно, что было в прайсе.',
  },
  {
    target: '[data-tour=edit-price]',
    next: '[data-tour=done-storefront]',
    title: 'Витрину можно поправить руками',
    text: 'Название, цена, наличие — прямо здесь. Тур изменит цену и откроет ссылку для покупателей.',
    run: async () => {
      if (has('[data-tour=share]')) return;
      const el = (await waitFor('[data-tour=edit-price]')) as HTMLInputElement;
      const v = Math.max(1, Math.round(Number(el.value.replace(',', '.')) * 0.9));
      await typeInto('[data-tour=edit-price]', String(v));
      el.blur();
      await sleep(700);
      await click('[data-tour=done-storefront]');
      await waitFor('[data-tour=share-qr]');
    },
  },
  {
    target: '[data-tour=share]',
    title: 'Ссылка и QR для покупателей',
    text: 'Эту ссылку магазин отдаёт покупателям: на кассе, в чеке, в чате. Дальше — глазами покупателя.',
  },
  {
    path: (c) => (c.shop ? `/s/${encodeURIComponent(c.shop.inviteCode)}` : null),
    before: (c) => {
      // A fresh web buyer once per tour shop; runs before navigation so the storefront mounts logged out.
      if (c.shop && sessionStorage.getItem(BUYER_FLAG) !== c.shop.id) resetBuyer();
    },
    target: '[data-tour=join-name], [data-tour=tab-inbox]',
    next: '[data-tour=join-submit]',
    title: 'Теперь — покупатель',
    text: 'Покупатель открывает ссылку: в Telegram это бот, без Telegram — эта страница.',
    run: async (c) => {
      if (has('[data-tour=tab-inbox]')) return; // already joined
      await typeInto('[data-tour=join-name]', 'Анна');
      await typeInto('[data-tour=join-contact]', `anna.${Date.now().toString(36)}@example.com`);
      await click('[data-tour=join-submit]');
      await waitFor('[data-tour=tab-inbox]');
      if (c.shop) sessionStorage.setItem(BUYER_FLAG, c.shop.id);
    },
  },
  {
    before: async () => {
      await click('[data-tour=tab-inbox]');
    },
    target: '[data-tour=inbox]',
    title: 'Бот ведёт покупателя',
    text: 'Магазин помнит прошлую покупку. Купим тот же товар снова — и агент предложит привозить его сам.',
    run: async () => {
      await click('[data-tour=tab-catalog]');
      await waitFor('[data-tour=product-hit]');
    },
  },
  {
    target: '[data-tour=product-hit]',
    next: '[data-tour=cart-open]',
    title: 'Покупка',
    text: 'Тур добавит товар и оплатит сохранённой тестовой картой — настоящий create_payment в ЮKassa.',
    run: async () => {
      if (has('[data-tour=paid-banner]')) return;
      await click('[data-tour=product-hit] .add');
      await click('[data-tour=cart-open]');
      await click('[data-tour=pay]');
      await waitFor('[data-tour=paid-banner]', 20000);
    },
  },
  {
    before: async () => {
      await click('[data-tour=tab-inbox]');
    },
    target: '[data-tour=inbox]',
    title: 'Агент предлагает поручение',
    text: 'Поручение — разрешение привозить, когда заканчивается, в пределах бюджета. Расход считает код, текст пишет ИИ.',
    run: async () => {
      const text = () => document.querySelector('[data-tour=inbox]')?.textContent ?? '';
      if (/напоминани|готово|списан/i.test(text())) return; // offer already accepted
      await clickText('[data-tour=inbox]', /поручени|привозить/i);
      await sleep(800);
    },
  },
  {
    target: '[data-tour=inbox]',
    title: '«Подтверждаю» — и всё',
    text: 'Напоминание обычно приходит за 3 дня. В демо — сразу. Тур нажмёт «Подтверждаю».',
    run: async () => {
      const done = /готово|списал|списано/i;
      if (done.test(document.querySelector('[data-tour=inbox]')?.textContent ?? '')) return;
      const confirmNow = [...document.querySelectorAll('[data-tour=inbox] button')].some((b) => /Подтверждаю/.test(b.textContent ?? ''));
      if (!confirmNow) await clickText('[data-tour=inbox]', /напоминани/i);
      await clickText('[data-tour=inbox]', /Подтверждаю/);
      await waitText('[data-tour=inbox]', done);
    },
  },
  {
    path: (c) => (c.shop ? `/shop/${encodeURIComponent(c.shop.id)}` : '/shop/demo'),
    target: '[data-tour=cab-kpis]',
    title: 'Кабинет магазина',
    text: 'Новый покупатель, поручение и прогноз выручки по поручениям.',
  },
  {
    target: '[data-tour=mcp-calls]',
    title: 'Вызовы MCP ЮKassa',
    text: 'Каждая оплата, списание и проверка — настоящий вызов MCP ЮKassa. Отметка «реально» — по тестовому магазину ЮKassa.',
  },
  { title: 'Готово. Теперь попробуйте сами', text: 'Подключите свой магазин или откройте бота покупателем в Telegram.', final: true },
];

// ---------- popover placement ----------
type Box = { top: number; left: number; width: number; height: number };
type Side = 'below' | 'above' | 'right' | 'left';
const GAP = 12;
const EDGE = 16;
const EDGE_Y = 8;
/** A floating card anchored above/below the spotlight (beside it if neither fits), with an arrow; the page never moves. */
function place(ring: Box | null, h: number, next: DOMRect | null) {
  const W = Math.min(380, innerWidth - EDGE * 2);
  const clampX = (x: number) => Math.max(EDGE, Math.min(x, innerWidth - W - EDGE));
  const clampY = (y: number) => Math.max(EDGE_Y, Math.min(y, innerHeight - h - EDGE_Y));
  if (!ring) return { pop: { top: clampY(innerHeight / 2 - h / 2), left: clampX(innerWidth / 2 - W / 2) }, arrow: null };
  const bottom = ring.top + ring.height;
  const right = ring.left + ring.width;
  const room: Record<Side, number> = {
    below: innerHeight - bottom - GAP - EDGE_Y - h,
    above: ring.top - GAP - EDGE_Y - h,
    right: innerWidth - right - GAP - EDGE - W,
    left: ring.left - GAP - EDGE - W,
  };
  const cx = ring.left + ring.width / 2;
  const cy = ring.top + ring.height / 2;
  const at = (side: Side) =>
    side === 'below' || side === 'above'
      ? { left: clampX(ring.left), top: clampY(side === 'below' ? bottom + GAP : ring.top - GAP - h) }
      : { left: side === 'right' ? right + GAP : ring.left - GAP - W, top: clampY(Math.min(ring.top, cy - 40)) };
  const covers = (p: { left: number; top: number }) =>
    !!next && !(p.left + W <= next.left || next.right <= p.left || p.top + h <= next.top || next.bottom <= p.top);
  // Prefer below; never over the element the tour clicks next; else any side that fits; else the roomier of above/below.
  const order: Side[] = ['below', 'above', 'right', 'left'];
  const side =
    order.find((s) => room[s] >= 0 && !covers(at(s))) ??
    order.find((s) => room[s] >= 0) ??
    (room.below >= room.above ? 'below' : 'above');
  const { top, left } = at(side);
  const style =
    side === 'below' || side === 'above'
      ? { left: Math.max(20, Math.min(cx - left, W - 20)) }
      : { top: Math.max(20, Math.min(cy - top, h - 20)) };
  return { pop: { top, left, width: W }, arrow: { side, style } };
}

// ---------- UI ----------
/** hideButton: the start card has its own «Начать тур». */
export function Tour({ hideButton = false }: { hideButton?: boolean }) {
  const [st, setSt] = useState(readState);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [slow, setSlow] = useState(false);
  const popRef = useRef<HTMLDivElement>(null);
  const [popH, setPopH] = useState(260);
  const step = STEPS[st.i];
  const entered = useRef(-1);

  useEffect(() => {
    const on = () => setSt(readState());
    addEventListener(TOUR_EVENT, on);
    return () => removeEventListener(TOUR_EVENT, on);
  }, []);

  // Enter a step: route, before-hook, then wait for its target.
  useEffect(() => {
    if (!st.active || !step || entered.current === st.i) return;
    entered.current = st.i;
    setErr(null);
    setReady(false);
    (async () => {
      try {
        await step.before?.(ctx());
        const path = step.path?.(ctx());
        if (step.path && !path) throw new Error('Не нашли демо-магазин этого тура — начните тур заново');
        if (path && location.pathname !== decodeURIComponent(path)) navigate(path);
        if (step.target) (await waitFor(step.target, step.pending ? 20000 : 10000)).scrollIntoView({ block: 'center', behavior: 'smooth' });
        setReady(true);
      } catch (e) {
        setErr((e as Error).message);
        setReady(true);
      }
    })();
  }, [st, step]);

  useLayoutEffect(() => {
    if (popRef.current && popRef.current.offsetHeight !== popH) setPopH(popRef.current.offsetHeight);
  });

  // Follow the highlighted element while the page moves.
  useLayoutEffect(() => {
    if (!st.active) return;
    let raf = 0;
    const measure = () => {
      const el = (step?.target && document.querySelector(step.target)) || (step?.pending && document.querySelector(step.pending));
      const r = el ? (el as HTMLElement).getBoundingClientRect() : null;
      setRect((old) => (old && r && old.x === r.x && old.y === r.y && old.width === r.width && old.height === r.height ? old : r));
    };
    const tick = () => {
      measure();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    // rAF stops in a background tab or hidden window; keep the spotlight right when it comes back.
    const slow = setInterval(measure, 300);
    return () => {
      cancelAnimationFrame(raf);
      clearInterval(slow);
    };
  }, [st.active, step]);

  if (!st.active) return hideButton ? null : <TourButton i={st.i} />;
  if (!step) return null;

  const go = (i: number) => {
    entered.current = -1;
    writeState({ i, active: true });
  };
  const exit = () => writeState({ i: st.i, active: false });
  const next = async () => {
    if (step.final) return exit();
    setBusy(true);
    setErr(null);
    setSlow(false);
    const slowTimer = setTimeout(() => setSlow(true), 8000);
    try {
      if (step.run) await step.run(ctx());
      go(st.i + 1);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      clearTimeout(slowTimer);
      setSlow(false);
      setBusy(false);
    }
  };

  const pad = 8;
  const ring = rect && { top: rect.top - pad, left: rect.left - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 };
  const nextEl = step.next ? document.querySelector(step.next) : null;
  const { pop, arrow } = place(ring, popH, nextEl?.getBoundingClientRect() ?? null);
  const waiting = !ready && !err;

  return (
    <>
      {ring ? <div className="tour-ring" style={ring} aria-hidden /> : <div className="tour-dim" aria-hidden />}
      <div className="tour-pop" ref={popRef} style={{ ...pop, maxHeight: innerHeight - 32 }} role="dialog" aria-label={`Тур: ${step.title}`}>
        {arrow && <i className={`tour-arrow ${arrow.side}`} style={arrow.style} aria-hidden />}
        <div className="tour-progress" aria-hidden>
          <i style={{ width: `${((st.i + 1) / STEPS.length) * 100}%` }} />
        </div>
        <button className="tour-x" onClick={exit} aria-label="Выйти из тура">
          <Icon name="x" size={18} />
        </button>
        <h2>{waiting ? (step.pending ? 'ИИ разбирает прайс…' : 'Ждём страницу…') : typo(step.title)}</h2>
        <p>{waiting ? (step.pending ? typo('Несколько секунд — как только витрина будет готова, покажем результат.') : '') : typo(step.text)}</p>
        {err && <p className="tour-err">{err}</p>}
        {(err || slow) && !step.final && (
          <button className="linkbtn" onClick={() => go(st.i + 1)}>
            Пропустить шаг
          </button>
        )}
        {step.final ? (
          <div className="tour-final">
            <button
              className="btn"
              onClick={() => {
                exit();
                navigate('/shop/new');
              }}
            >
              Я магазин
            </button>
            <button
              className="btn secondary"
              onClick={() => {
                exit();
                navigate('/demo/story?s=5');
              }}
            >
              Я покупатель в Telegram
            </button>
          </div>
        ) : (
          <>
            <p className="tour-hint">{typo('Нажмите на подсвеченное — или «Далее», и тур сделает сам.')}</p>
            <div className="tour-actions">
              <span className="tour-count">
                {st.i + 1} / {STEPS.length}
              </span>
              <button className="btn secondary sm" onClick={() => go(Math.max(0, st.i - 1))} disabled={st.i === 0 || busy}>
                Назад
              </button>
              <button className="btn sm" onClick={next} disabled={busy || waiting}>
                {busy ? 'Выполняем…' : 'Далее'}
              </button>
            </div>
          </>
        )}
      </div>
    </>
  );
}

function TourButton({ i }: { i: number }) {
  const paused = i > 0 && i < STEPS.length - 1;
  if (!paused)
    return (
      <button className="tour-fab" onClick={() => startTour()}>
        <Icon name="play" size={16} />
        Тур по демо
      </button>
    );
  return (
    <div className="tour-fab-menu">
      <Menu
        btnClass="tour-fab"
        label={<><Icon name="play" size={16} />Продолжить тур · {i + 1}/{STEPS.length}</>}
        items={[
          { label: `Продолжить · ${i + 1}/${STEPS.length}`, onSelect: () => writeState({ i, active: true }) },
          { label: 'Начать заново', onSelect: () => { startTour(); navigate('/shop/new'); } },
        ]}
      />
    </div>
  );
}
