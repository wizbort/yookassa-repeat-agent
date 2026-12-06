import { useEffect, useMemo, useState } from "react";
import QRCode from "qrcode";
import {
  api,
  auth,
  isMock,
  type Buyer,
  type MandateView,
  type Product,
  type ShopPublic,
} from "../api";
import { contactText, pack, rub, typo } from "../format";
import { openExternal, tg } from "../telegram";
import {
  ErrorBox,
  Icon,
  Link,
  Logo,
  Skeleton,
  toast,
  useLoad,
  type IconName,
} from "../ui";
import { ProductImage } from "../productArt";
import { Inbox } from "./Inbox";
import { MandateCard, Stepper } from "./MandateCard";
import "./storefront.css";
import { tourActive } from "../tour/Tour";

const BUYER_KEY = "regulyar.buyer";

function savedBuyer(): Buyer | null {
  try {
    return JSON.parse(localStorage.getItem(BUYER_KEY) ?? "null");
  } catch {
    return null;
  }
}

export default function Storefront({ inviteCode }: { inviteCode: string }) {
  const shop = useLoad(() => api.getShopByInvite(inviteCode), [inviteCode]);
  // The profile is only for display; who the buyer is comes from Telegram initData or the signed link token.
  const [buyer, setBuyer] = useState<Buyer | null>(() =>
    auth.hasBuyer() ? savedBuyer() : null,
  );
  // Mini App: the bot already asked name and contact — join with initData only and go straight to the storefront.
  const [tgJoined, setTgJoined] = useState<boolean | null>(() => (tg?.initData && !buyer ? null : false));
  useEffect(() => {
    if (tgJoined !== null) return;
    (async () => {
      const me = await api.getMe();
      if (!contactText(me.contact)) return setTgJoined(false);
      const res = await api.join(inviteCode, {});
      localStorage.setItem(BUYER_KEY, JSON.stringify(res.buyer));
      setBuyer(res.buyer);
      setTgJoined(true);
    })().catch(() => setTgJoined(false));
  }, [tgJoined, inviteCode]);
  const needsJoin = !auth.hasBuyer() || (!buyer && !auth.buyerToken() && !tgJoined);

  const body = shop.error ? (
    <div className="app-pad">
      <ErrorBox error={shop.error} onRetry={shop.reload} />
    </div>
  ) : !shop.data || tgJoined === null ? (
    <ListSkeleton head />
  ) : needsJoin ? (
    <Join shop={shop.data} inviteCode={inviteCode} onJoined={setBuyer} />
  ) : (
    <Shop shop={shop.data} buyer={buyer} />
  );

  // Phones get the app full screen; desktops see it in a device frame with a short explanation.
  return (
    <div className="store-shell">
      <StoreAside name={shop.data?.name} inviteUrl={shop.data?.inviteUrl} />
      <div className="device">
        <div className="device-screen">
          <div className="app">{body}</div>
        </div>
      </div>
    </div>
  );
}

function StoreAside({
  name,
  inviteUrl,
}: {
  name?: string;
  inviteUrl?: string;
}) {
  const [svg, setSvg] = useState("");
  useEffect(() => {
    if (inviteUrl)
      QRCode.toString(inviteUrl, {
        type: "svg",
        margin: 0,
        color: { dark: "#14141F", light: "#FFFFFF" },
      }).then(setSvg, () => setSvg(""));
  }, [inviteUrl]);
  return (
    <aside className="store-aside">
      <Logo />
      <div>
        <p className="muted">Витрина покупателя</p>
        <h1>{name ?? "Магазин"}</h1>
        <p className="store-lead">
          {typo(
            "Так покупатель видит магазин в Регуляре — в Telegram-боте или по обычной ссылке, если Telegram не открывается.",
          )}
        </p>
      </div>
      <ul className="store-points">
        <li>
          <Icon name="grid" />
          <span>
            {typo("Каталог с фасовкой и оплата через ЮKassa с чеком")}
          </span>
        </li>
        <li>
          <Icon name="repeat" />
          <span>
            {typo(
              "Со второй покупки агент сам предлагает поручение с бюджетом",
            )}
          </span>
        </li>
        <li>
          <Icon name="chat" />
          <span>
            {typo(
              "За 3 дня — «Как запасы?»: без «Подтверждаю» ничего не списывается",
            )}
          </span>
        </li>
      </ul>
      {svg && (
        <div className="store-qr">
          <div
            className="qr"
            role="img"
            aria-label="QR-код: открыть витрину в Telegram"
            dangerouslySetInnerHTML={{ __html: svg }}
          />
          <span>
            <b>Открыть в Telegram</b>
            <span className="muted small">Наведите камеру телефона</span>
          </span>
        </div>
      )}
      <Link to="/demo" className="small">
        Сценарий для жюри →
      </Link>
    </aside>
  );
}

function ListSkeleton({ head }: { head?: boolean }) {
  return (
    <div className="app-pad skel-stack" aria-busy="true" aria-label="Загружаем">
      {head && <Skeleton h={28} w="60%" />}
      <Skeleton h={48} r={10} />
      {[0, 1, 2, 3, 4].map((i) => (
        <div key={i} className="skel-row">
          <Skeleton h={60} w={60} r={12} />
          <div className="skel-stack" style={{ flex: 1, gap: 8 }}>
            <Skeleton h={14} w="80%" />
            <Skeleton h={12} w="40%" />
          </div>
        </div>
      ))}
    </div>
  );
}

function Join({
  shop,
  inviteCode,
  onJoined,
}: {
  shop: ShopPublic;
  inviteCode: string;
  onJoined: (b: Buyer) => void;
}) {
  const tgUser = tg?.initDataUnsafe.user;
  const [name, setName] = useState(
    isMock
      ? "Анна"
      : [tgUser?.first_name, tgUser?.last_name].filter(Boolean).join(" "),
  );
  const [contact, setContact] = useState(isMock ? "anna.demo@example.ru" : "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const c = contact.trim();
    const isEmail = c.includes("@");
    if (!isEmail && c.replace(/\D/g, "").length < 10)
      return setError("Укажите email или телефон — на него придёт чек");
    setBusy(true);
    try {
      const res = await api.join(inviteCode, {
        name: name.trim(),
        contact: isEmail ? { email: c } : { phone: c.replace(/[^\d+]/g, "") },
      });
      if (res.token) auth.setBuyerToken(res.token);
      if (res.demoNote) sessionStorage.setItem('regulyar.demoNote', res.demoNote);
      localStorage.setItem(BUYER_KEY, JSON.stringify(res.buyer));
      onJoined(res.buyer);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="app-pad join">
      <Logo />
      <div className="join-hero">
        <p className="muted small">Вас пригласил магазин</p>
        <h1>{shop.name}</h1>
        <p className="muted">
          Заказывайте как обычно. Когда товар будет заканчиваться, Регуляр
          спросит, привезти ли ещё, — одним сообщением.
        </p>
      </div>
      <form onSubmit={submit} noValidate>
        <label className="field">
          <span>Как к вам обращаться</span>
          <input
            data-tour="join-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="given-name"
            required
          />
        </label>
        <label className="field">
          <span>Email или телефон для чека</span>
          <input
            data-tour="join-contact"
            value={contact}
            onChange={(e) => setContact(e.target.value)}
            autoComplete="email"
            inputMode="email"
            required
            aria-invalid={!!error}
          />
          {error ? (
            <p className="error-text">{error}</p>
          ) : (
            <small>Чек по 54-ФЗ придёт сюда. Рекламу не присылаем.</small>
          )}
        </label>
        <button className="btn block" data-tour="join-submit" disabled={busy}>
          {busy ? "Открываем…" : "Открыть витрину"}
        </button>
      </form>
      <p className="muted small join-foot">
        Вы видите только магазины, которые вас пригласили. Это не маркетплейс.
      </p>
    </div>
  );
}

type Tab = "catalog" | "mandates" | "inbox";
type CartState = Record<string, number>;
const cartTotal = (products: Product[], cart: CartState) =>
  products.reduce((s, p) => s + (cart[p.id] ?? 0) * p.price, 0);

function Shop({ shop, buyer }: { shop: ShopPublic; buyer: Buyer | null }) {
  const products = useLoad(() => api.getProducts(shop.id), [shop.id]);
  const mandates = useLoad(() => api.getMandates(), []);
  const receiptTo = buyer
    ? contactText(buyer.contact)
    : "ваш email или телефон";
  const [paidOrder, setPaidOrder] = useState(() => new URLSearchParams(location.search).get("paid"));
  const [tab, setTab] = useState<Tab>(paidOrder ? "mandates" : "catalog");
  const [cart, setCart] = useState<CartState>({});
  const [showCart, setShowCart] = useState(false);
  const [payingElsewhere, setPayingElsewhere] = useState(false);
  const mine = mandates.data ?? [];
  const waiting = mine.filter(
    (m) => m.status === "proposed" || m.nextOrder?.status === "reminded",
  ).length;
  const count = Object.values(cart).reduce((a, b) => a + b, 0);

  const updateMandate = (m: MandateView) =>
    mandates.set((list) => list?.map((x) => (x.id === m.id ? m : x)) ?? null);
  const TABS: [Tab, string, IconName, number?][] = [
    ["catalog", "Витрина", "grid"],
    ["mandates", "Поручения", "repeat", waiting],
    ["inbox", "Сообщения", "chat"],
  ];

  return (
    <>
      <header className="app-head">
        <div>
          <h1>{shop.name}</h1>
          <span className="muted small">
            в Регуляре{buyer?.name ? ` · ${buyer.name}` : ""}
          </span>
        </div>
        <Logo />
      </header>

      <main className="app-main">
        {payingElsewhere && (
          <div className="banner" role="status">
            <b>Оплата открыта в новой вкладке.</b> Чек придёт на {receiptTo}.
            После оплаты вернитесь сюда.
            <button
              className="btn sm"
              onClick={() => {
                setPayingElsewhere(false);
                mandates.reload();
                setTab("mandates");
              }}
            >
              Я оплатил — обновить
            </button>
          </div>
        )}
        {sessionStorage.getItem('regulyar.demoNote') && (
          <div className="banner" role="note">
            <b>Демо:</b> {typo(sessionStorage.getItem('regulyar.demoNote')!)}
          </div>
        )}
        {paidOrder && (
          <div className="banner ok" role="status" data-tour="paid-banner">
            <b>Оплата прошла.</b> Чек придёт на {receiptTo}. Способ оплаты
            сохранён: списываем только после вашего «Подтверждаю».
          </div>
        )}

        {tab === "catalog" &&
          (products.error ? (
            <ErrorBox error={products.error} onRetry={products.reload} />
          ) : !products.data ? (
            <ListSkeleton />
          ) : (
            <Catalog products={products.data} cart={cart} setCart={setCart} hint={sessionStorage.getItem("regulyar.demoNote")} />
          ))}

        {tab === "mandates" && (
          <section aria-label="Мои поручения">
            <h2 className="section-title">Мои поручения</h2>
            <p className="muted small section-sub">
              Все магазины в одном месте. Без вашего ответа ничего не списываем.
            </p>
            {mandates.error && (
              <ErrorBox error={mandates.error} onRetry={mandates.reload} />
            )}
            {!mandates.data && !mandates.error && (
              <div className="skel-stack" aria-busy="true">
                <Skeleton h={220} r={12} />
                <Skeleton h={180} r={12} />
              </div>
            )}
            {mandates.data?.length === 0 && (
              <div className="empty">
                <Icon name="repeat" size={22} />
                <p>
                  Поручений пока нет. После второй покупки одного товара агент
                  сам предложит привозить его вовремя.
                </p>
                <button
                  className="btn sm secondary"
                  onClick={() => setTab("catalog")}
                >
                  К витрине
                </button>
              </div>
            )}
            <div className="stack">
              {mine.map((m) => (
                <MandateCard key={m.id} mandate={m} onChange={updateMandate} />
              ))}
            </div>
          </section>
        )}

        {tab === "inbox" && <Inbox onAction={mandates.reload} />}
      </main>

      {count > 0 && tab === "catalog" && !showCart && (
        <div className="cartbar">
          <div className="cartbar-inner">
            <span>
              {count} шт ·{" "}
              <b className="num">{rub(cartTotal(products.data ?? [], cart))}</b>
            </span>
            <button className="btn sm" data-tour="cart-open" onClick={() => setShowCart(true)}>
              Оформить
            </button>
          </div>
        </div>
      )}

      <nav className="tabbar" aria-label="Разделы">
        {TABS.map(([id, label, icon, badge]) => (
          <button
            key={id}
            className={tab === id ? "on" : ""}
            data-tour={`tab-${id}`}
            aria-current={tab === id ? "page" : undefined}
            onClick={() => setTab(id)}
          >
            <span className="tabbar-ico">
              <Icon name={icon} size={22} />
              {!!badge && <i>{badge}</i>}
            </span>
            {label}
          </button>
        ))}
      </nav>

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
          onPaid={(orderId) => {
            setCart({});
            setShowCart(false);
            setPaidOrder(orderId);
            mandates.reload();
          }}
        />
      )}
    </>
  );
}

function Catalog({
  products,
  cart,
  setCart,
  hint,
}: {
  products: Product[];
  cart: CartState;
  setCart: (c: CartState) => void;
  /** DEMO_MODE note naming the product bought before: the tour buys it again. */
  hint?: string | null;
}) {
  // demoNote quotes the exact product title: «…купили «<title>» — купите его ещё раз».
  const quoted = (hint ?? "").match(/«([^«»]+)»/)?.[1];
  const note = (hint ?? "").toLowerCase();
  const hit =
    (quoted && products.find((p) => p.title === quoted)) ||
    products.find((p) => p.inStock && note && note.includes(p.title.toLowerCase())) ||
    products.find((p) => p.inStock);
  const [q, setQ] = useState("");
  const [cat, setCat] = useState<string | null>(null);
  const cats = useMemo(
    () => [...new Set(products.map((p) => p.category))],
    [products],
  );
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = products.filter(
    (p) =>
      (!cat || p.category === cat) &&
      words.every((w) => p.title.toLowerCase().includes(w)),
  );
  const set = (id: string, v: number) => {
    const next = { ...cart, [id]: v };
    if (v <= 0) delete next[id];
    setCart(next);
  };

  return (
    <section aria-label="Витрина">
      <label className="search">
        <Icon name="search" />
        <input
          type="search"
          placeholder="Наполнитель, корм 4 кг…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Поиск по каталогу"
        />
      </label>
      <div className="chips" role="group" aria-label="Категории">
        <button
          className={cat === null ? "on" : ""}
          aria-pressed={cat === null}
          onClick={() => setCat(null)}
        >
          Все
        </button>
        {cats.map((c) => (
          <button
            key={c}
            className={cat === c ? "on" : ""}
            aria-pressed={cat === c}
            onClick={() => setCat(c)}
          >
            {c}
          </button>
        ))}
      </div>
      {shown.length === 0 && (
        <p className="muted empty-line">
          Ничего не нашли. Попробуйте другое слово.
        </p>
      )}
      <ul className="products">
        {shown.map((p) => (
          <li key={p.id} className={p.inStock ? "" : "out"} data-tour={p.id === hit?.id ? "product-hit" : undefined}>
            <ProductImage p={p} size={68}>
              <span className="pack num">{pack(p.packSize) || "1 шт"}</span>
            </ProductImage>
            <div className="product-main">
              <span className="product-title">{p.title}</span>
              <span className="muted small">
                {p.inStock ? p.category : "Нет в наличии"}
              </span>
            </div>
            <div className="product-buy">
              <b className="num">{rub(p.price)}</b>
              {cart[p.id] ? (
                <Stepper
                  value={cart[p.id]}
                  label={p.title}
                  onChange={(v) => set(p.id, v)}
                />
              ) : (
                <button
                  className="add"
                  disabled={!p.inStock}
                  onClick={() => {
                    set(p.id, 1);
                    toast("Добавлено в корзину");
                  }}
                  aria-label={`В корзину: ${p.title}`}
                >
                  <Icon name="plus" size={18} />
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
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
  onPaid: (orderId: string) => void;
}) {
  const {
    shop,
    receiptTo,
    products,
    cart,
    setCart,
    onClose,
    onPayingElsewhere,
    onPaid,
  } = props;
  const lines = products.filter((p) => cart[p.id] > 0);
  const total = cartTotal(products, cart);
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
      if (tourActive()) {
        // Tour: the order exists; pay it with the demo's saved test card (real create_payment) — no card typing.
        await api.tourPay(res.orderId);
        sessionStorage.setItem("regulyar.tour.order", res.orderId); // the tour refunds 100 ₽ of it later
        onPaid(res.orderId);
        return;
      }
      if (openExternal(res.confirmationUrl)) onPayingElsewhere();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="sheet-wrap" onClick={onClose}>
      <section
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-label="Корзина"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="spread">
          <h2>Корзина</h2>
          <button
            className="icon-btn"
            onClick={onClose}
            aria-label="Закрыть корзину"
          >
            <Icon name="x" />
          </button>
        </div>
        {lines.length === 0 && <p className="muted">Корзина пуста.</p>}
        <ul className="cart-lines">
          {lines.map((p) => (
            <li key={p.id}>
              <ProductImage p={p} size={44} />
              <span>{p.title}</span>
              <Stepper
                value={cart[p.id]}
                label={p.title}
                onChange={(v) => set(p.id, v)}
              />
              <b className="num">{rub(p.price * cart[p.id])}</b>
            </li>
          ))}
        </ul>
        {error && <p className="error-text">{error}</p>}
        <button
          className="btn block"
          data-tour="pay"
          disabled={busy || lines.length === 0}
          onClick={pay}
        >
          {busy ? "Переходим к оплате…" : `Оплатить ${rub(total)}`}
        </button>
        <p className="muted small">
          Оплата на странице ЮKassa, чек придёт на {receiptTo}. Способ оплаты
          сохранится для повторных заказов, но каждое списание вы подтверждаете
          сами.
        </p>
      </section>
    </div>
  );
}
