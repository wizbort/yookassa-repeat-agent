import { useEffect, useRef, useState } from 'react';
import { withDemoFallback, type Api, type DemoEvent, type DemoMetrics, type DemoTimeline } from '../api';
import { date, dateTime } from '../format';
import { Badge, Link, Logo } from '../ui';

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

export default function Demo() {
  const [timeline, setTimeline] = useState<DemoTimeline | null>(null);
  const [metrics, setMetrics] = useState<DemoMetrics | null>(null);
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [connectSec, setConnectSec] = useState<number | null>(null);
  const seen = useRef<Set<string> | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(new Set());

  function apply(t: DemoTimeline, isOffline: boolean) {
    const ids = new Set(t.events.map((e) => e.id));
    if (seen.current) setFresh(new Set([...ids].filter((id) => !seen.current!.has(id))));
    seen.current = ids;
    setTimeline(t);
    setOffline(isOffline);
    withDemoFallback((a) => a.demoMetrics()).then((r) => setMetrics(r.data));
  }

  async function call(label: string, fn: (a: Api) => Promise<DemoTimeline>) {
    setBusy(label);
    const r = await withDemoFallback(fn);
    apply(r.data, r.offline);
    setBusy(null);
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
  const nextStep = STEPS.findIndex((_, i) => i !== 5 && byStep(i + 1).length === 0) + 1;

  return (
    <div className="page wide">
      <div className="topbar">
        <Logo />
        <div className="row small">
          <Badge kind="real">● реально: MCP ЮKassa, платежи, чеки, возвраты</Badge>
          <Badge kind="sim">○ симуляция: время, доставка</Badge>
        </div>
      </div>

      {offline && (
        <div className="card small" role="status" style={{ borderColor: 'var(--warn)' }}>
          Сервер демо недоступен — показываем сохранённую копию сценария с примерными данными. Живые вызовы MCP ЮKassa идут, когда сервер работает.
        </div>
      )}

      <div className="hero">
        <h1>Регуляр: повторные заказы в одно «да»</h1>
        <p className="hint">
          Готовый сервис для магазинов на ЮKassa (трек 2). Агент сам замечает повторный спрос, предлагает поручение с бюджетом, за 3 дня спрашивает
          «как запасы?» и после «Подтверждаю» списывает по сохранённому способу оплаты с чеком — через MCP ЮKassa.
        </p>
        <div className="row">
          <Link to="/s/hvost" className="btn">Витрина покупателя</Link>
          <Link to="/shop/shop_hvost" className="btn ghost">Кабинет магазина</Link>
        </div>
      </div>

      <section className="grid two" aria-label="Было и стало">
        <div className="card">
          <h2>Было: повторная покупка</h2>
          <div className="compare">
            <div><div className="big">5</div><span className="hint">шагов чекаута</span></div>
            <div><div className="big">11</div><span className="hint">полей формы</span></div>
          </div>
          <p className="hint small" style={{ marginTop: 8 }}>
            Средний чекаут по Baymard Institute — и так каждый раз. Повтор держится на памяти покупателя: забыл — ушёл на маркетплейс.
          </p>
        </div>
        <div className="card accent">
          <h2>Стало: одно касание</h2>
          <div className="compare">
            <div><div className="big">1</div><span className="hint">касание «Подтверждаю»</span></div>
            <div><div className="big">0</div><span className="hint">полей и подсчётов</span></div>
          </div>
          <p className="hint small" style={{ marginTop: 8 }}>Без ответа ничего не списываем. Бюджет на заказ и на месяц включён по умолчанию.</p>
        </div>
      </section>

      {metrics && (
        <div className="kpis">
          <div className="kpi"><span className="hint small">Вызовов MCP ЮKassa</span><b>{metrics.mcpCalls}</b></div>
          <div className="kpi"><span className="hint small">Платежей</span><b>{metrics.payments}</b></div>
          <div className="kpi"><span className="hint small">Чеков 54-ФЗ</span><b>{metrics.receipts}</b></div>
          <div className="kpi"><span className="hint small">Магазинов подключено</span><b>{metrics.shops}</b></div>
        </div>
      )}

      <div className="card" style={{ position: 'sticky', top: 8, zIndex: 5 }}>
        <div className="spread" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <div>
            <span className="hint small">Время демо</span>{' '}
            <b>{timeline ? date(timeline.now) : '…'}</b> <Badge kind="sim">симуляция</Badge>
            {nextStep > 0 && <div className="hint small">Дальше: {STEPS[nextStep - 1][0]}</div>}
          </div>
          <div className="row">
            <button className="btn" disabled={!!busy || nextStep === 0} onClick={() => call('advance', (a) => a.demoSimulate({ action: 'advance', days: 7 }))}>
              {busy === 'advance' ? 'Перематываем…' : 'Перемотать время ⏩'}
            </button>
            <button className="btn ghost" disabled={!!busy} onClick={() => call('reset', (a) => a.demoSimulate({ action: 'reset' }))}>Сначала</button>
          </div>
        </div>
      </div>

      {STEPS.map(([title, what], i) => {
        const n = i + 1;
        const events = byStep(n);
        return (
          <section key={n} className={`card ${events.length ? '' : 'pending'}`} aria-label={`Шаг ${n}`} style={events.length ? undefined : { opacity: 0.65 }}>
            <div className="spread">
              <h2>{n}. {title}</h2>
              {events.length ? <Badge kind="ok">✓ выполнено</Badge> : <Badge kind="muted">впереди</Badge>}
            </div>
            <p className="hint small">{what}</p>

            {n === 6 && (
              <div className="row" style={{ margin: '8px 0 12px' }}>
                <button className="btn" disabled={!!busy || events.length > 0} onClick={connectSecond}>
                  {busy === 'second' ? 'Подключаем…' : 'Подключить «Родник 19»'}
                </button>
                <Link to="/shop/new?preset=water" className="btn ghost">Пройти подключение самому</Link>
                {connectSec !== null && <Badge kind="ok">готово за {connectSec} с</Badge>}
              </div>
            )}

            {events.length > 0 && (
              <ul className="timeline">
                {events.map((e) => (
                  <li key={e.id} className={`${e.real ? 'real' : ''} ${fresh.has(e.id) ? 'fresh' : ''}`}>
                    <div className="row" style={{ justifyContent: 'space-between' }}>
                      <span>{e.title}</span>
                      {e.real ? <Badge kind="real">реально</Badge> : <Badge kind="sim">симуляция</Badge>}
                    </div>
                    <div className="hint small">{dateTime(e.at)} · {ACTOR[e.actor]}</div>
                    {e.detail && <div className="hint small">{e.detail}</div>}
                    {e.mcp && (
                      <div className="mcp">
                        <b>{e.mcp.tool}</b>({e.mcp.args}) → {e.mcp.status}
                        {e.mcp.receiptStatus && <> · чек: {e.mcp.receiptStatus}</>}
                        {e.mcp.id && <span className="hint"> · {e.mcp.id}</span>}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}

      <section className="card">
        <h2>Что здесь настоящее</h2>
        <ul className="small">
          <li><b>Реально:</b> вызовы MCP ЮKassa (create_payment, create_invoice, create_refund, get_receipts…), тестовые платежи и чеки в тестовом магазине, ИИ-разбор прайса и ответов.</li>
          <li><b>Симуляция:</b> ход времени (кнопка «Перемотать»), передача заказа в доставку магазина, склад (заглушка МойСклад), тестовые покупатели.</li>
          <li>Решения о деньгах (интервалы, бюджеты, суммы) принимает код, а не ИИ: агент не может списать больше поручения и не может придумать сумму.</li>
        </ul>
      </section>
    </div>
  );
}
