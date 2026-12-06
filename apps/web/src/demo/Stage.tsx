import { useEffect, useState } from "react";
import { rub, typo } from "../format";
import { Icon, Link, Logo, Tag, Ticker } from "../ui";
import {
  SCENES,
  type Focus,
  type Kpis,
  type LogItem,
  type Msg,
  type OrderRow,
  type Scene,
} from "./scenes";
import "./stage.css";

const AUTOPLAY_MS = 8000;
const money = (k: number) => rub(Math.round(k / 100) * 100);

/** `/demo` — the jury stage: buyer chat, shop panel and «Под капотом», driven by «Дальше». */
export default function Stage() {
  const [i, setI] = useState(() => {
    const n = Number(new URLSearchParams(location.search).get("step"));
    return n >= 1 && n <= SCENES.length ? n - 1 : 0;
  });
  const [auto, setAuto] = useState(false);
  const scene = SCENES[i];
  const before = i > 0 ? SCENES[i - 1] : null;
  const last = i === SCENES.length - 1;
  const go = (n: number) => setI(Math.max(0, Math.min(SCENES.length - 1, n)));
  const next = () => (last ? go(0) : go(i + 1));

  useEffect(() => {
    history.replaceState(null, "", `/demo?step=${i + 1}`);
  }, [i]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea") || e.metaKey || e.ctrlKey || e.altKey)
        return;
      if (e.key === " " && t.closest("button, a")) return; // the focused control handles Space itself
      if (e.key === "ArrowRight" || e.key === " ") {
        e.preventDefault();
        next();
      } else if (e.key === "ArrowLeft") go(i - 1);
      else if (/^[1-6]$/.test(e.key)) go(Number(e.key) - 1);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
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
        <p className="stage-headline">
          {typo("Повторные заказы в одно «да» для магазинов ЮKassa")}
        </p>
        <div className="stage-controls">
          <label className="switch">
            <input
              type="checkbox"
              role="switch"
              checked={auto}
              onChange={(e) => setAuto(e.target.checked)}
            />
            <span aria-hidden />
            Автопоказ
          </label>
          <button
            className="btn secondary icon"
            onClick={() => go(i - 1)}
            disabled={i === 0}
            aria-label="Предыдущий шаг"
          >
            <Icon name="arrowLeft" />
          </button>
          <button className="btn" onClick={next}>
            {last ? "Сначала" : "Дальше →"}
          </button>
        </div>
      </header>

      <nav className="stepper" aria-label="Шаги демо">
        {SCENES.map((s, n) => (
          <button
            key={s.short}
            className={n === i ? "on" : n < i ? "done" : ""}
            onClick={() => go(n)}
            aria-current={n === i ? "step" : undefined}
          >
            <i aria-hidden>
              {auto && n === i && (
                <b style={{ animationDuration: `${AUTOPLAY_MS}ms` }} />
              )}
            </i>
            <span>
              <span className="num">{n + 1}</span> {s.short}
            </span>
          </button>
        ))}
      </nav>

      <main className="stage-grid">
        <div className="phone-col">
          <p className="pane-label">Покупатель Анна, Telegram</p>
          <Phone chat={scene.chat} before={before?.chat ?? []} onTap={next} />
        </div>
        <Center scene={scene} before={before} index={i} />
        <Hood index={i} />
      </main>

      <div className="stage-mobile-next">
        <button className="btn block" onClick={next}>
          {last ? "Сначала" : `Дальше: ${SCENES[i + 1].short}`}
        </button>
      </div>
    </div>
  );
}

/* ---------------- phone ---------------- */

function Phone({
  chat,
  before,
  onTap,
}: {
  chat: Msg[];
  before: Msg[];
  onTap: () => void;
}) {
  const old = new Set(before.map((c) => c.id));
  const lastIdx = chat.length - 1;
  return (
    <section className="phone" aria-label="Чат с ботом Регуляр">
      <div className="phone-head">
        <Icon name="arrowLeft" size={20} />
        <img src="/bot-avatar.svg" alt="" width={36} height={36} />
        <div>
          <b>Регуляр</b>
          <span>бот</span>
        </div>
      </div>
      {/* column-reverse keeps the scroll anchored to the newest message without JS */}
      <div className="phone-body">
        <div className="phone-thread">
          {chat.map((c, idx) => {
            const fresh = old.has(c.id) ? "" : "rise";
            if (c.kind === "day")
              return (
                <div key={c.id} className={`tg-day ${fresh}`}>
                  {c.text}
                </div>
              );
            if (c.kind === "me")
              return (
                <div key={c.id} className={`tg-msg out ${fresh}`}>
                  {c.text}
                  <time>{c.time}</time>
                </div>
              );
            // Only the newest message keeps its keyboard: answered ones collapse, as after a tap in Telegram.
            const keys = idx === lastIdx ? c.buttons : undefined;
            return (
              <div key={c.id} className={`tg-group ${fresh}`}>
                <div className="tg-msg in">
                  {typo(c.text)}
                  <time>{c.time}</time>
                </div>
                {keys && (
                  <div className="tg-kbd">
                    {keys.map((row, r) => (
                      <div key={r}>
                        {row.map((b) => {
                          const live = b === c.tap;
                          return (
                            <button
                              key={b}
                              className={live ? "live" : ""}
                              tabIndex={live ? 0 : -1}
                              onClick={live ? onTap : undefined}
                              aria-disabled={!live}
                            >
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
      </div>
      <div className="phone-input" aria-hidden>
        <span>Сообщение</span>
        <Icon name="send" size={18} />
      </div>
    </section>
  );
}

/* ---------------- shop panel ---------------- */

function Center({
  scene,
  before,
  index,
}: {
  scene: Scene;
  before: Scene | null;
  index: number;
}) {
  return (
    <section className="center" aria-label="Кабинет магазина">
      <div className="center-head">
        <span className="pane-label">
          Шаг {index + 1} из {SCENES.length} · кабинет «{scene.shop.name}»
        </span>
        <h1 key={`t${index}`} className="fade">
          {typo(scene.title)}
        </h1>
        <p key={`c${index}`} className="fade">
          {typo(scene.caption)}
        </p>
      </div>
      {scene.kpis && (
        <KpiStrip
          kpis={scene.kpis}
          prev={before?.shop.key === scene.shop.key ? before.kpis : undefined}
        />
      )}
      <div key={index} className="focus fade">
        <FocusView focus={scene.focus} />
      </div>
    </section>
  );
}

function KpiStrip({ kpis, prev }: { kpis: Kpis; prev?: Kpis }) {
  const items: [string, number, (n: number) => string, number | undefined][] = [
    ["Регулярный спрос", kpis.regular, String, prev?.regular],
    ["С поручением", kpis.mandates, String, prev?.mandates],
    ["Выручка за 30 дней", kpis.revenue30, money, prev?.revenue30],
  ];
  return (
    <div className="kpis">
      {items.map(([label, value, fmt, was]) => (
        <div key={label} className="kpi">
          {was !== undefined && was !== value && (
            <i className="ring" key={value} aria-hidden />
          )}
          <span>{label}</span>
          <b>
            <Ticker value={value} format={fmt} />
          </b>
          {was !== undefined && was !== value && (
            <small className="delta">было {fmt(was)}</small>
          )}
        </div>
      ))}
    </div>
  );
}

function FocusView({ focus: f }: { focus: Focus }) {
  if (f.kind === "connect")
    return (
      <div className="cols wide-left">
        <div>
          <h2>Прайс → витрина</h2>
          <table className="tbl">
            <thead>
              <tr>
                <th>В прайсе</th>
                <th>На витрине</th>
                <th className="r">Цена</th>
              </tr>
            </thead>
            <tbody>
              {f.rows.map(([raw, clean, price]) => (
                <tr key={raw}>
                  <td className="raw">{raw}</td>
                  <td>{typo(clean)}</td>
                  <td className="r num nowrap">{typo(price)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="note">
            {typo(
              `И ещё ${f.products - f.rows.length} ${f.products - f.rows.length === 1 ? "товар" : "товаров"} — фасовка и данные для чека заполнены`,
            )}
          </p>
        </div>
        <div className="facts">
          <div>
            <b className="big num">{f.seconds}&nbsp;с</b>
            <span>заняло подключение</span>
          </div>
          <div>
            <b className="big num">{f.history.buyers}</b>
            <span>
              {typo(
                `покупателя с регулярным спросом — в ${f.history.payments} платежах из ЮKassa`,
              )}
            </span>
          </div>
          <div>
            <span>Ссылка-приглашение</span>
            <code className="invite">{f.invite}</code>
          </div>
        </div>
      </div>
    );

  if (f.kind === "offer")
    return (
      <div className="cols">
        <div>
          <h2>Покупки Анны</h2>
          <ol className="history">
            {f.purchases.map(([d, items], n) => (
              <li key={d} className={n === f.purchases.length - 1 ? "now" : ""}>
                <span className="num">{typo(d)}</span>
                <span>{typo(items)}</span>
              </li>
            ))}
          </ol>
        </div>
        <div>
          <h2>Расчёт агента</h2>
          <dl className="kv">
            {f.calc.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd className="num">{typo(v)}</dd>
              </div>
            ))}
          </dl>
          <p className="note">
            {typo(
              "Интервал и суммы считает код. ИИ пишет объяснение и предлагает поручение — без «Подтверждаю» ничего не списывается.",
            )}
          </p>
        </div>
      </div>
    );

  if (f.kind === "interval")
    return (
      <div>
        <div className="interval">
          <div>
            <span>Интервал</span>
            <b className="num">
              <s>{f.from}</s> <Icon name="arrowRight" size={22} />{" "}
              <em>{f.to}&nbsp;дней</em>
            </b>
          </div>
          <div>
            <span>Доставка</span>
            <b className="num">
              <s>{typo(f.dateFrom)}</s> <Icon name="arrowRight" size={22} />{" "}
              <em>{typo(f.dateTo)}</em>
            </b>
          </div>
        </div>
        <h2>Ближайшие заказы по поручениям</h2>
        <Orders rows={f.orders} hot="o-anna" />
      </div>
    );

  if (f.kind === "charge")
    return (
      <div>
        <h2>Заказ Анны</h2>
        <Orders rows={[f.order]} hot="o-anna" big />
        <ul className="checks two">
          {f.checks.map((c, n) => (
            <li
              key={c}
              style={{ animationDelay: `${120 + n * 90}ms` }}
              className="rise"
            >
              <Icon name="check" size={18} />
              {typo(c)}
            </li>
          ))}
        </ul>
        <div className="proof" aria-label="Было и стало">
          <div>
            <span>Было: повторная покупка вручную</span>
            <b className="num">5&nbsp;шагов и&nbsp;11&nbsp;полей</b>
            <small>{typo("средний чекаут по Baymard Institute, 2024")}</small>
          </div>
          <div className="now">
            <span>Стало с Регуляром</span>
            <b className="num">1&nbsp;касание</b>
            <small>{typo("«Подтверждаю» — и 0 действий после: списание, чек и доставка сами")}</small>
          </div>
        </div>
      </div>
    );

  return (
    <div>
      <div className="cols">
        <div className="case">
          <Tag kind="warn">Нет в наличии</Tag>
          <div className="swap">
            <s>{typo(f.sub.from)}</s>
            <Icon name="arrowDown" size={18} />
            <b>
              {typo(f.sub.to)} · {typo(f.sub.price)}
            </b>
          </div>
          <p className="note">
            {typo(
              `Хватит примерно на 7 недель — следующий заказ ${f.sub.next}.`,
            )}
          </p>
        </div>
        <div className="case">
          <Tag kind="violet">Сверх бюджета</Tag>
          <p className="case-main num">
            <b>{typo(f.invoice.total)}</b> &gt; {typo(f.invoice.budget)}{" "}
            за&nbsp;раз
          </p>
          <p className="note">
            {typo(
              "Сами не списываем: покупатель получает ссылку на оплату и решает сам.",
            )}
          </p>
        </div>
      </div>
      <h2>Заказ Анны</h2>
      <Orders rows={[f.order]} hot="o-anna" big />
    </div>
  );
}

function Orders({
  rows,
  hot,
  big,
}: {
  rows: OrderRow[];
  hot: string;
  big?: boolean;
}) {
  return (
    <ul className={`orders ${big ? "big" : ""}`}>
      {rows.map((o) => (
        <li key={o.id} className={o.id === hot ? "hot" : ""}>
          {o.id === hot && <i className="ring" aria-hidden />}
          <div>
            <b>{o.buyer}</b>
            <span>{typo(o.items)}</span>
          </div>
          <span className="num nowrap">{typo(o.date)}</span>
          <b className="num nowrap">{rub(o.total)}</b>
          <Tag kind={o.tone}>{o.status}</Tag>
        </li>
      ))}
    </ul>
  );
}

/* ---------------- under the hood ---------------- */

const WHO: Record<
  LogItem["who"],
  { label: string; kind: "ok" | "ink" | "sim" }
> = {
  mcp: { label: "MCP ЮKassa", kind: "ok" },
  agent: { label: "Агент", kind: "ink" },
  sim: { label: "Симуляция", kind: "sim" },
};

function Hood({ index }: { index: number }) {
  const groups = SCENES.slice(0, index + 1)
    .map((s, n) => ({ n, s }))
    .reverse();
  return (
    <aside className="hood" aria-label="Под капотом">
      <div className="hood-head">
        <div>
          <h2>Под капотом</h2>
          <span>решения агента и вызовы MCP ЮKassa</span>
        </div>
        <Link to="/demo/live">Живой журнал</Link>
      </div>
      <div className="hood-body">
        {groups.map(({ n, s }) => (
          <section key={n} className={n === index ? "now" : "past"}>
            <h3>
              Шаг {n + 1} · {s.short}
            </h3>
            <ol>
              {s.log.map((l, k) => (
                <li
                  key={l.id}
                  className={n === index ? "rise" : ""}
                  style={
                    n === index ? { animationDelay: `${k * 70}ms` } : undefined
                  }
                >
                  <div className="hood-row">
                    <span className={`who ${WHO[l.who].kind}`}>
                      {WHO[l.who].label}
                    </span>
                    {l.status && (
                      <Tag kind={l.status.tone}>{l.status.label}</Tag>
                    )}
                    {l.receipt && (
                      <Tag kind="ok" icon="receipt">
                        {l.receipt}
                      </Tag>
                    )}
                    <time>{l.at}</time>
                  </div>
                  {l.tool && (
                    <code>
                      {l.tool}
                      <span>({typo(l.args ?? "")})</span>
                    </code>
                  )}
                  <p>{typo(l.title)}</p>
                </li>
              ))}
            </ol>
          </section>
        ))}
      </div>
      <p className="hood-foot">
        {typo(
          "Сцена — запись сценария. Те же вызовы MCP сервер делает в тестовом магазине ЮKassa; время, склад и доставка — симуляция.",
        )}
      </p>
    </aside>
  );
}
