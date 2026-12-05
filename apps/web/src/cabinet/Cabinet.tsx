import { useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ApiError, api, auth, isMock, withDemoFallback, type Dashboard, type OrderView } from '../api';
import { date, dateTime, days, rub } from '../format';
import { Badge, ErrorBox, Link, Logo, useLoad } from '../ui';
import { InviteCard } from './InviteCard';

const ORDER_STATUS: Record<string, [string, 'ok' | 'warn' | 'muted']> = {
  scheduled: ['Запланирован', 'muted'],
  reminded: ['Ждём ответа', 'warn'],
  charging: ['Списываем', 'warn'],
  confirmed: ['Подтверждён покупателем', 'ok'],
  stock_confirmed: ['Наличие подтверждено', 'ok'],
  paid: ['Оплачен', 'ok'],
  invoiced: ['Ссылка на оплату', 'warn'],
};
const MANDATE: Record<string, string> = { active: 'действует', proposed: 'предложено', paused: 'пауза', cancelled: 'отменено' };

/** `/shop/demo` is the public, read-only cabinet of the seeded demo shop; other ids need the shop's admin key. */
export default function Cabinet({ shopId }: { shopId: string }) {
  const demo = shopId === 'demo';
  const [key, setKey] = useState(() => auth.adminToken(shopId));
  const [rejected, setRejected] = useState(false);
  if (!demo && !key && !isMock) return <AdminLogin shopId={shopId} onSaved={setKey} error={rejected ? 'Ключ не подошёл — проверьте и вставьте ещё раз' : undefined} />;
  const unauthorized = () => {
    setRejected(true);
    setKey(null);
  };
  return <CabinetView key={key ?? ''} shopId={shopId} demo={demo} onUnauthorized={unauthorized} />;
}

function AdminLogin({ shopId, onSaved, error }: { shopId: string; onSaved: (k: string) => void; error?: string }) {
  const [value, setValue] = useState('');
  return (
    <div className="page">
      <div className="topbar"><Logo /></div>
      <form
        className="card"
        onSubmit={(e) => {
          e.preventDefault();
          auth.setAdminToken(shopId, value.trim());
          onSaved(value.trim());
        }}
      >
        <h2>Вход в кабинет магазина</h2>
        <p className="hint small">Вставьте ключ доступа, который показали один раз при подключении магазина.</p>
        {error && <p style={{ color: 'var(--bad)' }}>{error}</p>}
        <div className="field">
          <label htmlFor="admin-key">Ключ доступа</label>
          <input id="admin-key" type="password" value={value} onChange={(e) => setValue(e.target.value)} autoComplete="off" required />
        </div>
        <div className="row">
          <button className="btn">Войти</button>
          <Link to="/shop/demo" className="btn ghost">Посмотреть демо-кабинет</Link>
        </div>
      </form>
    </div>
  );
}

function CabinetView({ shopId, demo, onUnauthorized }: { shopId: string; demo: boolean; onUnauthorized: () => void }) {
  const [offline, setOffline] = useState(false);
  const dash = useLoad(
    () =>
      demo
        ? withDemoFallback((a) => a.demoDashboard(demoShop())).then((r) => (setOffline(r.offline), r.data))
        : api.getDashboard(shopId).catch((e) => {
            if (e instanceof ApiError && (e.status === 401 || e.status === 403)) onUnauthorized();
            throw e;
          }),
    [shopId, demo],
  );
  if (dash.error) return <div className="page"><ErrorBox error={dash.error} onRetry={dash.reload} /></div>;
  if (!dash.data) return <div className="loading">Собираем данные магазина…</div>;
  const d = dash.data;

  return (
    <div className="page wide">
      <div className="topbar">
        <Logo />
        <div className="row">
          <Link to={`/s/${encodeURIComponent(d.shop.inviteCode)}`} className="btn ghost small">Витрина</Link>
          <Link to="/shop/new" className="btn soft small">+ Магазин</Link>
        </div>
      </div>
      <h1>{d.shop.name}</h1>
      {demo && (
        <div className="card small" role="status">
          <Badge kind="sim">демо</Badge> Кабинет демо-магазина только для просмотра: контакты покупателей скрыты, токены не показываются.
          {offline && ' Сервер недоступен — показываем сохранённую копию с примерными данными.'}
          <div className="row" style={{ marginTop: 8 }}>
            <a href="/shop/demo?shop=hvost" className={`chip ${demoShop() === 'hvost' ? 'on' : ''}`}>Хвост и Миска</a>
            <a href="/shop/demo?shop=rodnik" className={`chip ${demoShop() === 'rodnik' ? 'on' : ''}`}>Родник 19</a>
          </div>
        </div>
      )}
      <p className="hint">
        Наличие: {d.shop.stockMode === 'auto' ? 'подтверждается автоматически по складу' : 'подтверждаете вы вручную до списания'}
      </p>

      <div className="kpis">
        <div className="kpi"><span className="hint small">Покупатели с регулярным спросом</span><b>{d.regularBuyers.length}</b></div>
        <div className="kpi"><span className="hint small">Выручка по поручениям, 30 дней</span><b>{rub(d.forecastRevenue)}</b></div>
        <div className="kpi"><span className="hint small">Заказов впереди</span><b>{d.forecast.reduce((s, f) => s + f.orders, 0)}</b></div>
        <div className="kpi"><span className="hint small">Ждут подтверждения наличия</span><b>{d.pendingStock.length}</b></div>
      </div>

      {d.pendingStock.length > 0 && <PendingStock shopId={d.shop.id} orders={d.pendingStock} readOnly={demo} />}

      {d.lostByStockTimeout && d.lostByStockTimeout.orders > 0 && (
        <section className="card" style={{ borderColor: 'var(--warn)' }}>
          <h2>Недополученная выручка: {rub(d.lostByStockTimeout.revenue)}</h2>
          <p className="small">{d.lostByStockTimeout.text}</p>
        </section>
      )}

      <div className="grid two">
        <section className="card">
          <h2>Прогноз выручки по поручениям, 30 дней</h2>
          <ForecastChart data={d.forecast} />
          <p className="hint small">Поручения известны заранее, поэтому прогноз — не угадывание, а сумма запланированных заказов.</p>
        </section>
        <section className="card">
          <h2>Что понадобится на складе</h2>
          <table>
            <thead><tr><th>Товар</th><th>Нужно за 30 дн.</th><th>{d.forecastDemand.some((r) => r.inStock !== undefined) ? 'На складе' : 'Выручка'}</th></tr></thead>
            <tbody>
              {d.forecastDemand.map((r) => {
                const short = r.inStock !== undefined && r.inStock < r.qty;
                return (
                  <tr key={r.title}>
                    <td>{r.title}</td>
                    <td className="num">
                      {r.qty} {r.unit}
                      {r.packs !== undefined && <div className="hint small">{r.packs} упак.</div>}
                    </td>
                    <td className="num">
                      {r.inStock !== undefined ? r.inStock : r.revenue !== undefined ? rub(r.revenue) : '—'}
                      {short && <> <Badge kind="warn">дозакажите {r.qty - r.inStock!}</Badge></>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      </div>

      <section className="card">
        <h2>Ближайшие заказы</h2>
        <OrdersTable orders={d.upcomingOrders} />
      </section>

      <div className="grid two">
        <section className="card">
          <h2>Покупатели с регулярным спросом</h2>
          <div className="scroll-x">
            <table>
              <thead><tr><th>Покупатель</th><th>Что берёт</th><th>Интервал</th><th>Поручение</th><th>В месяц</th></tr></thead>
              <tbody>
                {d.regularBuyers.map((b) => (
                  <tr key={b.buyerId}>
                    <td>{b.name}</td>
                    <td className="small">{b.products}</td>
                    <td className="num">~{days(b.intervalDays)}</td>
                    <td>{b.mandateStatus ? MANDATE[b.mandateStatus] : <span className="hint">ещё нет</span>}</td>
                    <td className="num">{rub(b.monthlyRevenue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        <section className="card">
          <h2>Журнал действий агента</h2>
          <EventList events={d.events} />
        </section>
      </div>

      {!demo && <InviteCard shop={d.shop} />}
    </div>
  );
}

function PendingStock({ shopId, orders, readOnly }: { shopId: string; orders: OrderView[]; readOnly: boolean }) {
  const [done, setDone] = useState<Record<string, string>>({});
  return (
    <section className="card accent">
      <h2>Подтвердите наличие до списания</h2>
      <p className="hint small">Без подтверждения к сроку заказ отменяется без списания. С МойСкладом это происходит автоматически.</p>
      {orders.map((o) => (
        <div key={o.id} className="spread" style={{ padding: '8px 0', borderTop: '1px solid var(--line)' }}>
          <div>
            <b>{o.buyerName}</b> · {o.itemsText}
            <div className="hint small">{date(o.scheduledFor)} · {rub(o.total)}</div>
          </div>
          {readOnly ? (
            <Badge kind="warn">ждёт магазин</Badge>
          ) : done[o.id] ? (
            <Badge kind="ok">{done[o.id]}</Badge>
          ) : (
            <button
              className="btn small"
              onClick={() => api.confirmStock(shopId, o.id).then(() => setDone({ ...done, [o.id]: 'Собираем' }), (e: Error) => setDone({ ...done, [o.id]: e.message }))}
            >
              Есть, собираем
            </button>
          )}
        </div>
      ))}
    </section>
  );
}

function OrdersTable({ orders }: { orders: OrderView[] }) {
  if (!orders.length) return <p className="hint">Пока нет запланированных заказов.</p>;
  return (
    <div className="scroll-x">
      <table>
        <thead><tr><th>Дата</th><th>Покупатель</th><th>Состав</th><th>Сумма</th><th>Статус</th></tr></thead>
        <tbody>
          {orders.map((o) => {
            const [label, kind] = ORDER_STATUS[o.status] ?? [o.status, 'muted'];
            return (
              <tr key={o.id}>
                <td className="num">{date(o.scheduledFor)}</td>
                <td>{o.buyerName}</td>
                <td className="small">{o.itemsText}</td>
                <td className="num">{rub(o.total)}</td>
                <td><Badge kind={kind}>{label}</Badge></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function EventList({ events }: { events: Dashboard['events'] }) {
  if (!events.length) return <p className="hint">Событий пока нет.</p>;
  return (
    <ul className="timeline">
      {events.map((e) => (
        <li key={e.id} className={e.type.startsWith('create_') || e.type.startsWith('get_') ? 'real' : ''}>
          <div className="small">{String(e.payload.title ?? e.type)}</div>
          <div className="hint small">{dateTime(e.at)} · {e.actor === 'agent' ? 'агент' : e.actor === 'buyer' ? 'покупатель' : e.actor === 'shop' ? 'магазин' : 'система'}</div>
        </li>
      ))}
    </ul>
  );
}

function ForecastChart({ data }: { data: Dashboard['forecast'] }) {
  const rows = data.map((f) => ({ day: date(f.date), revenue: f.revenue / 100, orders: f.orders }));
  return (
    <div style={{ width: '100%', height: 220 }}>
      <ResponsiveContainer>
        <BarChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--line)" />
          <XAxis dataKey="day" tick={{ fill: 'var(--hint)', fontSize: 11 }} tickLine={false} axisLine={false} interval={6} />
          <YAxis tick={{ fill: 'var(--hint)', fontSize: 11 }} tickLine={false} axisLine={false} width={48} tickFormatter={(v: number) => `${Math.round(v / 1000)}к`} />
          <Tooltip
            contentStyle={{ background: 'var(--bg2)', border: '1px solid var(--line)', borderRadius: 10, color: 'var(--text)' }}
            formatter={(v: number, _n, item) => [`${rub(v * 100)} · ${item.payload.orders} зак.`, 'Выручка']}
            cursor={{ fill: 'var(--line)' }}
          />
          <Bar dataKey="revenue" fill="var(--accent)" radius={[4, 4, 0, 0]} maxBarSize={18} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Demo cabinet shows one of the two seeded shops: `/shop/demo?shop=rodnik`. */
function demoShop(): 'hvost' | 'rodnik' {
  return new URLSearchParams(location.search).get('shop') === 'rodnik' ? 'rodnik' : 'hvost';
}
