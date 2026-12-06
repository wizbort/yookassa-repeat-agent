import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api, type McpCall } from '../api';
import { rub, typo } from '../format';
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
  /** After `before`: true = this step has nothing to show (e.g. the refund failed) — go on silently. */
  skip?: () => boolean;
  /** A real MCP result this step shows that is not in the shop's call log (the key check). */
  mcpNote?: () => string | null;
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
    mcpNote: () => {
      const c = JSON.parse(sessionStorage.getItem('regulyar.tour.check') ?? 'null') as { payments: number; more?: boolean } | null;
      return c ? `get_payments · ok · найдено ${c.payments}${c.more ? '+' : ''}` : null;
    },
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
  {
    title: 'Возврат одной кнопкой',
    text: 'Магазин вернул 100 ₽ по оплаченному заказу: create_refund через MCP ЮKassa, чек возврата ушёл покупателю.',
    before: async () => {
      refundSkipped = false;
      const id = sessionStorage.getItem('regulyar.tour.order');
      if (!id) return void (refundSkipped = true);
      if (sessionStorage.getItem('regulyar.tour.refunded') === id) return;
      try {
        await api.refundOrder(id, 10000);
        sessionStorage.setItem('regulyar.tour.refunded', id);
      } catch {
        refundSkipped = true;
      }
    },
    skip: () => refundSkipped,
  },
  {
    title: 'Сверх бюджета — ссылка на оплату',
    text: 'Сумма больше бюджета — не списываем, покупатель получает ссылку на оплату.',
    before: async () => {
      invoiceSkipped = false;
      try {
        const next = (await api.getMandates()).find((m) => m.nextOrder)?.nextOrder;
        if (!next) throw new Error('no next order');
        if (sessionStorage.getItem('regulyar.tour.invoiced') === next.id) return;
        await api.tourInvoice(next.id);
        sessionStorage.setItem('regulyar.tour.invoiced', next.id);
      } catch {
        invoiceSkipped = true;
      }
    },
    skip: () => invoiceSkipped,
  },
  { title: 'Все 9 инструментов MCP ЮKassa', text: 'Подсвечены те, что вызвал этот прогон. Подключите свой магазин или откройте бота покупателем в Telegram.', final: true },
];

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
/** Resolves once the element stops moving (the smooth scroll ended): 2 still frames after it moved, 4 if it never did; cap 600 ms. */
function settled(el: Element) {
  return new Promise<void>((done) => {
    const cap = setTimeout(done, 600);
    let last = NaN;
    let still = 0;
    let moved = false;
    const f = () => {
      const y = el.getBoundingClientRect().top;
      if (y === last) still++;
      else {
        if (!Number.isNaN(last)) moved = true;
        still = 0;
      }
      last = y;
      if (still >= (moved ? 2 : 4)) {
        clearTimeout(cap);
        done();
      } else requestAnimationFrame(f);
    };
    requestAnimationFrame(f);
  });
}

let refundSkipped = false;
let invoiceSkipped = false;

// ---------- MCP calls made by the step: what the card shows as chips ----------
const callKey = (c: McpCall) => `${c.at}|${c.tool}|${c.status}|${c.args}|${c.amount}`;
/** Key of the newest MCP call of the shop right now; null = cannot read (no admin key): no chips. */
async function mcpTop(shopId: string): Promise<string[] | null> {
  try {
    return (await api.getShopMcp(shopId)).calls.map(callKey);
  } catch {
    return null;
  }
}
/** Calls newer than `prev` (both newest first): the smallest k where calls[k..] lines up with prev. Survives identical keys. */
export function newCalls(calls: McpCall[], prev: string[]) {
  if (!prev.length) return calls;
  const keys = calls.map(callKey);
  for (let k = 0; k < keys.length; k++) {
    const n = Math.min(keys.length - k, prev.length);
    let ok = true;
    for (let j = 0; j < n && ok; j++) ok = keys[k + j] === prev[j];
    if (ok) return calls.slice(0, k);
  }
  return calls;
}

const TOOLS: { tool: string; where: string }[] = [
  { tool: 'get_payments', where: 'проверка ключа' },
  { tool: 'create_payment', where: 'оплата и списания' },
  { tool: 'get_payment', where: 'статус оплаты' },
  { tool: 'get_receipts', where: 'чеки 54-ФЗ' },
  { tool: 'create_refund', where: 'возврат' },
  { tool: 'get_refunds', where: 'возвраты заказа' },
  { tool: 'get_refund', where: 'статус возврата' },
  { tool: 'create_invoice', where: 'сверх бюджета: ссылка на оплату' },
  { tool: 'get_invoice', where: 'сверх бюджета: ссылка на оплату' },
];

/** Finale: the 9 tools; those called by this run are violet with ✓ and a count. */
function McpGrid({ shopId }: { shopId: string | undefined }) {
  const [calls, setCalls] = useState<McpCall[] | null>(null);
  useEffect(() => {
    if (!shopId) return;
    api.getShopMcp(shopId).then((r) => setCalls(r.calls), () => setCalls([]));
  }, [shopId]);
  // The key check (get_payments) runs before the shop exists, so it is not in the shop's log.
  const checked = sessionStorage.getItem('regulyar.tour.check') ? 1 : 0;
  const count = (t: string) => (calls?.filter((c) => c.tool === t).length ?? 0) || (t === 'get_payments' ? checked : 0);
  return (
    <ul className="tour-tools" aria-label="Инструменты MCP ЮKassa">
      {TOOLS.map(({ tool, where }) => {
        const n = count(tool);
        return (
          <li key={tool} className={n ? 'on' : ''}>
            <code>{tool}</code>
            <small>{n ? `✓ ×${n}` : where}</small>
          </li>
        );
      })}
    </ul>
  );
}

// ---------- popover placement ----------
type Box = { top: number; left: number; width: number; height: number };
type Side = 'below' | 'above' | 'right' | 'left';
const GAP = 12;
const EDGE = 16;
const EDGE_Y = 8;
/** A floating card anchored above/below the spotlight (beside it if neither fits), with an arrow; the page never moves. */
function place(ring: Box | null, h: number, next: DOMRect | null, keep?: Side | null) {
  const W = Math.min(380, innerWidth - EDGE * 2);
  const clampX = (x: number) => Math.max(EDGE, Math.min(x, innerWidth - W - EDGE));
  const clampY = (y: number) => Math.max(EDGE_Y, Math.min(y, innerHeight - h - EDGE_Y));
  if (!ring) return { pop: { top: clampY(innerHeight / 2 - h / 2), left: clampX(innerWidth / 2 - W / 2), width: W }, arrow: null };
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
  // Keep the side the card already has while it still fits: no flip when the card grows (busy text, errors).
  const order: Side[] = keep ? [keep, ...(['below', 'above', 'right', 'left'] as Side[]).filter((x) => x !== keep)] : ['below', 'above', 'right', 'left'];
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
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [slow, setSlow] = useState(false);
  /** Card visible (fades out while the page scrolls to the next target). */
  const [shown, setShown] = useState(false);
  /** The step the card is showing: switches to the new step only once the old card has faded out. */
  const [vi, setVi] = useState(st.i);
  /** MCP calls the last «Далее» caused, shown on the card of the step it led to. */
  const [mcpBase, setMcpBase] = useState<{ forStep: number; shopId: string; top: string[] } | null>(null);
  const [chips, setChips] = useState<McpCall[]>([]);
  const popRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const ringRef = useRef<HTMLDivElement>(null);
  const dimRef = useRef<HTMLDivElement>(null);
  const arrowRef = useRef<HTMLElement>(null);
  /** The element ring and card are glued to; switched only once the card is faded out. */
  const anchor = useRef<Element | null>(null);
  /** The «next» selector that belongs to the anchor's step (switched together with the anchor). */
  const anchorNext = useRef<string | undefined>(undefined);
  const side = useRef<Side | null>(null);
  const step = STEPS[st.i];
  const entered = useRef(-1);

  useEffect(() => {
    const on = () => setSt(readState());
    addEventListener(TOUR_EVENT, on);
    return () => removeEventListener(TOUR_EVENT, on);
  }, []);

  // Enter a step: fade the card out → route/before → scroll the target in and wait for the scroll to end → fade in.
  useEffect(() => {
    if (!st.active || !step || entered.current === st.i) return;
    const me = (entered.current = st.i);
    const live = () => entered.current === me;
    setErr(null);
    setReady(false);
    setShown(false);
    (async () => {
      const fadeOut = () => sleep(reduced() ? 0 : 120);
      const faded = fadeOut();
      try {
        await step.before?.(ctx());
        if (step.skip?.()) {
          if (live()) {
            entered.current = -1;
            writeState({ i: me + 1, active: true });
          }
          return;
        }
        const path = step.path?.(ctx());
        if (step.path && !path) throw new Error('Не нашли демо-магазин этого тура — начните тур заново');
        if (path && location.pathname !== decodeURIComponent(path)) navigate(path);
        if (step.target) {
          let el = document.querySelector(step.target);
          if (!el) {
            // Long wait (AI, a new page): show the card meanwhile — at the progress block, or centred.
            await faded;
            if (!live()) return;
            anchor.current = step.pending ? document.querySelector(step.pending) : null;
            side.current = null;
            anchorNext.current = step.next;
            setVi(me);
            setShown(true);
            el = await waitFor(step.target, step.pending ? 20000 : 10000);
            if (!live()) return;
            setShown(false);
            await fadeOut();
          }
          await faded;
          if (!live()) return;
          anchor.current = el;
          side.current = null;
          anchorNext.current = step.next;
          setVi(me);
          el.scrollIntoView({ block: 'center', behavior: reduced() ? 'auto' : 'smooth' });
          await settled(el);
        } else {
          await faded;
          anchor.current = null;
          anchorNext.current = undefined;
          setVi(me);
        }
      } catch (e) {
        if (live()) setErr((e as Error).message);
        setVi(me);
      }
      if (!live()) return;
      setReady(true);
      setShown(true);
    })();
  }, [st, step]);

  useEffect(() => {
    setChips([]);
    if (!mcpBase || vi !== mcpBase.forStep) return;
    let stop = false;
    const poll = async () => {
      try {
        const { calls } = await api.getShopMcp(mcpBase.shopId);
        if (!stop) setChips(newCalls(calls, mcpBase.top).reverse());
      } catch {
        /* no chips */
      }
    };
    poll();
    const id = setInterval(poll, 1500); // receipts and refund statuses arrive a moment later
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [mcpBase, vi]);

  // Ring and card glued to the anchor in the same frame: transforms only, no transitions on position.
  useLayoutEffect(() => {
    if (!st.active) return;
    let raf = 0;
    const frame = () => {
      const pop = popRef.current;
      const card = cardRef.current;
      const ringEl = ringRef.current;
      const dim = dimRef.current;
      const arrowEl = arrowRef.current;
      if (!pop || !card || !ringEl || !dim) return;
      const el = anchor.current;
      if (el && !el.isConnected) return; // the page is replacing it: hold ring and card still until the next anchor
      const r = el ? el.getBoundingClientRect() : null;
      const pad = 8;
      const ring = r && r.width + r.height > 0 ? { top: r.top - pad, left: r.left - pad, width: r.width + pad * 2, height: r.height + pad * 2 } : null;
      ringEl.style.display = ring ? '' : 'none';
      dim.style.display = ring ? 'none' : '';
      if (ring) {
        ringEl.style.transform = `translate3d(${ring.left}px, ${ring.top}px, 0)`;
        ringEl.style.width = `${ring.width}px`;
        ringEl.style.height = `${ring.height}px`;
      }
      const next = anchorNext.current ? document.querySelector(anchorNext.current)?.getBoundingClientRect() ?? null : null;
      const { pop: at, arrow } = place(ring, card.offsetHeight, next, card.classList.contains('in') ? side.current : null);
      side.current = arrow?.side ?? null;
      pop.style.transform = `translate3d(${at.left}px, ${at.top}px, 0)`;
      pop.style.width = `${at.width}px`;
      if (arrowEl) {
        arrowEl.className = arrow ? `tour-arrow ${arrow.side}` : 'tour-arrow off';
        arrowEl.style.left = arrow && 'left' in arrow.style ? `${arrow.style.left}px` : '';
        arrowEl.style.top = arrow && 'top' in arrow.style ? `${arrow.style.top}px` : '';
      }
    };
    const tick = () => {
      frame();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    // rAF stops in a background tab or hidden window; keep the spotlight right when it comes back.
    const bg = setInterval(frame, 300);
    return () => {
      cancelAnimationFrame(raf);
      clearInterval(bg);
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
      const before = ctx().shop?.id;
      const top = before ? await mcpTop(before) : [];
      if (step.run) await step.run(ctx());
      // A shop created by this run (step 2): every call it has is from this run.
      const shopId = ctx().shop?.id;
      setMcpBase(shopId && top !== null ? { forStep: st.i + 1, shopId, top: before === shopId ? top : [] } : null);
      go(st.i + 1);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      clearTimeout(slowTimer);
      setSlow(false);
      setBusy(false);
    }
  };

  const vs = STEPS[vi] ?? step;
  const waiting = !ready && !err && vi === st.i;

  return (
    <>
      <div className="tour-dim" ref={dimRef} aria-hidden />
      <div className="tour-ring" ref={ringRef} style={{ display: 'none' }} aria-hidden />
      <div className="tour-pop" ref={popRef} role="dialog" aria-label={`Тур: ${vs.title}`}>
        <div className={`tour-card${shown ? ' in' : ''}`} ref={cardRef} style={{ maxHeight: innerHeight - 32 }}>
        <i className="tour-arrow off" ref={arrowRef} aria-hidden />
        <div className="tour-progress" aria-hidden>
          <i style={{ width: `${((vi + 1) / STEPS.length) * 100}%` }} />
        </div>
        <button className="tour-x" onClick={exit} aria-label="Выйти из тура">
          <Icon name="x" size={18} />
        </button>
        <h2>{waiting ? (vs.pending ? 'ИИ разбирает прайс…' : 'Ждём страницу…') : typo(vs.title)}</h2>
        <p>{waiting ? (vs.pending ? typo('Несколько секунд — как только витрина будет готова, покажем результат.') : '') : typo(vs.text)}</p>
        {vs.mcpNote?.() && !(chips.length > 0 && mcpBase?.forStep === vi) && (
          <ul className="tour-mcp">
            <li>MCP ЮKassa · {vs.mcpNote()}</li>
          </ul>
        )}
        {chips.length > 0 && mcpBase?.forStep === vi && !vs.final && (
          <ul className="tour-mcp" aria-label="Вызовы MCP ЮKassa на этом шаге">
            {chips.map((c, n) => (
              <li key={n}>
                MCP ЮKassa · <code>{c.tool}</code> · {c.status}
                {c.amount !== null ? ` · ${rub(c.amount)}` : ''}
              </li>
            ))}
          </ul>
        )}
        {vs.final && <McpGrid shopId={ctx().shop?.id} />}
        {err && <p className="tour-err">{err}</p>}
        {(err || slow) && !vs.final && (
          <button className="linkbtn" onClick={() => go(st.i + 1)}>
            Пропустить шаг
          </button>
        )}
        {vs.final ? (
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
                {vi + 1} / {STEPS.length}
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
