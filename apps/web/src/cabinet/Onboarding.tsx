import { useState } from 'react';
import { api, auth, isMock, type CatalogResult, type RawRow, type ShopCategory, type ShopPublic } from '../api';
import { pack, rub } from '../format';
import { Icon, Link, Logo, Tag } from '../ui';
import { InviteCard } from './InviteCard';
import { SAMPLE_ROWS, SAMPLE_WATER, parsePriceList } from './priceList';
import './cabinet.css';

const CATEGORIES: [ShopCategory, string][] = [
  ['pets', 'Зоотовары'],
  ['water', 'Вода'],
  ['coffee', 'Кофе'],
  ['supplements', 'БАДы и спортпит'],
  ['other', 'Другое'],
];
const STEPS = ['Магазин', 'Токен ЮKassa', 'Прайс', 'Ссылка'];

/** Shop connects in 4 steps: who you are → YooKassa token → price list → invite link. */
export default function Onboarding() {
  const preset = new URLSearchParams(location.search).get('preset');
  const [step, setStep] = useState(0);
  const [name, setName] = useState(preset === 'water' ? 'Родник 19' : '');
  const [category, setCategory] = useState<ShopCategory>(preset === 'water' ? 'water' : 'pets');
  const [token, setToken] = useState(isMock ? 'test_demo_token_123' : '');
  const [shop, setShop] = useState<ShopPublic | null>(null);
  const [adminToken, setAdminToken] = useState('');
  const [copied, setCopied] = useState(false);
  const [rows, setRows] = useState<RawRow[] | null>(null);
  const [catalog, setCatalog] = useState<CatalogResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function guard(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const connect = () =>
    guard(async () => {
      const res = await api.createShop({ name: name.trim(), category, token: token.trim() });
      auth.setAdminToken(res.shop.id, res.adminToken);
      setAdminToken(res.adminToken);
      setShop(res.shop);
      setStep(2);
    });

  const upload = (r: RawRow[]) =>
    guard(async () => {
      setRows(r);
      setCatalog(await api.uploadCatalog(shop!.id, r));
    });

  return (
    <div className="wizard">
      <div className="wizard-head">
        <Logo />
        <span className="muted small">Подключение магазина</span>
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
          <p className="lead">Без разработки: токен ЮKassa и прайс — и у магазина есть витрина в боте и ссылка для покупателей.</p>
          <label className="field">
            <span>Название, как его знают покупатели</span>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Хвост и Миска" required />
          </label>
          <div className="field">
            <span>Что продаёте</span>
            <div className="choice" role="group" aria-label="Категория">
              {CATEGORIES.map(([c, label]) => (
                <button type="button" key={c} aria-pressed={category === c} onClick={() => setCategory(c)}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="wizard-actions">
            <button className="btn" disabled={!name.trim()}>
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
            connect();
          }}
        >
          <h1>Токен ЮKassa</h1>
          <p className="lead">
            Через него Регуляр принимает оплату, делает повторные списания сохранённым способом, выставляет ссылки на оплату, возвраты и чеки. Хранится
            зашифрованным и в браузер не возвращается.
          </p>
          <label className="field">
            <span>Токен MCP ЮKassa</span>
            <input type="password" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" required aria-invalid={!!error} />
            {error ? <p className="error-text">{error}</p> : <small>Проверим его одним запросом списка платежей.</small>}
          </label>
          <div className="wizard-actions">
            <button type="button" className="btn secondary" onClick={() => setStep(0)}>
              Назад
            </button>
            <button className="btn" disabled={busy}>
              {busy ? 'Проверяем токен…' : 'Подключить'}
            </button>
          </div>
        </form>
      )}

      {step === 2 && shop && (
        <section className="panel">
          <h1>Прайс-лист</h1>
          <p className="lead">CSV или Excel как есть. ИИ разложит по категориям, найдёт фасовку и данные для чека и покажет, что поправить.</p>
          <div className="row">
            <label className="drop" style={{ flex: 1 }}>
              <Icon name="upload" size={22} />
              <span>
                <b>Загрузить файл</b>
                <span className="muted small" style={{ display: 'block' }}>
                  .csv, .xlsx — до 5 000 строк
                </span>
              </span>
              <input
                type="file"
                accept=".csv,.xlsx,.xls,.txt"
                className="sr-only"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) guard(async () => upload(await parsePriceList(f)));
                }}
              />
            </label>
            <button className="btn ghost" disabled={busy} onClick={() => upload(category === 'water' ? SAMPLE_WATER : SAMPLE_ROWS)}>
              Взять пример прайса
            </button>
          </div>
          {busy && <p className="muted" style={{ marginTop: 14 }}>ИИ приводит прайс в порядок…</p>}
          {error && <p className="error-text">{error}</p>}
          {catalog && rows && (
            <div style={{ marginTop: 18 }}>
              <p className="small">
                Строк в файле: {rows.length} → на витрине: <b>{catalog.products.length}</b>
                {catalog.warnings.length > 0 && <> · предупреждений: <b>{catalog.warnings.length}</b></>}
              </p>
              {catalog.warnings.length > 0 && (
                <ul className="warn-list">
                  {catalog.warnings.map((w, i) => (
                    <li key={i}>
                      Строка {w.row}: {w.message}
                    </li>
                  ))}
                </ul>
              )}
              <div className="scroll-x" style={{ marginTop: 12 }}>
                <table>
                  <thead>
                    <tr><th>Товар</th><th>Категория</th><th>Фасовка</th><th className="r">Цена</th></tr>
                  </thead>
                  <tbody>
                    {catalog.products.map((p) => (
                      <tr key={p.id}>
                        <td>
                          {p.title} {!p.inStock && <Tag kind="warn">нет</Tag>}
                        </td>
                        <td className="muted">{p.category}</td>
                        <td>{pack(p.packSize) || <span className="muted">—</span>}</td>
                        <td className="num r nowrap">{rub(p.price)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="wizard-actions">
                <button className="btn" onClick={() => setStep(3)}>
                  Открыть витрину
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {step === 3 && shop && (
        <div className="stack">
          <section className="panel">
            <h1>«{shop.name}» подключён</h1>
            <p className="lead">Витрина работает в Telegram-боте Регуляр и по обычной ссылке. Поручения агент предложит покупателям сам, со второй покупки.</p>
            <div className="row">
              <Link to={`/shop/${encodeURIComponent(shop.id)}`} className="btn">
                Перейти в кабинет
              </Link>
              <Link to={`/s/${encodeURIComponent(shop.inviteCode)}`} className="btn secondary">
                Открыть витрину
              </Link>
            </div>
          </section>
          <section className="panel" style={{ borderColor: 'var(--warn)' }}>
            <h2>Ключ доступа к кабинету</h2>
            <p className="muted small" style={{ marginTop: 4 }}>
              Показываем один раз — у нас хранится только его отпечаток. На этом устройстве вы уже вошли; сохраните ключ, чтобы открыть кабинет с другого.
            </p>
            <div className="secret">
              <input readOnly value={adminToken} onFocus={(e) => e.target.select()} aria-label="Ключ доступа" />
              <button className="btn sm secondary" onClick={() => navigator.clipboard?.writeText(adminToken).then(() => setCopied(true))}>
                {copied ? 'Скопировано' : 'Копировать'}
              </button>
            </div>
          </section>
          <InviteCard shop={shop} />
        </div>
      )}
    </div>
  );
}
