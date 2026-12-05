import { useState } from 'react';
import { api, auth, isMock, type CatalogResult, type RawRow, type ShopCategory, type ShopPublic } from '../api';
import { pack, rub } from '../format';
import { Badge, Link, Logo } from '../ui';
import { InviteCard } from './InviteCard';
import { SAMPLE_ROWS, SAMPLE_WATER, parsePriceList } from './priceList';

const CATEGORIES: [ShopCategory, string][] = [
  ['pets', 'Зоотовары'],
  ['water', 'Вода'],
  ['coffee', 'Кофе'],
  ['supplements', 'БАДы и спортпит'],
  ['other', 'Другое'],
];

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
    <div className="page">
      <div className="topbar"><Logo /><span className="hint small">Подключение магазина</span></div>
      <div className="steps" aria-hidden>{[0, 1, 2, 3].map((i) => <span key={i} className={i <= step ? 'on' : ''} />)}</div>

      {step === 0 && (
        <form className="card" onSubmit={(e) => { e.preventDefault(); setStep(1); }}>
          <h2>Магазин</h2>
          <div className="field">
            <label htmlFor="shop-name">Название, как его знают покупатели</label>
            <input id="shop-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Хвост и Миска" required />
          </div>
          <div className="field">
            <label>Что продаёте</label>
            <div className="chips">
              {CATEGORIES.map(([c, label]) => (
                <button type="button" key={c} className={`chip ${category === c ? 'on' : ''}`} onClick={() => setCategory(c)}>{label}</button>
              ))}
            </div>
          </div>
          <button className="btn block">Дальше</button>
        </form>
      )}

      {step === 1 && (
        <form className="card" onSubmit={(e) => { e.preventDefault(); connect(); }}>
          <h2>Токен ЮKassa</h2>
          <p className="hint small">
            Нужен для оплат, повторных списаний по сохранённому способу оплаты, ссылок на оплату, возвратов и чеков через MCP ЮKassa. Хранится
            зашифрованным, в браузер больше не возвращается.
          </p>
          <div className="field">
            <label htmlFor="token">Токен MCP ЮKassa</label>
            <input id="token" type="password" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" required />
          </div>
          {error && <p style={{ color: 'var(--bad)' }}>{error}</p>}
          <div className="row">
            <button type="button" className="btn ghost" onClick={() => setStep(0)}>Назад</button>
            <button className="btn" disabled={busy}>{busy ? 'Проверяем токен…' : 'Подключить'}</button>
          </div>
        </form>
      )}

      {step === 2 && shop && (
        <div className="card">
          <h2>Прайс-лист</h2>
          <p className="hint small">CSV или Excel как есть: ИИ разложит по категориям, найдёт фасовку и данные для чека, покажет, что поправить.</p>
          <div className="row" style={{ margin: '10px 0' }}>
            <label className="btn soft" style={{ margin: 0, display: 'inline-flex', alignItems: 'center', color: 'var(--accent)' }}>
              Загрузить файл
              <input type="file" accept=".csv,.xlsx,.xls,.txt" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) guard(async () => upload(await parsePriceList(f))); }} />
            </label>
            <button className="btn ghost" disabled={busy} onClick={() => upload(category === 'water' ? SAMPLE_WATER : SAMPLE_ROWS)}>Взять пример прайса</button>
          </div>
          {busy && <p className="hint">ИИ приводит прайс в порядок…</p>}
          {error && <p style={{ color: 'var(--bad)' }}>{error}</p>}
          {catalog && rows && (
            <>
              <p className="small">
                Строк в файле: {rows.length} → товаров: <b>{catalog.products.length}</b>
                {catalog.warnings.length > 0 && <> · предупреждений: <b>{catalog.warnings.length}</b></>}
              </p>
              {catalog.warnings.length > 0 && (
                <ul className="small" style={{ color: 'var(--warn)', paddingLeft: 18 }}>
                  {catalog.warnings.map((w, i) => <li key={i}>Строка {w.row}: {w.message}</li>)}
                </ul>
              )}
              <div className="scroll-x">
                <table>
                  <thead><tr><th>Товар</th><th>Категория</th><th>Фасовка</th><th>Цена</th></tr></thead>
                  <tbody>
                    {catalog.products.map((p) => (
                      <tr key={p.id}>
                        <td>{p.title}{!p.inStock && <> <Badge kind="warn">нет</Badge></>}</td>
                        <td>{p.category}</td>
                        <td>{pack(p.packSize) || <span className="hint">—</span>}</td>
                        <td className="num">{rub(p.price)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <button className="btn block" style={{ marginTop: 12 }} onClick={() => setStep(3)}>Всё верно, открыть витрину</button>
            </>
          )}
        </div>
      )}

      {step === 3 && shop && (
        <>
          <div className="card accent">
            <h2>Готово — «{shop.name}» подключён</h2>
            <p className="hint">Витрина работает в Telegram-боте Регуляр и по обычной веб-ссылке. Поручения агент предложит покупателям сам, со второй покупки.</p>
            <div className="row">
              <Link to={`/s/${encodeURIComponent(shop.inviteCode)}`} className="btn">Открыть витрину</Link>
              <Link to={`/shop/${encodeURIComponent(shop.id)}`} className="btn ghost">В кабинет</Link>
            </div>
          </div>
          <div className="card" style={{ borderColor: 'var(--warn)' }}>
            <h2>Ключ доступа к кабинету</h2>
            <p className="hint small">
              Показываем один раз — мы храним только его отпечаток. На этом устройстве вы уже вошли; сохраните ключ, чтобы открыть кабинет с другого.
            </p>
            <div className="row" style={{ flexWrap: 'nowrap' }}>
              <input readOnly value={adminToken} onFocus={(e) => e.target.select()} aria-label="Ключ доступа" />
              <button className="btn soft small" onClick={() => navigator.clipboard?.writeText(adminToken).then(() => setCopied(true))}>
                {copied ? 'Скопировано' : 'Копировать'}
              </button>
            </div>
          </div>
          <InviteCard shop={shop} />
        </>
      )}
    </div>
  );
}
