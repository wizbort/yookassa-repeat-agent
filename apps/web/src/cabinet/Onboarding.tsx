import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { api, auth, isMock, type CatalogResult, type ProductPatch, type Product, type RawRow, type ShopCategory, type ShopPublic } from '../api';
import { pack, plural, rub, typo } from '../format';
import { Icon, Link, Logo, Tag, toast } from '../ui';
import { SAMPLE_ROWS, SAMPLE_WATER, parsePriceList } from './priceList';
import { rememberTourShop, tourActive } from '../tour/Tour';
import { ProductImage } from '../productArt';
import './cabinet.css';

const CATEGORIES: [ShopCategory, string][] = [
  ['pets', 'Зоотовары'],
  ['water', 'Вода'],
  ['coffee', 'Кофе'],
  ['supplements', 'БАДы и спортпит'],
  ['other', 'Другое'],
];
const STEPS = ['Магазин', 'Ключ ЮKassa', 'Витрина', 'Ссылка и QR'];
const MCP_DOCS = 'https://yookassa.ru/developers/payment-acceptance/integration-scenarios/mcp-server/configuration';

/** Shop connects without developers: name → YooKassa key → AI storefront the shop can edit → link and QR. */
export default function Onboarding() {
  const preset = new URLSearchParams(location.search).get('preset');
  const [step, setStep] = useState(0);
  const [name, setName] = useState(preset === 'water' ? 'Родник 19' : '');
  const [category, setCategory] = useState<ShopCategory>(preset === 'water' ? 'water' : 'pets');
  const [token, setToken] = useState(isMock ? 'test_demo_token_123' : '');
  const [shop, setShop] = useState<ShopPublic | null>(null);
  const [adminToken, setAdminToken] = useState('');
  const [catalog, setCatalog] = useState<CatalogResult | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [checked, setChecked] = useState<string | null>(null);
  const [checkLine, setCheckLine] = useState<string | null>(null);
  const [parsing, setParsing] = useState<RawRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function guard(label: string, fn: () => Promise<void>) {
    setBusy(label);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const connect = (demoToken: boolean) =>
    guard(demoToken ? 'demo' : 'connect', async () => {
      const res = await api.createShop({ name: name.trim(), category, token: demoToken ? '' : token.trim(), demoToken: demoToken || undefined });
      auth.setAdminToken(res.shop.id, res.adminToken);
      setAdminToken(res.adminToken);
      setShop(res.shop);
      rememberTourShop({ id: res.shop.id, inviteCode: res.shop.inviteCode, name: res.shop.name });
      // Show the jury that the key was really checked through MCP before moving on.
      const check = (res as { check?: { payments: number; more?: boolean } | null }).check;
      if (check) sessionStorage.setItem('regulyar.tour.check', JSON.stringify(check)); // the tour shows it as the get_payments call
      const found = check
        ? `, найдено ${check.more ? `${check.payments}+` : check.payments} ${plural(check.payments, 'платёж', 'платежа', 'платежей')}`
        : '';
      const line = res.shop.isTest || demoToken ? `Подключён тестовый магазин ЮKassa${found}` : `Ключ проверен: ЮKassa отвечает${found}`;
      setChecked(line);
      setCheckLine(line);
      await new Promise((r) => setTimeout(r, 1400));
      setChecked(null);
      setStep(2);
    });

  const upload = (rows: RawRow[]) =>
    guard('upload', async () => {
      setParsing(rows);
      try {
        setCatalog(await api.uploadCatalog(shop!.id, rows));
      } finally {
        setParsing(null);
      }
    });

  return (
    <div className="wizard">
      <div className="wizard-head">
        <Logo />
        <span className="muted">Подключение магазина</span>
      </div>
      <ol className="wizard-steps" aria-label="Шаги подключения">
        {STEPS.map((s, i) => (
          <li key={s} className={i === step ? 'on' : i < step ? 'done' : ''} aria-current={i === step ? 'step' : undefined}>
            <b>{i < step ? <Icon name="check" size={12} /> : i + 1}</b>
            <span>{s}</span>
          </li>
        ))}
      </ol>

      {step === 0 && (
        <form
          className="panel"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) setStep(1);
          }}
        >
          <h1>Ваш магазин</h1>
          <p className="lead">{typo('Без разработки: ключ ЮKassa и прайс — и у магазина есть витрина в Telegram-боте и ссылка для покупателей.')}</p>
          <label className="field">
            <span>Название, как его знают покупатели</span>
            <input data-tour="shop-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Хвост и Миска" required autoFocus />
          </label>
          <div className="field">
            <span>Что продаёте</span>
            <div className="choice" role="group" aria-label="Категория">
              {CATEGORIES.map(([c, label]) => (
                <button type="button" key={c} data-tour={`cat-${c}`} aria-pressed={category === c} onClick={() => setCategory(c)}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="wizard-actions">
            <button className="btn" data-tour="next0" disabled={!name.trim()}>
              Дальше
            </button>
          </div>
        </form>
      )}

      {step === 1 && (
        <form
          className="panel"
          onSubmit={(e) => {
            e.preventDefault();
            connect(false);
          }}
        >
          <h1>Ключ ЮKassa</h1>
          <p className="lead">{typo('Через него Регуляр принимает оплату, повторно списывает сохранённым способом, выставляет ссылки на оплату и чеки. Хранится зашифрованным.')}</p>
          <label className="field">
            <span>MCP-токен ЮKassa</span>
            <input type="password" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" aria-invalid={!!error} />
            {error && <p className="error-text">{error}</p>}
          </label>
          <div className="hint-box" data-tour="token-hint">
            <b>Где взять токен?</b>
            <p>{typo('Личный кабинет ЮKassa → выпустите MCP-токен. На хакатоне его выдаёт бот @yookassa_hack_dev_bot.')}</p>
            <a href={MCP_DOCS} target="_blank" rel="noreferrer">
              Инструкция ЮKassa →
            </a>
          </div>
          {checked && (
            <p className="checked" role="status">
              <Icon name="check" size={20} />
              {checked}
            </p>
          )}
          <div className="wizard-actions">
            <button type="button" className="btn secondary" onClick={() => setStep(0)}>
              Назад
            </button>
            <button className="btn" disabled={!!busy || !token.trim()}>
              {busy === 'connect' ? 'Проверяем ключ…' : 'Подключить'}
            </button>
            <button type="button" className="btn ghost" data-tour="demo-shop" disabled={!!busy} onClick={() => connect(true)}>
              {busy === 'demo' ? 'Подключаем…' : 'Нет токена — подключить тестовый магазин'}
            </button>
          </div>
        </form>
      )}

      {step === 2 && shop && (
        <section className="panel">
          <h1>Витрина</h1>
          {checkLine && (
            <p className="checked" data-tour="checked-line">
              <Icon name="check" size={20} />
              {checkLine}
            </p>
          )}
          <p className="lead">{typo('Загрузите прайс как есть — ИИ найдёт фасовку, категорию и данные для чека. Поправьте, что нужно: название, цену, наличие.')}</p>
          {!catalog && (
            <div className="row">
              <label className="drop" style={{ flex: 1 }}>
                <Icon name="upload" size={22} />
                <span>
                  <b>Загрузить прайс</b>
                  <span className="muted" style={{ display: 'block' }}>
                    CSV или Excel
                  </span>
                </span>
                <input
                  type="file"
                  accept=".csv,.xlsx,.xls,.txt"
                  className="sr-only"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) parsePriceList(f).then(upload, (err: Error) => setError(err.message));
                  }}
                />
              </label>
              <button className="btn secondary" data-tour="sample" disabled={!!busy} onClick={() => upload(category === 'water' ? SAMPLE_WATER : SAMPLE_ROWS)}>
                Взять пример прайса
              </button>
            </div>
          )}
          {parsing && <AiProgress rows={parsing} />}
          {error && <p className="error-text">{error}</p>}
          {catalog && (
            <>
              <Warnings warnings={catalog.warnings} />
              <EditableCatalog shopId={shop.id} initial={catalog.products} flagged={flagged(catalog)} />
              <div className="wizard-actions">
                <button className="btn big" data-tour="done-storefront" onClick={() => setStep(3)}>
                  Готово — витрина
                </button>
                <button className="btn ghost" onClick={() => setCatalog(null)}>
                  Загрузить другой прайс
                </button>
              </div>
            </>
          )}
        </section>
      )}

      {step === 3 && shop && <Share shop={shop} adminToken={adminToken} />}
    </div>
  );
}

/** AI result per row as tags; title, price and stock edited in place and saved on blur. */
function EditableCatalog({ shopId, initial, flagged }: { shopId: string; initial: Product[]; flagged: Set<string> }) {
  const [items, setItems] = useState(initial);
  const save = async (p: Product, patch: ProductPatch) => {
    const before = items;
    setItems((l) => l.map((x) => (x.id === p.id ? { ...x, ...patch } : x)));
    try {
      await api.updateProduct(shopId, p.id, patch);
    } catch (e) {
      setItems(before);
      toast(`Не сохранилось: ${(e as Error).message}`);
    }
  };
  // Tour hooks: show a row the AI renamed; edit one without a pack size — the demo buyer later buys a packed item.
  const withSource = (p: Product) => !!(p as Product & { sourceTitle?: string | null }).sourceTitle;
  const showRow = (items.find(withSource) ?? items[0])?.id;
  const editRow = (items.find((p) => !p.packSize && p.id !== showRow) ?? items[items.length - 1])?.id;
  // ponytail: window.prompt is enough for an optional URL; a proper field if shops use it a lot.
  const askPhoto = (p: Product) => {
    const cur = (p as Product & { imageUrl?: string | null }).imageUrl ?? '';
    const v = window.prompt('Ссылка на фото товара (https://…). Пусто — картинка категории.', cur);
    if (v === null) return;
    const url = v.trim();
    if (url && !/^https?:\/\/\S+$/i.test(url)) return toast('Нужна ссылка вида https://…');
    if (url !== cur) save(p, { imageUrl: url || null });
  };
  const remove = async (p: Product) => {
    const before = items;
    setItems((l) => l.filter((x) => x.id !== p.id));
    try {
      const res = await api.deleteProduct(shopId, p.id);
      toast(res.hidden ? 'Товар скрыт: по нему есть покупки' : 'Товар убран с витрины');
    } catch (e) {
      setItems(before);
      toast(`Не удалилось: ${(e as Error).message}`);
    }
  };
  return (
    <ul className="edit-list" aria-label="Товары витрины">
      {items.map((p) => (
        <li key={p.id} data-tour={p.id === showRow ? 'edit-row' : undefined} className={`${p.inStock ? '' : 'off'} ${flagged.has(p.id) ? 'flag' : ''}`}>
          <ProductImage p={p} size={56} />
          <div className="edit-main">
            <input
              className="edit-title"
              defaultValue={p.title}
              aria-label="Название"
              onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== p.title && save(p, { title: e.target.value.trim() })}
            />
            {(p as Product & { sourceTitle?: string | null }).sourceTitle && (
              <span className="edit-source">было: {(p as Product & { sourceTitle?: string | null }).sourceTitle}</span>
            )}
            <div className="edit-tags">
              {p.packSize && <Tag kind="violet">фасовка {pack(p.packSize)}</Tag>}
              <Tag>{p.category}</Tag>
              <Tag kind="ok" icon="receipt">
                {receiptLabel(p)}
              </Tag>
              <button type="button" className="linkbtn edit-photo" onClick={() => askPhoto(p)}>
                Фото
              </button>
            </div>
          </div>
          <label className="edit-price">
            <input
              data-tour={p.id === editRow ? 'edit-price' : undefined}
              inputMode="decimal"
              defaultValue={String(p.price / 100)}
              aria-label={`Цена, ₽: ${p.title}`}
              onBlur={(e) => {
                const v = Math.round(Number(e.target.value.replace(/\s/g, '').replace(',', '.')) * 100);
                if (v > 0 && v !== p.price) save(p, { price: v });
                else e.target.value = String(p.price / 100);
              }}
            />
            <span>₽</span>
          </label>
          <label className="edit-stock">
            <input type="checkbox" checked={p.inStock} onChange={(e) => save(p, { inStock: e.target.checked })} />
            <span>в наличии</span>
          </label>
          <button className="icon-btn" aria-label={`Убрать: ${p.title}`} onClick={() => remove(p)}>
            <Icon name="x" />
          </button>
        </li>
      ))}
      {items.length === 0 && <li className="muted">Витрина пуста — загрузите другой прайс.</li>}
      <li className="edit-total muted">
        Товаров на витрине: {items.filter((p) => p.inStock).length} из {items.length} · средняя цена{' '}
        {items.length ? rub(Math.round(items.reduce((s, p) => s + p.price, 0) / items.length / 100) * 100) : '—'}
      </li>
    </ul>
  );
}

/** Final step: one primary action — download the QR for the counter, the receipt or the package. */
function Share({ shop, adminToken }: { shop: ShopPublic; adminToken: string }) {
  const [svg, setSvg] = useState('');
  useEffect(() => {
    QRCode.toString(shop.inviteUrl, { type: 'svg', margin: 0, color: { dark: '#14141F', light: '#FFFFFF' } }).then(setSvg, () => setSvg(''));
  }, [shop.inviteUrl]);
  const download = async () => {
    const url = await QRCode.toDataURL(shop.inviteUrl, { width: 1024, margin: 2, color: { dark: '#14141F', light: '#FFFFFF' } });
    const a = document.createElement('a');
    a.href = url;
    a.download = `regulyar-${shop.inviteCode}-qr.png`;
    a.click();
    toast('QR сохранён');
  };
  const copy = (s: string, what: string) => navigator.clipboard?.writeText(s).then(() => toast(`${what} скопирован${what === 'Ключ' ? '' : 'а'}`));

  return (
    <div className="stack">
      <section className="panel share" data-tour="share">
        <div className="share-qr" data-tour="share-qr" role="img" aria-label="QR-код ссылки-приглашения" dangerouslySetInnerHTML={{ __html: svg }} />
        <div className="share-main">
          <h1>{typo(`«${shop.name}» подключён`)}</h1>
          {shop.isTest && (
            <p style={{ marginTop: 8 }}>
              <Tag kind="warn">Тестовый магазин ЮKassa</Tag>
            </p>
          )}
          <p className="lead">{typo('Раздайте ссылку покупателям: на кассе, в чеке, в чате. Со второй покупки агент сам предложит привозить повторно.')}</p>
          <div className="copy-row">
            <input readOnly value={shop.inviteUrl} onFocus={(e) => e.target.select()} aria-label="Ссылка-приглашение" />
            <button className="btn secondary" onClick={() => copy(shop.inviteUrl, 'Ссылка')}>
              Копировать
            </button>
          </div>
          <div className="wizard-actions">
            <button className="btn big" onClick={download}>
              Скачать QR
            </button>
            <a className="btn secondary" href={shop.inviteUrl} target="_blank" rel="noreferrer">
              Открыть как покупатель
            </a>
            <Link to={`/shop/${encodeURIComponent(shop.id)}`} className="btn ghost">
              Открыть кабинет
            </Link>
          </div>
        </div>
      </section>
      {adminToken && (
        <section className="panel">
          <h2>Ключ доступа к кабинету</h2>
          <p className="muted" style={{ marginTop: 4 }}>
            {typo('Показываем один раз. На этом устройстве вы уже вошли; сохраните ключ, чтобы открыть кабинет с другого.')}
          </p>
          <div className="secret">
            <input readOnly value={adminToken} onFocus={(e) => e.target.select()} aria-label="Ключ доступа" />
            <button className="btn sm secondary" onClick={() => copy(adminToken, 'Ключ')}>
              Копировать
            </button>
          </div>
        </section>
      )}
    </div>
  );
}

const SUBJECT: Record<string, string> = { commodity: 'товар', service: 'услуга', excise: 'подакцизный товар' };
const VAT: Record<number, string> = { 1: 'без НДС', 2: 'НДС 0%', 3: 'НДС 10%', 4: 'НДС 20%', 5: 'НДС 10/110', 6: 'НДС 20/120', 7: 'НДС 5%', 8: 'НДС 7%' };
/** Receipt fields the AI filled (server: paymentSubject, vatCode); a generic label when absent. */
function receiptLabel(p: Product): string {
  const r = p as Product & { paymentSubject?: string; vatCode?: number };
  const parts = [r.paymentSubject && (SUBJECT[r.paymentSubject] ?? r.paymentSubject), r.vatCode !== undefined && VAT[r.vatCode]].filter(Boolean);
  return parts.length ? `чек: ${parts.join(', ')}` : 'данные для чека';
}

/** The server does not stream, so progress is paced: 20–30 s live, ~5 s in the tour (pre-recorded result). */
function AiProgress({ rows }: { rows: RawRow[] }) {
  const [t, setT] = useState(0);
  const [tour] = useState(tourActive);
  useEffect(() => {
    const t0 = performance.now();
    const id = setInterval(() => setT((performance.now() - t0) / 1000), 200);
    return () => clearInterval(id);
  }, []);
  const pct = Math.min(95, Math.round(100 * (1 - Math.exp(-t / (tour ? 1.7 : 12)))));
  const titles = rows.map((r) => String(Object.values(r).find((v) => typeof v === 'string' && v.trim()) ?? '').trim()).filter(Boolean);
  const current = titles.length ? titles[Math.min(titles.length - 1, Math.floor((pct / 95) * titles.length))] : '';
  return (
    <div className="ai-progress" data-tour="ai-progress" role="status" aria-live="polite">
      <p>
        <b>{typo(`ИИ разбирает ${rows.length} ${rows.length % 10 === 1 && rows.length % 100 !== 11 ? 'строку' : rows.length % 10 >= 2 && rows.length % 10 <= 4 && (rows.length % 100 < 12 || rows.length % 100 > 14) ? 'строки' : 'строк'} прайса…`)}</b>{!tour && <>{' '}<span className="muted">обычно 20–30 секунд</span></>}
      </p>
      <div className="meter" aria-hidden>
        <i style={{ width: `${pct}%` }} />
      </div>
      {current && <p className="muted">{typo(`Фасовка, категория и данные для чека: «${current}»`)}</p>}
    </div>
  );
}

const ROUTINE = /артикул|AUTO-\d/i;
/** «Строка 3: Строка 3 «…»: …» → «…: …» */
const clean = (m: string) => m.replace(/^Строка\s*\d+\s*:?\s*/i, '');

/** Routine notes collapse into one neutral line; only real problems are listed. */
function Warnings({ warnings }: { warnings: CatalogResult['warnings'] }) {
  const routine = warnings.filter((w) => ROUTINE.test(w.message)).length;
  const real = warnings.filter((w) => !ROUTINE.test(w.message));
  if (!warnings.length) return null;
  return (
    <div className="import-notes">
      {routine > 0 && <p className="muted">{typo(`Артикулы присвоены автоматически для ${routine} ${routine % 10 === 1 && routine % 100 !== 11 ? 'товара' : 'товаров'}`)}</p>}
      {real.length > 0 && (
        <ul className="warn-list">
          {real.map((w, i) => (
            <li key={i}>{typo(clean(w.message))}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Products a real warning talks about (matched by title), highlighted in the list. */
function flagged(c: CatalogResult): Set<string> {
  const real = c.warnings.filter((w) => !ROUTINE.test(w.message)).map((w) => w.message.toLowerCase());
  return new Set(c.products.filter((p) => real.some((m) => m.includes(p.title.toLowerCase().slice(0, 24)))).map((p) => p.id));
}
