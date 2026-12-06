import { useEffect, useRef, useState } from 'react';
import { ApiError, withDemoFallback, type Api, type DemoBuyer, type DemoEvent, type DemoMetrics, type DemoTimeline } from '../api';
import { date, dateTime } from '../format';
import { Link, Logo, Tag } from '../ui';
import './live.css';

const COOLDOWN_S = 60; // server rate limit for POST /api/demo/simulate

const STEPS: [title: string, what: string][] = [
  ['Магазин подключается', 'Токен ЮKassa + прайс как есть → ИИ собрал витрину, ссылка-приглашение и QR готовы.'],
  ['Две покупки → агент сам предлагает поручение', 'После второй покупки того же товара код считает расход, ИИ объясняет интервал и бюджет.'],
  ['Напоминание за 3 дня → «Раньше»', 'Ответ покупателя меняет расчёт расхода: интервал пересчитан.'],
  ['«Подтверждаю» → списание и чек', 'Наличие подтверждено, повторное списание по сохранённому способу оплаты, чек 54-ФЗ.'],
  ['Сложные случаи', 'Сверх бюджета → ссылка на оплату; нет товара → замена с новой датой; отказ карты → повтор; отмена → возврат с чеком.'],
  ['Второй магазин за 30 секунд', 'Другая ниша (вода 19 л) — тот же продукт без разработки.'],
  ['Прогноз для магазина', 'Поручения известны заранее → спрос и выручка на 30 дней, подсказка по закупке.'],
];

const ACTOR: Record<DemoEvent['actor'], string> = { agent: 'агент', buyer: 'покупатель', shop: 'магазин', system: 'система' };

/** `/demo/live` — the server's real timeline: what the agent did and which MCP calls it made. */
export default function Demo() {
  const [timeline, setTimeline] = useState<DemoTimeline | null>(null);
  const [metrics, setMetrics] = useState<DemoMetrics | null>(null);
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [connectSec, setConnectSec] = useState<number | null>(null);
  const seen = useRef<Set<string> | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [notice, setNotice] = useState<string | null>(null);
  const cooldown = Math.max(0, Math.ceil((cooldownUntil - now) / 1000));
  useEffect(() => {
    if (!cooldown) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [cooldown > 0]);

  function apply(t: DemoTimeline, isOffline: boolean) {
    const ids = new Set(t.events.map((e) => e.id));
    if (seen.current) setFresh(new Set([...ids].filter((id) => !seen.current!.has(id))));
    seen.current = ids;
    setTimeline(t);
    setOffline(isOffline);
    withDemoFallback((a) => a.demoMetrics()).then((r) => setMetrics(r.data));
  }

  /** POST /api/demo/simulate is rate-limited (1/min): show the wait instead of failing. */
  async function call(label: string, fn: (a: Api) => Promise<DemoTimeline>) {
    setBusy(label);
    setNotice(null);
    try {
      const r = await withDemoFallback(fn);
      apply(r.data, r.offline);
      if (!r.offline) setCooldownUntil(Date.now() + COOLDOWN_S * 1000);
    } catch (e) {
      if (e instanceof ApiError && e.status === 429) {
        setCooldownUntil(Date.now() + (e.retryAfter ?? COOLDOWN_S) * 1000);
        setNotice('Перемотку можно нажимать раз в минуту — она общая для всех зрителей демо.');
      } else setNotice((e as Error).message);
    } finally {
      setNow(Date.now());
      setBusy(null);
    }
  }

  useEffect(() => {
    const load = () => withDemoFallback((a) => a.demoTimeline()).then((r) => apply(r.data, r.offline));
    load();
    const t = setInterval(() => document.visibilityState === 'visible' && load(), 5000);
    return () => clearInterval(t);
  }, []);

  async function connectSecond() {
    const started = performance.now();
    await call('second', (a) => a.demoSimulate({ action: 'connect_second_shop' }));
    setConnectSec(Math.max(1, Math.round((performance.now() - started) / 1000)));
  }

  const byStep = (n: number) => timeline?.events.filter((e) => e.step === n) ?? [];
  // Steps before the latest one with events count as done (e.g. a seeded shop logs no step-1 event).
  const latest = Math.max(0, ...(timeline?.events.filter((e) => e.step !== 6).map((e) => e.step) ?? []));
  const isDone = (n: number) => byStep(n).length > 0 || (n !== 6 && n < latest);
  const nextStep = STEPS.findIndex((_, i) => i !== 5 && !isDone(i + 1)) + 1;

  return (
    <div className="live">
      <header className="live-top">
        <Logo />
        <Link to="/demo" className="btn secondary sm">К сцене демо</Link>
      </header>
      <h1>Живой журнал сервера</h1>
      <p className="muted live-lead">
        Что агент сделал на самом деле и какие вызовы MCP ЮKassa отправил в тестовый магазин. Зелёное — реальные вызовы, серое — симуляция времени,
        склада и доставки.
      </p>

      {offline && (
        <p className="live-offline small" role="status">
          Сервер демо недоступен — показана сохранённая копия сценария с примерными данными.
        </p>
      )}

      <DemoBuyers />

      {metrics && (
        <div className="live-metrics">
          <div><b className="num">{metrics.realMcpCalls ?? metrics.mcpCalls}</b><span>вызовов MCP ЮKassa</span></div>
          <div><b className="num">{metrics.payments}</b><span>платежей</span></div>
          <div><b className="num">{metrics.receipts}</b><span>чеков 54-ФЗ</span></div>
          <div><b className="num">{metrics.shops}</b><span>магазинов</span></div>
        </div>
      )}

      <div className="live-clock">
        <div>
          <span className="muted small">Время демо</span> <b>{timeline ? date(timeline.now) : '…'}</b> <Tag kind="sim">симуляция</Tag>
          {nextStep > 0 && <div className="muted small">Дальше: {STEPS[nextStep - 1][0]}</div>}
        </div>
        <div className="row">
          <button className="btn sm" disabled={!!busy || nextStep === 0 || cooldown > 0} onClick={() => call('advance', (a) => a.demoSimulate({ action: 'advance', days: 7 }))}>
            {busy === 'advance' ? 'Перематываем…' : cooldown > 0 ? `Перемотать через ${cooldown} с` : 'Перемотать на неделю'}
          </button>
          <button className="btn sm secondary" disabled={!!busy || cooldown > 0} onClick={() => call('reset', (a) => a.demoSimulate({ action: 'reset' }))}>
            Сначала
          </button>
        </div>
        {notice && <p className="muted small" role="status">{notice}</p>}
      </div>

      <ol className="live-steps">
        {STEPS.map(([title, what], i) => {
          const n = i + 1;
          const events = byStep(n);
          return (
            <li key={n} className={isDone(n) ? 'done' : ''} aria-label={`Шаг ${n}`}>
              <div className="spread">
                <h2>
                  <span className="num">{n}.</span> {title}
                </h2>
                {isDone(n) ? <Tag kind="ok" icon="check">выполнено</Tag> : <Tag>впереди</Tag>}
              </div>
              <p className="muted small">{what}</p>
              {n === 6 && (
                <div className="row" style={{ marginTop: 10 }}>
                  <button className="btn sm" disabled={!!busy || events.length > 0 || cooldown > 0} onClick={connectSecond}>
                    {busy === 'second' ? 'Подключаем…' : 'Подключить «Родник 19»'}
                  </button>
                  <Link to="/shop/new?preset=water" className="btn sm ghost">Пройти подключение самому</Link>
                  {connectSec !== null && <Tag kind="ok">готово за {connectSec} с</Tag>}
                </div>
              )}
              {events.length > 0 && (
                <ul className="live-events">
                  {events.map((e) => (
                    <li key={e.id} className={fresh.has(e.id) ? 'rise' : ''}>
                      <div className="spread">
                        <span>{e.title}</span>
                        {e.real ? <Tag kind="ok">реально</Tag> : <Tag kind="sim">симуляция</Tag>}
                      </div>
                      <span className="muted small">{dateTime(e.at)} · {ACTOR[e.actor]}</span>
                      {e.detail && <p className="muted small">{e.detail}</p>}
                      {e.mcp && (
                        <code>
                          {e.mcp.tool}
                          <span>({e.mcp.args})</span> → {e.mcp.status}
                          {e.mcp.receiptStatus && <> · чек: {e.mcp.receiptStatus}</>}
                        </code>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** One-click entry into the web storefront as a seeded buyer (signed link, no Telegram needed). */
function DemoBuyers() {
  const [buyers, setBuyers] = useState<DemoBuyer[]>([]);
  useEffect(() => {
    withDemoFallback((a) => a.demoBuyers()).then((r) => setBuyers(r.data), () => setBuyers([]));
  }, []);
  if (!buyers.length) return null;
  return (
    <section className="live-buyers" aria-label="Открыть как покупатель">
      <span className="small"><b>Открыть витрину как покупатель:</b></span>
      {buyers.map((b) => (
        <a key={b.link} href={b.link} className="btn sm secondary">
          {b.name} · {b.shop}
        </a>
      ))}
    </section>
  );
}
