import { useState } from 'react';
import { api as defaultApi, type Api, type MandateView, type OrderAction } from '../api';
import { date, days, pack, rub } from '../format';
import { openExternal } from '../telegram';
import { Badge } from '../ui';

const STATUS: Record<MandateView['status'], [string, 'ok' | 'warn' | 'muted']> = {
  active: ['Действует', 'ok'],
  proposed: ['Предложение', 'warn'],
  paused: ['На паузе', 'muted'],
  cancelled: ['Отменено', 'muted'],
};

type Client = Pick<Api, 'orderAction' | 'mandate'>;

/** «Поручение» with the reminder actions. Every money action goes to the server; the card only shows the result. */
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
  const [mode, setMode] = useState<'idle' | 'postpone' | 'cart' | 'cancel'>('idle');
  const [qty, setQty] = useState<Record<string, number>>({});
  const m = mandate;
  const next = m.nextOrder;
  const overOrder = next ? next.total > m.budgetPerOrder : false;
  const overMonth = next ? m.monthSpent + next.total > m.budgetPerMonth : false;
  const monthPct = Math.min(100, Math.round((m.monthSpent / m.budgetPerMonth) * 100));

  async function run(fn: () => Promise<{ message?: string; mandate?: MandateView } | MandateView>, fallbackMsg?: string) {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fn();
      const updated = 'estimate' in res ? res : res.mandate;
      if (updated) onChange(updated);
      setMessage(('message' in res && typeof res.message === 'string' ? res.message : null) ?? fallbackMsg ?? null);
      setMode('idle');
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const act = (action: OrderAction, d?: number) => next && run(() => client.orderAction(next.id, action, d));

  return (
    <article className="card" aria-label={`Поручение ${m.shop.name}`}>
      <div className="spread">
        <div>
          <h3>{m.shop.name}</h3>
          <div className="hint small">Каждые ~{days(m.estimate.intervalDays)}</div>
        </div>
        <Badge kind={STATUS[m.status][1]}>{STATUS[m.status][0]}</Badge>
      </div>

      <ul className="stack" style={{ listStyle: 'none', padding: 0, margin: '12px 0' }}>
        {m.items.map((i) => (
          <li key={i.productId} className="spread small">
            <span>
              {i.title}
              {i.packSize && <span className="hint"> · {pack(i.packSize)}</span>}
            </span>
            <span className="num" style={{ whiteSpace: 'nowrap' }}>
              {i.qty} × {rub(i.price)}
            </span>
          </li>
        ))}
      </ul>

      {next && m.status !== 'cancelled' && (
        <p>
          Следующий заказ: <b>{date(next.scheduledFor)}</b> · <b className="num">{rub(next.total)}</b>
          {next.status === 'reminded' && <span className="hint small"> — ждём ваш ответ, без него ничего не спишем</span>}
        </p>
      )}

      <div className="small" data-testid="budget">
        <div>
          Бюджет: до <b>{rub(m.budgetPerOrder)}</b> за раз · <b>{rub(m.budgetPerMonth)}</b> в месяц
        </div>
        <div className="hint">
          В этом месяце списано {rub(m.monthSpent)} из {rub(m.budgetPerMonth)}
        </div>
        <div className={`meter ${overMonth ? 'over' : ''}`} aria-hidden>
          <i style={{ width: `${monthPct}%` }} />
        </div>
        {(overOrder || overMonth) && (
          <p className="small" style={{ color: 'var(--warn)', marginTop: 6 }}>
            Сумма выходит за бюджет — не спишем, пришлём ссылку на оплату.
          </p>
        )}
        {next?.confirmationUrl && (
          <button className="btn small" style={{ marginTop: 6 }} onClick={() => openExternal(next.confirmationUrl!)}>
            Оплатить по ссылке {rub(next.total)}
          </button>
        )}
      </div>

      <details style={{ margin: '10px 0' }}>
        <summary>Как посчитали интервал</summary>
        <p style={{ marginTop: 8 }}>{m.estimate.explanation}</p>
        <p className="hint small">
          Покупок в расчёте: {m.estimate.basedOn} · уверенность {Math.round(m.estimate.confidence * 100)}%. Считает код по вашим
          покупкам и ответам, а не ИИ; суммы и списания ИИ не решает.
        </p>
      </details>

      {message && (
        <p className="card small" role="status" style={{ background: 'var(--bg)', margin: '8px 0' }}>
          {message}
        </p>
      )}

      {m.status === 'proposed' && (
        <div className="row">
          <button className="btn" disabled={busy} onClick={() => run(() => client.mandate(m.id, 'accept'), 'Поручение создано. За 3 дня до даты спросим, как запасы.')}>
            Создать поручение
          </button>
          <button className="btn ghost" disabled={busy} onClick={() => run(() => client.mandate(m.id, 'cancel'), 'Хорошо, не предлагаем.')}>
            Не нужно
          </button>
        </div>
      )}

      {m.status === 'paused' && (
        <button className="btn" disabled={busy} onClick={() => run(() => client.mandate(m.id, 'pause'), 'Поручение снова действует.')}>
          Возобновить
        </button>
      )}

      {m.status === 'active' && next && mode === 'idle' && (
        <div className="actions">
          <button className="btn primary" disabled={busy} onClick={() => act('confirm')}>
            Подтверждаю
          </button>
          <button className="btn soft" disabled={busy} onClick={() => act('earlier')}>
            Раньше
          </button>
          <button className="btn soft" disabled={busy} onClick={() => setMode('postpone')}>
            Перенести
          </button>
          <button className="btn soft" disabled={busy} onClick={() => act('skip')}>
            Пропустить
          </button>
          <button
            className="btn soft"
            disabled={busy}
            onClick={() => {
              setQty(Object.fromEntries(m.items.map((i) => [i.productId, i.qty])));
              setMode('cart');
            }}
          >
            Поправить корзину
          </button>
          <button className="btn danger" disabled={busy} onClick={() => setMode('cancel')} style={{ gridColumn: '1 / -1' }}>
            Отменить поручение
          </button>
        </div>
      )}

      {mode === 'postpone' && (
        <div className="stack">
          <p className="small">На сколько перенести?</p>
          <div className="row">
            {[3, 7, 14].map((d) => (
              <button key={d} className="btn soft" disabled={busy} onClick={() => act('postpone', d)}>
                на {days(d)}
              </button>
            ))}
            <button className="btn ghost" onClick={() => setMode('idle')}>
              Назад
            </button>
          </div>
        </div>
      )}

      {mode === 'cart' && (
        <div className="stack">
          {m.items.map((i) => (
            <div key={i.productId} className="spread small">
              <span>{i.title}</span>
              <span className="qty">
                <button aria-label={`Меньше: ${i.title}`} onClick={() => setQty({ ...qty, [i.productId]: Math.max(0, (qty[i.productId] ?? 0) - 1) })}>
                  −
                </button>
                <span className="num">{qty[i.productId] ?? 0}</span>
                <button aria-label={`Больше: ${i.title}`} onClick={() => setQty({ ...qty, [i.productId]: (qty[i.productId] ?? 0) + 1 })}>
                  +
                </button>
              </span>
            </div>
          ))}
          <div className="row">
            <button
              className="btn"
              disabled={busy}
              onClick={() =>
                run(
                  () => client.mandate(m.id, 'edit', { items: Object.entries(qty).map(([productId, q]) => ({ productId, qty: q })) }),
                  'Корзина обновлена. Интервал пересчитаем по новому количеству.',
                )
              }
            >
              Сохранить
            </button>
            <button className="btn ghost" onClick={() => setMode('idle')}>
              Назад
            </button>
          </div>
        </div>
      )}

      {mode === 'cancel' && (
        <div className="stack">
          <p className="small">Отменить поручение? Сохранённый способ оплаты больше не будет использоваться.</p>
          <div className="row">
            <button className="btn danger" disabled={busy} onClick={() => run(() => client.mandate(m.id, 'cancel'), 'Поручение отменено. Списаний больше не будет.')}>
              Да, отменить
            </button>
            <button className="btn ghost" onClick={() => setMode('idle')}>
              Оставить
            </button>
          </div>
        </div>
      )}
    </article>
  );
}
