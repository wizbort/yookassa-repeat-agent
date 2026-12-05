import { useMemo, useState } from 'react';
import { api, auth, isMock, type Buyer, type MandateView, type Product, type ShopPublic } from '../api';
import { contactText, pack, rub } from '../format';
import { openExternal, tg } from '../telegram';
import { Badge, ErrorBox, Logo, useLoad } from '../ui';
import { Inbox } from './Inbox';
import { MandateCard } from './MandateCard';

const BUYER_KEY = 'regulyar.buyer';
const EMOJI: Record<string, string> = { Наполнители: '🪣', 'Корм для кошек': '🐈', 'Корм для собак': '🐕', Ветдиеты: '💊', Лакомства: '🦴', Гигиена: '🧴', Аксессуары: '🧶', Вода: '💧', Оборудование: '🚰', Расходники: '🥤' };

function savedBuyer(): Buyer | null {
  try {
    return JSON.parse(localStorage.getItem(BUYER_KEY) ?? 'null');
  } catch {
    return null;
  }
}

export default function Storefront({ inviteCode }: { inviteCode: string }) {
  const shop = useLoad(() => api.getShopByInvite(inviteCode), [inviteCode]);
  // The profile is only for display; who the buyer is comes from Telegram initData or the signed link token.
  const [buyer, setBuyer] = useState<Buyer | null>(() => (auth.hasBuyer() ? savedBuyer() : null));
  const needsJoin = !auth.hasBuyer() || (!buyer && !auth.buyerToken());

  if (shop.error) return <div className="page"><ErrorBox error={shop.error} onRetry={shop.reload} /></div>;
  if (!shop.data) return <div className="loading">Открываем витрину…</div>;
  if (needsJoin) return <Join shop={shop.data} inviteCode={inviteCode} onJoined={setBuyer} />;
  return <Shop shop={shop.data} buyer={buyer} />;
}

function Join({ shop, inviteCode, onJoined }: { shop: ShopPublic; inviteCode: string; onJoined: (b: Buyer) => void }) {
  const tgUser = tg?.initDataUnsafe.user;
  const [name, setName] = useState(isMock ? 'Анна' : [tgUser?.first_name, tgUser?.last_name].filter(Boolean).join(' '));
  const [contact, setContact] = useState(isMock ? 'anna.demo@example.ru' : '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const c = contact.trim();
    const isEmail = c.includes('@');
    if (!isEmail && c.replace(/\D/g, '').length < 10) return setError('Укажите email или телефон — на него придёт чек');
    setBusy(true);
    try {
      const res = await api.join(inviteCode, {
        name: name.trim(),
        contact: isEmail ? { email: c } : { phone: c.replace(/[^\d+]/g, '') },
      });
      if (res.token) auth.setBuyerToken(res.token);
      localStorage.setItem(BUYER_KEY, JSON.stringify(res.buyer));
      onJoined(res.buyer);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page">
      <div className="topbar"><Logo /></div>
      <div className="hero">
        <h1>{shop.name}</h1>
        <p className="hint">Магазин пригласил вас в Регуляр: заказывайте как обычно, а повторные покупки — в одно «да».</p>
      </div>
      <form className="card" onSubmit={submit}>
        <div className="field">
          <label htmlFor="name">Как к вам обращаться</label>
          <input id="name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="given-name" required />
        </div>
        <div className="field">
          <label htmlFor="contact">Email или телефон для чека (54-ФЗ)</label>
          <input id="contact" value={contact} onChange={(e) => setContact(e.target.value)} autoComplete="email" required />
        </div>
        {error && <p style={{ color: 'var(--bad)' }}>{error}</p>}
        <button className="btn block" disabled={busy}>Открыть витрину</button>
        <p className="hint small" style={{ marginTop: 10 }}>Вы видите только магазины, которые вас пригласили. Это не маркетплейс и не реклама.</p>
      </form>
    </div>
  );
}

function Shop({ shop, buyer }: { shop: ShopPublic; buyer: Buyer | null }) {
  const products = useLoad(() => api.getProducts(shop.id), [shop.id]);
  const mandates = useLoad(() => api.getMandates(), []);
  const receiptTo = buyer ? contactText(buyer.contact) : 'ваш email или телефон';
  const paidOrder = new URLSearchParams(location.search).get('paid');
  const [tab, setTab] = useState<'catalog' | 'mandates' | 'inbox'>(paidOrder ? 'mandates' : 'catalog');
  const [cart, setCart] = useState<Record<string, number>>({});
  const [showCart, setShowCart] = useState(false);
  const [payingElsewhere, setPayingElsewhere] = useState(false);
  const mine = mandates.data ?? [];
  const waiting = mine.filter((m) => m.status === 'proposed' || m.nextOrder?.status === 'reminded').length;

  const updateMandate = (m: MandateView) => mandates.set((list) => list?.map((x) => (x.id === m.id ? m : x)) ?? null);

  return (
    <div className="page">
      <div className="topbar">
        <Logo />
        <span className="hint small">{buyer?.name}</span>
      </div>
      <h1>{shop.name}</h1>
      {payingElsewhere && (
        <div className="card accent" role="status">
          <b>Оплата открыта в новой вкладке.</b> После оплаты вернитесь сюда: чек придёт на {receiptTo}, а со второй покупки агент предложит поручение.
          <div className="row" style={{ marginTop: 8 }}>
            <button
              className="btn small"
              onClick={() => {
                setPayingElsewhere(false);
                mandates.reload();
                setTab('mandates');
              }}
            >
              Я оплатил — обновить
            </button>
          </div>
        </div>
      )}
      {paidOrder && (
        <div className="card accent" role="status">
          <b>Оплата прошла.</b> Чек придёт на {receiptTo}. Карта сохранена для повторных заказов — списываем только после
          вашего «Подтверждаю».
        </div>
      )}
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'catalog'} className={tab === 'catalog' ? 'on' : ''} onClick={() => setTab('catalog')}>
          Витрина
        </button>
        <button role="tab" aria-selected={tab === 'mandates'} className={tab === 'mandates' ? 'on' : ''} onClick={() => setTab('mandates')}>
          Поручения{waiting > 0 && ` · ${waiting}`}
        </button>
        <button role="tab" aria-selected={tab === 'inbox'} className={tab === 'inbox' ? 'on' : ''} onClick={() => setTab('inbox')}>
          Сообщения
        </button>
      </div>

      {tab === 'inbox' && <Inbox onAction={mandates.reload} />}

      {tab === 'catalog' &&
        (products.error ? (
          <ErrorBox error={products.error} onRetry={products.reload} />
        ) : !products.data ? (
          <div className="loading">Загружаем товары…</div>
        ) : (
          <Catalog products={products.data} cart={cart} setCart={setCart} />
        ))}

      {tab === 'mandates' && (
        <section>
          <h2>Мои поручения</h2>
          <p className="hint small">Все ваши поручения во всех магазинах — в одном месте. Без вашего ответа ничего не списываем.</p>
          {mandates.error && <ErrorBox error={mandates.error} onRetry={mandates.reload} />}
          {!mandates.data && !mandates.error && <div className="loading">Загружаем…</div>}
          {mandates.data?.length === 0 && (
            <div className="card hint">Пока поручений нет. После второй покупки одного и того же товара агент сам предложит привозить его вовремя.</div>
          )}
          {mine.map((m) => (
            <MandateCard key={m.id} mandate={m} onChange={updateMandate} />
          ))}
        </section>
      )}

      {showCart && products.data && (
        <Cart
          shop={shop}
          receiptTo={receiptTo}
          products={products.data}
          cart={cart}
          setCart={setCart}
          onClose={() => setShowCart(false)}
          onPayingElsewhere={() => {
            setCart({});
            setShowCart(false);
            setPayingElsewhere(true);
          }}
        />
      )}
      <CartBar products={products.data ?? []} cart={cart} onOpen={() => setShowCart(true)} hidden={showCart || tab !== 'catalog'} />
    </div>
  );
}

type CartState = Record<string, number>;
const cartTotal = (products: Product[], cart: CartState) =>
  products.reduce((s, p) => s + (cart[p.id] ?? 0) * p.price, 0);

function Catalog({ products, cart, setCart }: { products: Product[]; cart: CartState; setCart: (c: CartState) => void }) {
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<string | null>(null);
  const cats = useMemo(() => [...new Set(products.map((p) => p.category))], [products]);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = products.filter((p) => (!cat || p.category === cat) && words.every((w) => p.title.toLowerCase().includes(w)));

  return (
    <section>
      <input type="search" placeholder="Поиск: наполнитель, корм 4 кг…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Поиск по каталогу" />
      <div className="chips" style={{ margin: '10px 0' }}>
        <button className={`chip ${cat === null ? 'on' : ''}`} onClick={() => setCat(null)}>Все</button>
        {cats.map((c) => (
          <button key={c} className={`chip ${cat === c ? 'on' : ''}`} onClick={() => setCat(c)}>{c}</button>
        ))}
      </div>
      {shown.length === 0 && <p className="hint">Ничего не нашли. Попробуйте другое слово.</p>}
      <div className="products">
        {shown.map((p) => (
          <div key={p.id} className="product">
            <div className="thumb" aria-hidden>{EMOJI[p.category] ?? '📦'}</div>
            <div className="title">{p.title}</div>
            <div className="row small">
              {p.packSize && <Badge kind="muted">{pack(p.packSize)}</Badge>}
              {!p.inStock && <Badge kind="warn">Нет в наличии</Badge>}
            </div>
            <span className="price num">{rub(p.price)}</span>
            {cart[p.id] ? (
              <Qty value={cart[p.id]} label={p.title} onChange={(v) => setCart({ ...cart, [p.id]: v })} />
            ) : (
              <button className="btn small block" disabled={!p.inStock} onClick={() => setCart({ ...cart, [p.id]: 1 })}>
                В корзину
              </button>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

function Qty({ value, label, onChange }: { value: number; label: string; onChange: (v: number) => void }) {
  return (
    <span className="qty">
      <button aria-label={`Меньше: ${label}`} onClick={() => onChange(value - 1)}>−</button>
      <span className="num">{value}</span>
      <button aria-label={`Больше: ${label}`} onClick={() => onChange(value + 1)}>+</button>
    </span>
  );
}

function CartBar({ products, cart, onOpen, hidden }: { products: Product[]; cart: CartState; onOpen: () => void; hidden: boolean }) {
  const count = Object.values(cart).reduce((a, b) => a + b, 0);
  if (!count || hidden) return null;
  return (
    <div className="cartbar">
      <div className="inner">
        <span>{count} шт · <b className="num">{rub(cartTotal(products, cart))}</b></span>
        <button className="btn" onClick={onOpen}>Корзина</button>
      </div>
    </div>
  );
}

function Cart(props: {
  shop: ShopPublic;
  receiptTo: string;
  products: Product[];
  cart: CartState;
  setCart: (c: CartState) => void;
  onClose: () => void;
  onPayingElsewhere: () => void;
}) {
  const { shop, receiptTo, products, cart, setCart, onClose, onPayingElsewhere } = props;
  const lines = products.filter((p) => cart[p.id] > 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (id: string, v: number) => {
    const next = { ...cart, [id]: v };
    if (v <= 0) delete next[id];
    setCart(next);
  };

  async function pay() {
    setBusy(true);
    setError(null);
    try {
      const res = await api.checkout({
        shopId: shop.id,
        items: lines.map((p) => ({ productId: p.id, qty: cart[p.id] })),
        returnUrl: `${location.origin}/s/${encodeURIComponent(shop.inviteCode)}`,
      });
      if (openExternal(res.confirmationUrl)) onPayingElsewhere();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <section className="card accent" style={{ marginTop: 16 }} aria-label="Корзина">
      <div className="spread">
        <h2>Корзина</h2>
        <button className="btn ghost small" onClick={onClose}>Свернуть</button>
      </div>
      {lines.length === 0 && <p className="hint">Корзина пуста.</p>}
      {lines.map((p) => (
        <div key={p.id} className="spread small" style={{ padding: '8px 0', borderBottom: '1px solid var(--line)' }}>
          <span>{p.title}</span>
          <span className="row" style={{ flexWrap: 'nowrap' }}>
            <Qty value={cart[p.id]} label={p.title} onChange={(v) => set(p.id, v)} />
            <b className="num" style={{ minWidth: 80, textAlign: 'right' }}>{rub(p.price * cart[p.id])}</b>
          </span>
        </div>
      ))}
      <div className="spread" style={{ margin: '12px 0' }}>
        <b>Итого</b>
        <b className="num">{rub(cartTotal(products, cart))}</b>
      </div>
      {error && <p style={{ color: 'var(--bad)' }}>{error}</p>}
      <button className="btn block" disabled={busy || lines.length === 0} onClick={pay}>
        {busy ? 'Переходим к оплате…' : 'Оплатить через ЮKassa'}
      </button>
      <p className="hint small" style={{ marginTop: 8 }}>
        Оплата на странице ЮKassa, чек придёт на {receiptTo}. Способ оплаты сохранится для повторных заказов, но
        каждое списание вы подтверждаете сами.
      </p>
    </section>
  );
}
