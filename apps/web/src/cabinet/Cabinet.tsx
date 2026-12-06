import { useState } from 'react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ApiError, api, auth, isMock, withDemoFallback, type Dashboard, type OrderView } from '../api';
import { date, dateTime, days, plural, rub } from '../format';
import { ErrorBox, Icon, Link, Logo, Skeleton, Tag, useLoad, type IconName, type TagKind } from '../ui';
import { InviteCard } from './InviteCard';
import './cabinet.css';

const ORDER_STATUS: Record<string, [string, TagKind]> = {
  scheduled: ['Запланирован', 'muted'],
  reminded: ['Ждём ответа', 'warn'],
  confirmed: ['Подтверждён', 'violet'],
  stock_confirmed: ['Наличие есть', 'ok'],
  charging: ['Списываем', 'warn'],
  paid: ['Оплачен', 'ok'],
  invoiced: ['Ссылка на оплату', 'violet'],
  skipped: ['Пропущен', 'muted'],
  cancelled: ['Отменён', 'muted'],
  refunded: ['Возврат', 'muted'],
  failed: ['Не списалось', 'warn'],
};
const MANDATE: Record<string, [string, TagKind]> = { active: ['действует', 'ok'], proposed: ['предложено', 'violet'], paused: ['пауза', 'muted'], cancelled: ['отменено', 'muted'] };
const ACTOR: Record<string, string> = { agent: 'Агент', buyer: 'Покупатель', shop: 'Магазин', system: 'Система' };

const NAV: [string, string, IconName][] = [
  ['overview', 'Обзор', 'chart'],
  ['orders', 'Заказы', 'list'],
  ['buyers', 'Покупатели', 'users'],
  ['invite', 'Приглашение', 'link'],
  ['log', 'Журнал агента', 'bolt'],
];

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
    <div className="narrow">
      <Logo />
      <form
        className="panel"
        style={{ marginTop: 32 }}
        onSubmit={(e) => {
          e.preventDefault();
          auth.setAdminToken(shopId, value.trim());
          onSaved(value.trim());
        }}
      >
        <h1 style={{ fontSize: 22, marginBottom: 6 }}>Вход в кабинет магазина</h1>
        <p className="muted small" style={{ marginBottom: 18 }}>
          Вставьте ключ доступа, который показали один раз при подключении магазина.
        </p>
        <label className="field">
          <span>Ключ доступа</span>
          <input type="password" value={value} onChange={(e) => setValue(e.target.value)} autoComplete="off" required aria-invalid={!!error} />
          {error && <p className="error-text">{error}</p>}
        </label>
        <div className="row">
          <button className="btn">Войти</button>
          <Link to="/shop/demo" className="btn ghost">
            Открыть демо-кабинет
          </Link>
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
  if (dash.error) return <div className="narrow"><ErrorBox error={dash.error} onRetry={dash.reload} /></div>;
  if (!dash.data)
    return (
      <div className="cab">
        <aside className="cab-side">
          <Logo />
        </aside>
        <main className="cab-main" aria-busy="true" aria-label="Загружаем кабинет">
          <Skeleton h={36} w="40%" />
          <div className="cab-kpis">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} h={112} r={12} />
            ))}
          </div>
          <div className="cab-grid">
            <Skeleton h={320} r={12} />
            <Skeleton h={320} r={12} />
          </div>
        </main>
      </div>
    );
  const d = dash.data;
  const withMandate = d.regularBuyers.filter((b) => b.mandateStatus === 'active').length;
  const ahead = d.forecastOrders ?? d.forecast.reduce((s, f) => s + f.orders, 0);
  const next = d.nextMandateOrders?.[0];

  return (
    <div className="cab">
      <aside className="cab-side">
        <Logo />
        <div className="cab-shop">
          <span className="muted small">Магазин</span>
          <b>{d.shop.name}</b>
          {demo && (
            <div className="cab-switch" role="group" aria-label="Демо-магазин">
              <a href="/shop/demo?shop=hvost" aria-current={demoShop() === 'hvost' ? 'page' : undefined}>Хвост и Миска</a>
              <a href="/shop/demo?shop=rodnik" aria-current={demoShop() === 'rodnik' ? 'page' : undefined}>Родник 19</a>
            </div>
          )}
        </div>
        <nav aria-label="Разделы кабинета">
          {NAV.map(([id, label, icon]) => (
            <a key={id} href={`#${id}`}>
              <Icon name={icon} />
              {label}
            </a>
          ))}
        </nav>
        <div className="cab-side-foot">
          <Link to={`/s/${encodeURIComponent(d.shop.inviteCode)}`}>Витрина покупателя</Link>
          <Link to="/shop/new">Подключить магазин</Link>
        </div>
      </aside>

      <main className="cab-main">
        {demo && (
          <p className="cab-note small" role="status">
            <Tag kind="sim">Демо</Tag>
            <span>
              Кабинет демо-магазина только для просмотра: контакты покупателей скрыты, токены не показываются.
              {offline && ' Сервер недоступен — показана сохранённая копия с примерными данными.'}
            </span>
          </p>
        )}
        <header className="cab-head" id="overview">
          <div>
            <h1>{d.shop.name}</h1>
            <p className="muted small">
              {d.shop.stockMode === 'auto' ? 'Наличие подтверждает склад автоматически' : 'Наличие вы подтверждаете вручную до списания'}
            </p>
          </div>
        </header>

        <section className="cab-kpis" aria-label="Главное" data-tour="cab-kpis">
          <div>
            <span>Покупателей с поручением</span>
            <b className="num">{withMandate}</b>
            <small className="muted">ещё {d.regularBuyers.length - withMandate} с регулярным спросом</small>
          </div>
          <div>
            <span>Выручка по поручениям</span>
            <b className="num">{rub(d.forecastRevenue)}</b>
            <small className="muted">
              {ahead} {plural(ahead, 'заказ', 'заказа', 'заказов')} впереди
              {next && ` · ближайший ${date(next.date)}`}
            </small>
          </div>
          <div className={d.pendingStock.length ? 'attn' : ''}>
            <span>Ждут подтверждения наличия</span>
            <b className="num">{d.pendingStock.length}</b>
            <small className="muted">{d.pendingStock.length ? 'без подтверждения заказ отменится' : 'всё подтверждено'}</small>
          </div>
        </section>

        {d.mcpCalls && d.mcpCalls.length > 0 && (
          <section className="panel" data-tour="mcp-calls">
            <div className="panel-head">
              <h2>Вызовы MCP ЮKassa</h2>
              <span className="muted">последние {Math.min(d.mcpCalls.length, 6)}</span>
            </div>
            <ul className="mcp-list">
              {d.mcpCalls.slice(0, 6).map((c, n) => (
                <li key={n}>
                  <code>{c.tool}</code>
                  <span className="mcp-args">{c.args}</span>
                  <span className="num nowrap">{c.amount !== null ? rub(c.amount) : ''}</span>
                  <Tag kind={/succeeded|ok/.test(c.status) ? 'ok' : /pending/.test(c.status) ? 'warn' : 'muted'}>{c.status}</Tag>
                  <Tag kind={c.real ? 'ok' : 'sim'}>{c.real ? 'реально' : 'симуляция'}</Tag>
                  <span className="muted nowrap">{dateTime(c.at)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {d.pendingStock.length > 0 && <PendingStock shopId={d.shop.id} orders={d.pendingStock} readOnly={demo} />}

        {d.lostByStockTimeout && d.lostByStockTimeout.orders > 0 && (
          <section className="panel upsell">
            <h2>Недополучено {rub(d.lostByStockTimeout.revenue)}</h2>
            <p className="small">{d.lostByStockTimeout.text}</p>
          </section>
        )}

        <div className="cab-grid">
          <section className="panel">
            <div className="panel-head">
              <h2>Выручка по поручениям</h2>
              <span className="muted">нарастающим итогом, 30 дней</span>
            </div>
            <ForecastChart data={d.forecast} />
            {next && !d.forecast.some((f) => f.revenue > 0) && (
              <p className="small">
                В ближайшие 30 дней списаний нет. Следующее — {date(next.date)}, {rub(next.total)} ({next.buyerName}).
              </p>
            )}
            <p className="muted small">Поручения известны заранее, поэтому прогноз — сумма запланированных заказов, а не догадка.</p>
          </section>
          <section className="panel">
            <div className="panel-head">
              <h2>Закупка на 30 дней</h2>
            </div>
            <table>
              <thead>
                <tr>
                  <th>Товар</th>
                  <th className="r">Нужно</th>
                  <th className="r">{d.forecastDemand.some((r) => r.inStock !== undefined) ? 'На складе' : 'Выручка'}</th>
                </tr>
              </thead>
              <tbody>
                {d.forecastDemand.map((r) => {
                  const short = r.inStock !== undefined && r.inStock < r.qty;
                  return (
                    <tr key={r.title}>
                      <td>{r.title}</td>
                      <td className="num r nowrap">
                        {r.qty} {r.unit}
                        {r.packs !== undefined && <div className="muted small">{r.packs} уп.</div>}
                      </td>
                      <td className="num r nowrap">
                        {r.inStock !== undefined ? r.inStock : r.revenue !== undefined ? rub(r.revenue) : '—'}
                        {short && (
                          <div>
                            <Tag kind="warn">дозаказать {r.qty - r.inStock!}</Tag>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        </div>

        <section className="panel" id="orders">
          <div className="panel-head">
            <h2>Ближайшие заказы</h2>
            <span className="muted">{d.upcomingOrders.length}</span>
          </div>
          <OrdersTable orders={d.upcomingOrders} />
        </section>

        <div className="cab-grid">
          <section className="panel" id="buyers">
            <div className="panel-head">
              <h2>Покупатели с регулярным спросом</h2>
            </div>
            <div className="scroll-x">
              <table>
                <thead>
                  <tr><th>Покупатель</th><th>Что берёт</th><th className="r">Интервал</th><th>Поручение</th></tr>
                </thead>
                <tbody>
                  {d.regularBuyers.map((b) => (
                    <tr key={b.buyerId}>
                      <td><b>{b.name}</b></td>
                      <td className="small">{b.products}</td>
                      <td className="num r nowrap">~{days(b.intervalDays)}</td>
                      <td>{b.mandateStatus ? <Tag kind={MANDATE[b.mandateStatus][1]}>{MANDATE[b.mandateStatus][0]}</Tag> : <span className="muted small">ещё нет</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <section className="panel" id="log">
            <div className="panel-head">
              <h2>Журнал агента</h2>
            </div>
            <ol className="cab-log">
              {d.events.length === 0 && <li className="muted">Событий пока нет.</li>}
              {d.events.map((e) => (
                <li key={e.id}>
                  <p className="small">{String(e.payload.title ?? e.type)}</p>
                  <span className="muted small">
                    {dateTime(e.at)} · {ACTOR[e.actor] ?? e.actor}
                  </span>
                </li>
              ))}
            </ol>
          </section>
        </div>

        {!demo && (
          <div id="invite">
            <InviteCard shop={d.shop} />
          </div>
        )}
        {demo && (
          <section className="panel" id="invite">
            <h2>Ссылка-приглашение</h2>
            <p className="muted small" style={{ marginTop: 6 }}>
              У настоящего магазина здесь ссылка и QR для покупателей. В демо её показывает сцена на странице <Link to="/demo?step=1">/demo</Link>.
            </p>
          </section>
        )}
      </main>
    </div>
  );
}

function PendingStock({ shopId, orders, readOnly }: { shopId: string; orders: OrderView[]; readOnly: boolean }) {
  const [done, setDone] = useState<Record<string, string>>({});
  return (
    <section className="panel attn-panel">
      <div className="panel-head">
        <h2>Подтвердите наличие до списания</h2>
        <span className="muted">без подтверждения к сроку заказ отменяется</span>
      </div>
      <table>
        <tbody>
          {orders.map((o) => (
            <tr key={o.id}>
              <td><b>{o.buyerName}</b><div className="muted small">{o.itemsText}</div></td>
              <td className="num nowrap">{date(o.scheduledFor)}</td>
              <td className="num r nowrap">{rub(o.total)}</td>
              <td className="r">
                {readOnly ? (
                  <Tag kind="warn">ждёт магазин</Tag>
                ) : done[o.id] ? (
                  <Tag kind="ok" icon="check">{done[o.id]}</Tag>
                ) : (
                  <button
                    className="btn sm"
                    onClick={() => api.confirmStock(shopId, o.id).then(() => setDone({ ...done, [o.id]: 'Собираем' }), (e: Error) => setDone({ ...done, [o.id]: e.message }))}
                  >
                    Есть, собираем
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function OrdersTable({ orders }: { orders: OrderView[] }) {
  if (!orders.length) return <p className="muted">Запланированных заказов пока нет. Они появятся, когда покупатели примут поручения.</p>;
  return (
    <div className="scroll-x">
      <table>
        <thead>
          <tr><th>Дата</th><th>Покупатель</th><th>Состав</th><th className="r">Сумма</th><th className="r">Статус</th></tr>
        </thead>
        <tbody>
          {orders.map((o) => {
            const [label, kind] = ORDER_STATUS[o.status] ?? [o.status, 'muted'];
            return (
              <tr key={o.id}>
                <td className="num nowrap">{date(o.scheduledFor)}</td>
                <td><b>{o.buyerName}</b></td>
                <td className="small">{o.itemsText}</td>
                <td className="num r nowrap">{rub(o.total)}</td>
                <td className="r"><Tag kind={kind}>{label}</Tag></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Revenue from mandates, cumulative: sparse orders read as a clear climb, not three thin bars. */
function ForecastChart({ data }: { data: Dashboard['forecast'] }) {
  let sum = 0;
  const rows = data.map((f) => {
    sum += f.revenue;
    return { day: date(f.date), cum: sum / 100, today: f.revenue / 100, orders: f.orders };
  });
  return (
    <div className="chart" role="img" aria-label={`Выручка по поручениям за 30 дней нарастающим итогом: ${rub(sum)}`}>
      <ResponsiveContainer>
        <AreaChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--line)" />
          <XAxis dataKey="day" tick={{ fill: 'var(--muted)', fontSize: 12 }} tickLine={false} axisLine={false} interval={6} />
          <YAxis
            tick={{ fill: 'var(--muted)', fontSize: 12 }}
            tickLine={false}
            axisLine={false}
            width={72}
            tickFormatter={(v: number) => (v >= 1000 ? `${Math.round(v / 1000)}\u00a0тыс\u00a0₽` : `${v}\u00a0₽`)}
          />
          <Tooltip
            contentStyle={{ background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 10, color: 'var(--text)', fontFamily: 'var(--font)', fontSize: 13 }}
            formatter={(v: number, _n, item) => {
              const p = item.payload as { today: number; orders: number } | undefined;
              return [p && p.orders ? `${rub(v * 100)} · сегодня +${rub(p.today * 100)}` : rub(v * 100), 'Нарастающим итогом'];
            }}
            cursor={{ stroke: 'var(--line-strong)' }}
          />
          <Area type="stepAfter" dataKey="cum" stroke="var(--primary)" strokeWidth={2} fill="var(--primary)" fillOpacity={0.08} isAnimationActive={false} activeDot={{ r: 4, strokeWidth: 2, stroke: 'var(--surface)' }} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Demo cabinet shows one of the two seeded shops: `/shop/demo?shop=rodnik`. */
function demoShop(): 'hvost' | 'rodnik' {
  return new URLSearchParams(location.search).get('shop') === 'rodnik' ? 'rodnik' : 'hvost';
}
