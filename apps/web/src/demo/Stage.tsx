import { useEffect, useState } from 'react';
import { typo } from '../format';
import { Icon, Link, Logo } from '../ui';
import { SCENES, type Msg, type Scene } from './scenes';
import './stage.css';

const AUTOPLAY_MS = 8000;

/** `/demo` — the jury stage: the buyer's chat is the hero, one result card per step. */
export default function Stage() {
  const [i, setI] = useState(() => {
    const n = Number(new URLSearchParams(location.search).get('step'));
    return n >= 1 && n <= SCENES.length ? n - 1 : 0;
  });
  const [auto, setAuto] = useState(false);
  const scene = SCENES[i];
  const last = i === SCENES.length - 1;
  const go = (n: number) => setI(Math.max(0, Math.min(SCENES.length - 1, n)));
  const next = () => (last ? go(0) : go(i + 1));

  useEffect(() => {
    history.replaceState(null, '', `/demo/replay?step=${i + 1}`);
  }, [i]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea') || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === ' ' && t.closest('button, a, summary')) return; // the focused control handles Space itself
      if (e.key === 'ArrowRight' || e.key === ' ') {
        e.preventDefault();
        next();
      } else if (e.key === 'ArrowLeft') go(i - 1);
      else if (/^[1-4]$/.test(e.key)) go(Number(e.key) - 1);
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
        <p className="stage-headline">{typo('Повторные заказы в одно «да» для магазинов ЮKassa')}</p>
        <div className="stage-controls">
          <label className="switch">
            <input type="checkbox" role="switch" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
            <span aria-hidden />
            Автопоказ
          </label>
          <button className="btn secondary icon" onClick={() => go(i - 1)} disabled={i === 0} aria-label="Предыдущий шаг">
            <Icon name="arrowLeft" />
          </button>
          <button className="btn" onClick={next}>
            {last ? 'Сначала' : 'Дальше →'}
          </button>
        </div>
      </header>

      <nav className="stepper" aria-label="Шаги демо">
        {SCENES.map((s, n) => (
          <button key={s.short} className={n === i ? 'on' : n < i ? 'done' : ''} onClick={() => go(n)} aria-current={n === i ? 'step' : undefined}>
            <i aria-hidden>{auto && n === i && <b style={{ animationDuration: `${AUTOPLAY_MS}ms` }} />}</i>
            <span>
              {n + 1}. {s.short}
            </span>
          </button>
        ))}
      </nav>

      <main className="stage-grid">
        <Phone chat={scene.chat} before={i > 0 ? SCENES[i - 1].chat : []} onTap={next} />
        <ResultCard key={i} scene={scene} step={i + 1} />
      </main>

      <div className="stage-mobile-next">
        <button className="btn block" onClick={next}>
          {last ? 'Сначала' : 'Дальше →'}
        </button>
      </div>
    </div>
  );
}

function Phone({ chat, before, onTap }: { chat: Msg[]; before: Msg[]; onTap: () => void }) {
  const old = new Set(before.map((c) => c.id));
  const lastIdx = chat.length - 1;
  return (
    <section className="phone" aria-label="Чат покупателя с ботом Регуляр в Telegram">
      <div className="phone-head">
        <Icon name="arrowLeft" size={20} />
        <img src="/bot-avatar.svg" alt="" width={40} height={40} />
        <div>
          <b>Регуляр</b>
          <span>бот</span>
        </div>
      </div>
      {/* column-reverse keeps the scroll anchored to the newest message without JS */}
      <div className="phone-body">
        <div className="phone-thread">
          {chat.map((c, idx) => {
            const fresh = old.has(c.id) ? '' : 'rise';
            if (c.kind === 'day')
              return (
                <div key={c.id} className={`tg-day ${fresh}`}>
                  {c.text}
                </div>
              );
            if (c.kind === 'me')
              return (
                <div key={c.id} className={`tg-msg out ${fresh}`}>
                  {c.text}
                  <time>{c.time}</time>
                </div>
              );
            // Only the newest message keeps its keyboard: answered ones collapse, as in Telegram.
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
                            <button key={b} className={live ? 'live' : ''} tabIndex={live ? 0 : -1} onClick={live ? onTap : undefined} aria-disabled={!live}>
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
        <Icon name="send" size={20} />
      </div>
    </section>
  );
}

function ResultCard({ scene: s, step }: { scene: Scene; step: number }) {
  return (
    <section className="result rise" aria-live="polite">
      <p className="result-step">Шаг {step} из {SCENES.length}</p>
      <h1>{typo(s.title)}</h1>
      <p className="result-big num">{typo(s.big)}</p>
      <p className="result-line">{typo(s.line)}</p>
      {s.extra && <p className="result-extra">{typo(s.extra)}</p>}
      <p className="result-chips">
        {s.calls.slice(-2).map((c) => (
          <code key={c.tool + c.args}>
            {c.tool} · {c.status}
          </code>
        ))}
      </p>
      <details className="result-calls">
        <summary>Вызовы MCP ({s.calls.length})</summary>
        <ol>
          {s.calls.map((c) => (
            <li key={c.tool + c.args}>
              <code>
                {c.tool}
                <span>({typo(c.args)})</span> → {c.status}
              </code>
              <span>{typo(c.what)}</span>
            </li>
          ))}
        </ol>
        <Link to="/demo/live">Живой журнал сервера</Link>
      </details>
    </section>
  );
}
