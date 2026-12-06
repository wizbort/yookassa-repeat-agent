import { useState } from "react";
import {
  api as defaultApi,
  type Api,
  type MandateView,
  type OrderAction,
} from "../api";
import { date, days, rub, typo } from "../format";
import { openExternal } from "../telegram";
import { Icon, Menu, Tag, type TagKind } from "../ui";

const STATUS: Record<MandateView["status"], [string, TagKind]> = {
  active: ["Действует", "ok"],
  proposed: ["Предложение", "violet"],
  paused: ["На паузе", "muted"],
  cancelled: ["Отменено", "muted"],
};

type Client = Pick<Api, "orderAction" | "mandate">;
type Mode = "idle" | "postpone" | "cart" | "cancel";

/** «Поручение»: one primary action (confirm the next order), the rest stays quiet. Money decisions are the server's. */
export function MandateCard({
  mandate,
  onChange,
  client = defaultApi,
}: {
  mandate: MandateView;
  onChange: (m: MandateView) => void;
  client?: Client;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("idle");
  const [qty, setQty] = useState<Record<string, number>>({});
  const m = mandate;
  const next = m.nextOrder;
  const overOrder = next ? next.total > m.budgetPerOrder : false;
  const overMonth = next ? m.monthSpent + next.total > m.budgetPerMonth : false;
  const monthPct = Math.min(
    100,
    Math.round((m.monthSpent / m.budgetPerMonth) * 100),
  );

  /** `optimistic` is shown at once and rolled back if the server says no. */
  async function run(
    fn: () => Promise<
      { message?: string; mandate?: MandateView } | MandateView
    >,
    fallbackMsg?: string,
    optimistic?: Partial<MandateView>,
  ) {
    setBusy(true);
    setMessage(null);
    if (optimistic) onChange({ ...m, ...optimistic });
    try {
      const res = await fn();
      const updated = "estimate" in res ? res : res.mandate;
      if (updated) onChange(updated);
      setMessage(
        ("message" in res && typeof res.message === "string"
          ? res.message
          : null) ??
          fallbackMsg ??
          null,
      );
      setMode("idle");
    } catch (e) {
      if (optimistic) onChange(m);
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const act = (action: OrderAction, d?: number) =>
    next && run(() => client.orderAction(next.id, action, d));
  const toggle = (to: Mode) => setMode(mode === to ? "idle" : to);

  return (
    <article className="mandate" aria-label={`Поручение ${m.shop.name}`}>
      <header className="spread">
        <h3>{m.shop.name}</h3>
        <Tag kind={STATUS[m.status][1]}>{STATUS[m.status][0]}</Tag>
      </header>

      {next && m.status !== "cancelled" ? (
        <div className="mandate-next">
          <span className="muted small">
            {m.status === "proposed" ? "Первый заказ" : "Следующий заказ"}
          </span>
          <p className="mandate-date num">
            <b>{date(next.scheduledFor)}</b> · <b>{rub(next.total)}</b>
          </p>
          {next.status === "reminded" && (
            <p className="small hint-warn">
              Ждём ваш ответ — без него ничего не спишем.
            </p>
          )}
        </div>
      ) : (
        m.status !== "cancelled" && (
          <p className="muted small">Каждые ~{days(m.estimate.intervalDays)}</p>
        )
      )}

      <ul className="mandate-items">
        {m.items.map((i) => (
          <li key={i.productId}>
            <span>{i.title}</span>
            <span className="num nowrap muted">
              {i.qty} × {rub(i.price)}
            </span>
          </li>
        ))}
      </ul>

      <div className="mandate-budget" data-testid="budget">
        <div className="spread small">
          <span>
            Бюджет: до <b>{rub(m.budgetPerOrder)}</b> за раз
          </span>
          <span className="muted">{rub(m.budgetPerMonth)} в месяц</span>
        </div>
        <div className={`meter ${overMonth ? "over" : ""}`} aria-hidden>
          <i style={{ width: `${monthPct}%` }} />
        </div>
        <span className="muted small">
          В этом месяце списано {rub(m.monthSpent)} из {rub(m.budgetPerMonth)}
        </span>
        {(overOrder || overMonth) && (
          <p className="small hint-warn">
            Сумма выходит за бюджет — не спишем, пришлём ссылку на оплату.
          </p>
        )}
        {next?.confirmationUrl && (
          <button
            className="btn sm block"
            onClick={() => openExternal(next.confirmationUrl!)}
          >
            Оплатить по ссылке {rub(next.total)}
          </button>
        )}
      </div>

      <p className="mandate-why small">
        <Icon name="repeat" size={16} />
        <span>
          <b>Как посчитали интервал.</b> {typo(m.estimate.explanation)}{" "}
          <span className="muted">
            {typo(
              `Покупок в расчёте: ${m.estimate.basedOn}. Суммы и списания решает код, не ИИ.`,
            )}
          </span>
        </span>
      </p>

      {message && (
        <p className="mandate-msg small" role="status">
          {typo(message)}
        </p>
      )}

      {m.status === "proposed" && (
        <div className="mandate-actions">
          <button
            className="btn block"
            disabled={busy}
            onClick={() =>
              run(
                () => client.mandate(m.id, "accept"),
                "Поручение создано. За 3 дня до даты спросим, как запасы.",
                { status: "active" },
              )
            }
          >
            Создать поручение
          </button>
          <button
            className="linkbtn"
            disabled={busy}
            onClick={() =>
              run(
                () => client.mandate(m.id, "cancel"),
                "Хорошо, не предлагаем.",
              )
            }
          >
            Не нужно
          </button>
        </div>
      )}

      {m.status === "paused" && (
        <div className="mandate-actions">
          <button
            className="btn block"
            disabled={busy}
            onClick={() =>
              run(
                () => client.mandate(m.id, "pause"),
                "Поручение снова действует.",
              )
            }
          >
            Возобновить
          </button>
        </div>
      )}

      {m.status === "active" && next && (
        <div className="mandate-actions">
          <button
            className="btn block"
            disabled={busy}
            onClick={() => act("confirm")}
          >
            Подтвердить {rub(next.total)}
          </button>
          <div className="seg" role="group" aria-label="Другие действия">
            <button disabled={busy} onClick={() => act("earlier")}>
              Раньше
            </button>
            <button
              disabled={busy}
              aria-pressed={mode === "postpone"}
              onClick={() => toggle("postpone")}
            >
              Перенести
            </button>
            <button disabled={busy} onClick={() => act("skip")}>
              Пропустить
            </button>
            <Menu
              label="Ещё"
              items={[
                {
                  label: "Поправить корзину",
                  onSelect: () => {
                    setQty(
                      Object.fromEntries(
                        m.items.map((i) => [i.productId, i.qty]),
                      ),
                    );
                    setMode("cart");
                  },
                },
                {
                  label: "Отменить поручение",
                  danger: true,
                  onSelect: () => setMode("cancel"),
                },
              ]}
            />
          </div>

          {mode === "postpone" && (
            <div className="seg" role="group" aria-label="На сколько перенести">
              {[3, 7, 14].map((d) => (
                <button
                  key={d}
                  disabled={busy}
                  onClick={() => act("postpone", d)}
                >
                  на {days(d)}
                </button>
              ))}
            </div>
          )}

          {mode === "cart" && (
            <div className="mandate-cart">
              {m.items.map((i) => (
                <div key={i.productId} className="spread small">
                  <span>{i.title}</span>
                  <Stepper
                    value={qty[i.productId] ?? 0}
                    label={i.title}
                    min={0}
                    onChange={(v) => setQty({ ...qty, [i.productId]: v })}
                  />
                </div>
              ))}
              <div className="row">
                <button
                  className="btn sm"
                  disabled={busy}
                  onClick={() =>
                    run(
                      () =>
                        client.mandate(m.id, "edit", {
                          items: Object.entries(qty).map(([productId, q]) => ({
                            productId,
                            qty: q,
                          })),
                        }),
                      "Корзина обновлена. Интервал пересчитаем по новому количеству.",
                    )
                  }
                >
                  Сохранить
                </button>
                <button className="linkbtn" onClick={() => setMode("idle")}>
                  Отмена
                </button>
              </div>
            </div>
          )}

          {mode === "cancel" && (
            <div className="mandate-cancel small">
              <p>
                {typo(
                  "Отменить поручение? Сохранённый способ оплаты больше не будет использоваться.",
                )}
              </p>
              <div className="row">
                <button
                  className="btn sm danger-solid"
                  disabled={busy}
                  onClick={() =>
                    run(
                      () => client.mandate(m.id, "cancel"),
                      "Поручение отменено. Списаний больше не будет.",
                      { status: "cancelled", nextOrder: null },
                    )
                  }
                >
                  Да, отменить
                </button>
                <button className="linkbtn" onClick={() => setMode("idle")}>
                  Оставить
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </article>
  );
}

export function Stepper({
  value,
  label,
  min = 0,
  onChange,
}: {
  value: number;
  label: string;
  min?: number;
  onChange: (v: number) => void;
}) {
  return (
    <span className="stepper-ctl">
      <button
        aria-label={`Меньше: ${label}`}
        onClick={() => onChange(Math.max(min, value - 1))}
      >
        <Icon name="minus" size={16} />
      </button>
      <span className="num">{value}</span>
      <button
        aria-label={`Больше: ${label}`}
        onClick={() => onChange(value + 1)}
      >
        <Icon name="plus" size={16} />
      </button>
    </span>
  );
}
