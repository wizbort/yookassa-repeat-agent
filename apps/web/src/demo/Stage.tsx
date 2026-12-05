import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { rub } from '../format';
import { Icon, Link, Logo, Tag } from '../ui';
import { SCENES, type ChatItem, type LogItem, type Scene, type ShopPane } from './scenes';
import './stage.css';

const AUTOPLAY_MS = 7000;
const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);

/** `/demo` — the jury stage: buyer chat, shop panel and «Под капотом», driven by «Дальше». */
export default function Stage() {
  const [i, setI] = useState(() => {
    const n = Number(new URLSearchParams(location.search).get('step'));
    return n >= 1 && n <= SCENES.length ? n - 1 : 0;
  });
  const [auto, setAuto] = useState(false);
  const scene = SCENES[i];
  const before = i > 0 ? SCENES[i - 1] : null;
  const last = i === SCENES.length - 1;

  const go = (n: number) => {
    setI(Math.max(0, Math.min(SCENES.length - 1, n)));
  };
  const next = () => (last ? go(0) : go(i + 1));

  useEffect(() => {
    history.replaceState(null, '', `/demo?step=${i + 1}`);
  }, [i]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea')) return;
      if (e.key === ' ' && t.closest('button, a')) return; // the focused control handles Space itself
      if (e.key === 'ArrowRight' || e.key === ' ') {
        e.preventDefault();
        next();
      } else if (e.key === 'ArrowLeft') go(i - 1);
      else if (/^[1-6]$/.test(e.key)) go(Number(e.key) - 1);
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  });

  useEffect(() => {
    if (!auto) return;
    if (last) return setAuto(false);
    const t = setTimeout(() => go(i + 1), AUTOPLAY_MS);
    return () => clearTimeout(t);
  }, [auto, i]);

  return (
    <div className="stage">
      <header className="stage-top">
        <Logo />
        <p className="stage-headline">Регуляр — повторные заказы в одно «да» для магазинов ЮKassa</p>
        <div className="stage-controls">
          <label className="switch">
            <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
            <span aria-hidden />
            Автопоказ
          </label>
          <button className="btn secondary sm" onClick={() => go(i - 1)} disabled={i === 0} aria-label="Назад">
            <Icon name="arrowLeft" />
          </button>
          <button className="btn" onClick={next}>
            {last ? 'Сначала' : 'Дальше →'}
          </button>
        </div>
      </header>

      <nav className="stepper" aria-label="Сцены демо">
        {SCENES.map((s, n) => (
          <button key={s.short} className={n === i ? 'on' : n < i ? 'done' : ''} onClick={() => go(n)} aria-current={n === i ? 'step' : undefined}>
            <b>{n < i ? <Icon name="check" size={14} /> : n + 1}</b>
            <span>{s.short}</span>
          </button>
        ))}
      </nav>

      <p className="stage-caption" key={i}>
        <strong>{scene.title}.</strong> {scene.caption}
      </p>

      <main className="stage-grid">
        <Phone chat={scene.chat} before={before?.chat ?? []} press={scene.press} onPress={next} />
        <ShopPanel pane={scene.shop} before={before?.shop ?? null} />
        <Hood scenes={SCENES.slice(0, i + 1)} />
      </main>

      <div className="stage-mobile-next">
        <button className="btn block" onClick={next}>
          {last ? 'Сначала' : `Дальше: ${SCENES[i + 1].short}`}
        </button>
      </div>
    </div>
  );
}

function Phone({ chat, before, press, onPress }: { chat: ChatItem[]; before: ChatItem[]; press?: string; onPress: () => void }) {
  const old = new Set(before.map((c) => c.id));
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = body.current.scrollHeight;
  }, [chat]);
  return (
    <section className="phone" aria-label="Чат покупателя в Telegram">
      <div className="phone-head">
        <img src="/bot-avatar.svg" alt="" width={36} height={36} />
        <div>
          <b>Регуляр</b>
          <span>бот · Анна</span>
        </div>
      </div>
      <div className="phone-body" ref={body}>
        {chat.map((c) => {
          const fresh = !old.has(c.id) ? 'rise' : '';
          if (c.kind === 'note') return <div key={c.id} className={`chat-note ${fresh}`}>{c.text}</div>;
          if (c.kind === 'me') return <div key={c.id} className={`bubble me ${fresh}`}>{c.text}</div>;
          return (
            <div key={c.id} className={`bot-msg ${fresh}`}>
              <div className="bubble bot">{c.text}</div>
              {c.buttons && (
                <div className="kbd">
                  {c.buttons.map((row, r) => (
                    <div key={r} className="kbd-row">
                      {row.map((b) => {
                        const live = b === press && b === c.pressed;
                        return (
                          <button key={b} className={live ? 'live' : ''} tabIndex={live ? 0 : -1} onClick={live ? onPress : undefined} aria-disabled={!live}>
                            {b}
                          </button>
                        );
                      })}
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div className="phone-input" aria-hidden>
        Сообщение
        <Icon name="send" size={16} />
      </div>
    </section>
  );
}

function ShopPanel({ pane, before }: { pane: ShopPane; before: ShopPane | null }) {
  const same = before?.shop === pane.shop;
  const changed = (a: unknown, b: unknown) => (same && JSON.stringify(a) !== JSON.stringify(b) ? 'changed' : '');
  const prevRows = new Map((same ? before!.orders : []).map((o) => [o.id, o]));
  return (
    <section className="shop" aria-label="Кабинет магазина">
      <div className="shop-head">
        <div>
          <span className="muted small">Кабинет магазина</span>
          <h2 key={pane.shop} className={before && !same ? 'changed' : ''}>
            {pane.name}
          </h2>
        </div>
        <span className="muted small shop-note">{pane.note}</span>
      </div>

      <div className="kpis">
        <Kpi label="Покупателей с поручением" value={String(pane.kpi.mandates)} cls={changed(pane.kpi.mandates, before?.kpi.mandates)} />
        <Kpi label="Выручка по поручениям, 30 дней" value={rub(sum(pane.forecast))} cls={changed(sum(pane.forecast), before && sum(before.forecast))} />
        <Kpi label="Ждут подтверждения наличия" value={String(pane.kpi.waiting)} cls={changed(pane.kpi.waiting, before?.kpi.waiting)} />
      </div>

      {pane.connect ? (
        <Connected pane={pane} />
      ) : (
        <div className="shop-cols">
          <div className="shop-block">
            <h3>
              Прогноз выручки по дням
            </h3>
            <Bars data={pane.forecast} prev={same ? before!.forecast : null} />
            <div className="bars-axis muted small">
              <span>сегодня</span>
              <span>через 30 дней</span>
            </div>
          </div>
          <div className="shop-block">
            <h3>Ближайшие заказы по поручениям</h3>
            <table>
              <tbody>
                {pane.orders.map((o) => (
                  <tr key={o.id} className={same && JSON.stringify(prevRows.get(o.id)) !== JSON.stringify(o) ? 'changed' : ''}>
                    <td>
                      <b>{o.buyer}</b>
                      <div className="muted small">{o.items}</div>
                    </td>
                    <td className="num nowrap">{o.date}</td>
                    <td className="num nowrap r">{rub(o.total)}</td>
                    <td className="r">
                      <Tag kind={o.status.kind}>{o.status.label}</Tag>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {pane.stock && (
              <p className={`stock ${changed(pane.stock, before?.stock) || (same && !before?.stock ? 'changed' : '')}`}>
                <Icon name="box" size={16} /> {pane.stock.text}
              </p>
            )}
          </div>
          <div className="shop-block wide">
            <h3>Что понадобится на складе за 30 дней</h3>
            <table>
              <thead>
                <tr><th>Товар</th><th className="r">Нужно</th><th className="r">На складе</th><th /></tr>
              </thead>
              <tbody>
                {pane.demand.map((d) => (
                  <tr key={d.title}>
                    <td>{d.title}</td>
                    <td className="num r">{d.need}</td>
                    <td className="num r">{d.stock}</td>
                    <td className="r">{d.short && <Tag kind="warn">{d.short}</Tag>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}

function Kpi({ label, value, cls }: { label: string; value: string; cls: string }) {
  return (
    <div className={`kpi ${cls}`}>
      <span>{label}</span>
      <b className="num">{value}</b>
    </div>
  );
}

function Connected({ pane }: { pane: ShopPane }) {
  const c = pane.connect!;
  return (
    <div className="shop-cols connect rise" key={pane.shop}>
      <div className="shop-block">
        <h3>Прайс → витрина</h3>
        <p className="muted small" style={{ marginBottom: 10 }}>
          Загружен как есть. Товаров на витрине: <b className="num">{c.products}</b>. Подключение заняло <b className="num">{c.seconds} с</b>.
        </p>
        <table>
          <thead>
            <tr><th>В прайсе</th><th>На витрине</th><th className="r">Цена</th></tr>
          </thead>
          <tbody>
            {c.sample.map(([raw, clean, price]) => (
              <tr key={raw}>
                <td className="muted">{raw}</td>
                <td>{clean}</td>
                <td className="num r nowrap">{price}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="shop-block">
        <h3>Ссылка-приглашение</h3>
        <p className="invite num">{c.invite}</p>
        <p className="muted small">Магазин рассылает её в чате, SMS или QR на чеке. Покупатель видит только магазины, которые его пригласили.</p>
        <h3 style={{ marginTop: 16 }}>Предупреждения ИИ</h3>
        <ul className="warns">
          {c.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** 30 daily bars, one series: the title names it, a <title> per bar gives the exact value. */
function Bars({ data, prev }: { data: number[]; prev: number[] | null }) {
  const max = Math.max(...data, 1);
  const w = 100 / data.length;
  return (
    <svg className="bars" viewBox="0 0 100 40" preserveAspectRatio="none" role="img" aria-label={`Прогноз выручки на 30 дней: всего ${rub(data.reduce((a, b) => a + b, 0))}`}>
      <line x1="0" y1="39.75" x2="100" y2="39.75" className="axis" />
      {data.map((v, d) => {
        const h = (v / max) * 36;
        const hot = prev && prev[d] !== v;
        return (
          <rect key={d} x={d * w + w * 0.18} width={w * 0.64} y={39.5 - h} height={h} rx={0.6} className={hot ? 'hot' : ''}>
            <title>{`День ${d + 1}: ${rub(v)}`}</title>
          </rect>
        );
      })}
    </svg>
  );
}

const WHO: Record<LogItem['who'], { label: string; kind: 'ok' | 'violet' | 'sim' }> = {
  mcp: { label: 'MCP ЮKassa', kind: 'ok' },
  agent: { label: 'Агент', kind: 'violet' },
  sim: { label: 'Симуляция', kind: 'sim' },
};

function Hood({ scenes }: { scenes: Scene[] }) {
  const current = new Set(scenes[scenes.length - 1].log.map((l) => l.id));
  const items = scenes.flatMap((s) => s.log).reverse();
  return (
    <aside className="hood" aria-label="Под капотом">
      <div className="hood-head">
        <h2>Под капотом</h2>
        <Link to="/demo/live" className="small">Живой журнал сервера</Link>
      </div>
      <ol>
        {items.map((l) => (
          <li key={l.id} className={current.has(l.id) ? 'now rise' : ''}>
            <div className="hood-row">
              <Tag kind={WHO[l.who].kind}>{WHO[l.who].label}</Tag>
              {l.status && <Tag kind={l.status.kind}>{l.status.label}</Tag>}
              {l.receipt && <Tag kind={l.receipt.kind} icon="receipt">{l.receipt.label}</Tag>}
            </div>
            <p>{l.title}</p>
            {l.tool && (
              <code>
                {l.tool}
                <span>({l.args})</span>
              </code>
            )}
          </li>
        ))}
      </ol>
      <p className="hood-foot small muted">
        Сцена — запись сценария. Те же вызовы MCP сервер делает в тестовом магазине ЮKassa; время, склад и доставка — симуляция.
      </p>
    </aside>
  );
}
