import { useEffect, useState } from 'react';
import { api as defaultApi, type Api, type InboxMessage } from '../api';
import { dateTime, typo } from '../format';
import { openExternal } from '../telegram';
import { ErrorBox, Icon, useLoad } from '../ui';

type Client = Pick<Api, 'getInbox' | 'pressButton' | 'reply'>;

/** The bot's messages and buttons for buyers without Telegram (it is throttled in Russia). */
export function Inbox({ client = defaultApi, onAction }: { client?: Client; onAction?: () => void }) {
  const inbox = useLoad(() => client.getInbox(), [client]);
  // Bot replies arrive asynchronously (payment status, reminders): poll while the tab is open.
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === 'visible' && inbox.reload(), 4000);
    return () => clearInterval(t);
  }, [inbox.reload]);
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
    <section className="inbox" aria-label="Сообщения" data-tour="inbox">
      <p className="muted small section-sub">Те же сообщения и кнопки, что в Telegram-боте, — если Telegram не открывается.</p>
      {inbox.error && <ErrorBox error={inbox.error} onRetry={inbox.reload} />}
      {!inbox.data && !inbox.error && <div className="loading">Загружаем…</div>}
      <div className="inbox-thread">
        {inbox.data?.length === 0 && <p className="chat-note">Сообщений пока нет. Агент напишет за 3 дня до следующего заказа.</p>}
        {messages.map((m) => (
          <div key={m.id} className="bot-msg">
            <div className="bubble bot">
              {typo(m.text)}
              <span className="bubble-time">{dateTime(m.at)}</span>
            </div>
            {m.buttons.length > 0 && (
              <div className="kbd">
                {m.buttons.map((row, i) => (
                  <div key={i} className="kbd-row">
                    {row.map((b) => (
                      <button key={b.text} disabled={busy} onClick={() => press(b)}>
                        {b.text}
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
        {answer && (
          <div className="bubble bot" role="status">
            {typo(answer)}
          </div>
        )}
      </div>
      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault();
          const t = text.trim();
          if (t) run(() => client.reply(t)).then(() => setText(''));
        }}
      >
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Ответить своими словами" aria-label="Ответ агенту" />
        <button className="icon-btn primary" disabled={busy || !text.trim()} aria-label="Отправить">
          <Icon name="send" />
        </button>
      </form>
    </section>
  );
}
