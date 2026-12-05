import { useState } from 'react';
import { api as defaultApi, type Api, type InboxMessage } from '../api';
import { dateTime } from '../format';
import { openExternal } from '../telegram';
import { ErrorBox, useLoad } from '../ui';

type Client = Pick<Api, 'getInbox' | 'pressButton' | 'reply'>;

/** The bot's messages and buttons for buyers without Telegram (it is throttled in Russia). */
export function Inbox({ client = defaultApi, onAction }: { client?: Client; onAction?: () => void }) {
  const inbox = useLoad(() => client.getInbox(), [client]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<string | null>(null);

  async function run(fn: () => Promise<{ message: string }>) {
    setBusy(true);
    setAnswer(null);
    try {
      setAnswer((await fn()).message);
      await inbox.reload();
      onAction?.();
    } catch (e) {
      setAnswer((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const press = (b: InboxMessage['buttons'][number][number]) => (b.url ? openExternal(b.url) : b.data && run(() => client.pressButton(b.data!)));
  const messages = [...(inbox.data ?? [])].sort((a, b) => a.at.localeCompare(b.at));

  return (
    <section aria-label="Сообщения">
      <p className="hint small">Те же сообщения и кнопки, что в Telegram-боте: можно отвечать здесь, если Telegram не открывается.</p>
      {inbox.error && <ErrorBox error={inbox.error} onRetry={inbox.reload} />}
      {!inbox.data && !inbox.error && <div className="loading">Загружаем…</div>}
      {inbox.data?.length === 0 && <div className="card hint">Сообщений пока нет. Агент напишет за 3 дня до следующего заказа.</div>}
      {messages.map((m) => (
        <article key={m.id} className="card">
          <p style={{ whiteSpace: 'pre-line' }}>{m.text}</p>
          <div className="hint small">{dateTime(m.at)}</div>
          {m.buttons.map((row, i) => (
            <div key={i} className="row" style={{ marginTop: 8 }}>
              {row.map((b) => (
                <button key={b.text} className="btn soft small" disabled={busy} onClick={() => press(b)}>
                  {b.text}
                </button>
              ))}
            </div>
          ))}
        </article>
      ))}
      {answer && (
        <p className="card small" role="status">
          {answer}
        </p>
      )}
      <form
        className="row"
        style={{ flexWrap: 'nowrap' }}
        onSubmit={(e) => {
          e.preventDefault();
          const t = text.trim();
          if (t) run(() => client.reply(t)).then(() => setText(''));
        }}
      >
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Ответить своими словами: «привезите в субботу»" aria-label="Ответ агенту" />
        <button className="btn" disabled={busy || !text.trim()}>
          Отправить
        </button>
      </form>
    </section>
  );
}
