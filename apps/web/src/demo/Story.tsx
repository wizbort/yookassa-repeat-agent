import { useEffect, useState, type ReactNode } from 'react';
import QRCode from 'qrcode';
import { withDemoFallback, type Dashboard } from '../api';
import { rub, typo } from '../format';
import { Icon, Link, Logo } from '../ui';
import './story.css';

const BOT_URL = 'https://t.me/regulyar_bot?start=hvost';

/** `/demo` — five screens for someone who hears about Регуляр for the first time. ← → to move. */
export default function Story() {
  const [i, setI] = useState(() => {
    const n = Number(new URLSearchParams(location.search).get('s'));
    return n >= 1 && n <= SCREENS.length ? n - 1 : 0;
  });
  const go = (n: number) => setI(Math.max(0, Math.min(SCREENS.length - 1, n)));
  const last = i === SCREENS.length - 1;

  useEffect(() => {
    history.replaceState(null, '', `/demo/story${i ? `?s=${i + 1}` : ''}`);
  }, [i]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea') || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === ' ' && t.closest('button, a')) return;
      if (e.key === 'ArrowRight' || e.key === ' ') {
        e.preventDefault();
        go(i + 1);
      } else if (e.key === 'ArrowLeft') go(i - 1);
      else if (/^[1-5]$/.test(e.key)) go(Number(e.key) - 1);
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  });

  const Screen = SCREENS[i].view;
  return (
    <div className="story">
      <header className="story-top">
        <Logo />
        <nav className="story-dots" aria-label="Экраны">
          {SCREENS.map((s, n) => (
            <button key={s.q} className={n === i ? 'on' : ''} onClick={() => go(n)} aria-current={n === i ? 'step' : undefined}>
              {s.q}
            </button>
          ))}
        </nav>
        <div className="story-nav">
          <button className="btn secondary icon" onClick={() => go(i - 1)} disabled={i === 0} aria-label="Назад">
            <Icon name="arrowLeft" />
          </button>
          <button className="btn icon" onClick={() => go(i + 1)} disabled={last} aria-label="Дальше">
            <Icon name="arrowRight" />
          </button>
        </div>
      </header>
      <main key={i} className="story-screen fade">
        <Screen />
      </main>
      <footer className="story-foot">
        <Link to="/demo/replay">Запись сценария</Link>
        <span aria-hidden>·</span>
        <Link to="/demo/live">Журнал сервера</Link>
      </footer>
    </div>
  );
}

const SCREENS: { q: string; view: () => ReactNode }[] = [
  { q: 'Что это?', view: WhatIsIt },
  { q: 'На чём работает', view: OnYooKassa },
  { q: 'Как устроено', view: HowItWorks },
  { q: 'Что получает магазин', view: ForShop },
  { q: 'Попробуйте сами', view: TryIt },
];

function WhatIsIt() {
  return (
    <div className="split">
      <div className="mini-phone" aria-label="Сообщение бота в Telegram">
        <div className="mini-head">
          <img src="/bot-avatar.svg" alt="" width={40} height={40} />
          <div>
            <b>Регуляр</b>
            <span>бот</span>
          </div>
        </div>
        <div className="mini-chat">
          <div className="tg-msg in big">
            {typo('Корм и наполнитель для Барсика заканчиваются. Привезти, как в прошлый раз?')}
            {'\n\n'}
            {typo('Royal Canin 2 кг и наполнитель 10 л × 2 — 4 770 ₽, 31 декабря')}
            <time>09:00</time>
          </div>
          <button className="mini-yes" tabIndex={-1} aria-disabled>
            Подтверждаю
          </button>
        </div>
      </div>
      <div className="say">
        <h1>{typo('Магазин сам напоминает о повторной покупке.')}</h1>
        <p className="say-lead">{typo('Покупатель отвечает «да» — оплата и чек проходят сами.')}</p>
      </div>
    </div>
  );
}

function OnYooKassa() {
  return (
    <div className="center-col">
      <p className="wordmark">ЮKassa</p>
      <h1>{typo('Магазин уже принимает оплату в ЮKassa')}</h1>
      <p className="say-lead">{typo('Регуляру нужен только ключ из личного кабинета ЮKassa. Без разработки, касса и чеки — как обычно.')}</p>
    </div>
  );
}

function HowItWorks() {
  return (
    <div className="center-col">
      <h1>{typo('Готовое решение для магазинов ЮKassa на базе MCP')}</h1>
      <p className="say-lead">{typo('Подключается одним ключом из личного кабинета ЮKassa.')}</p>
      <div className="diagram" role="img" aria-label="Покупатель в Telegram — Регуляр, агент — ЮKassa">
        <div className="node">
          <Icon name="chat" size={28} />
          <b>Покупатель в Telegram</b>
        </div>
        <span className="link" aria-hidden />
        <div className="node main">
          <img src="/symbol.svg" alt="" width={36} height={36} />
          <b>Регуляр — агент</b>
        </div>
        <span className="link" aria-hidden />
        <div className="node">
          <Icon name="receipt" size={28} />
          <b>ЮKassa: оплата и чеки</b>
        </div>
      </div>
      <p className="gloss">
        <b>MCP ЮKassa</b> — {typo('доступ агента к платежам магазина. Суммы считает код, ИИ — расход и ответы.')}
      </p>
    </div>
  );
}

function ForShop() {
  // Same numbers as /shop/demo: the live demo dashboard (built-in copy if the server is down).
  const [d, setD] = useState<Dashboard | null>(null);
  useEffect(() => {
    withDemoFallback((a) => a.demoDashboard()).then((r) => setD(r.data), () => setD(null));
  }, []);
  const regular = d?.regularBuyers.length;
  const mandates = d?.regularBuyers.filter((b) => b.mandateStatus === 'active').length;
  return (
    <div className="split">
      <div className="say">
        <h1>{typo('Магазин подключается за минуту')}</h1>
        <p className="say-lead">{typo('Ключ ЮKassa и прайс → витрина в боте и ссылка для покупателей. Дальше магазин видит, кто покупает регулярно и сколько заработает.')}</p>
        <p className="gloss">
          <b>Поручение</b> — {typo('разрешение привозить, когда заканчивается, в пределах бюджета.')}
        </p>
        <Link to="/shop/demo" className="btn big">
          Открыть кабинет магазина
        </Link>
      </div>
      <div className="shop-preview" aria-label="Кабинет магазина «Хвост и Миска»">
        <p className="muted">Кабинет «{d?.shop.name ?? 'Хвост и Миска'}»</p>
        <div className="pv-row">
          <div>
            <b className="num">{regular ?? '—'}</b>
            <span>с регулярным спросом</span>
          </div>
          <div>
            <b className="num">{mandates ?? '—'}</b>
            <span>с поручением</span>
          </div>
        </div>
        <div className="pv-big">
          <b className="num">{d ? rub(d.forecastRevenue) : '—'}</b>
          <span>{typo('выручка по поручениям, известна заранее')}</span>
        </div>
        <svg className="pv-chart" viewBox="0 0 300 80" aria-hidden>
          <path d="M0 78 H40 V70 H72 V30 H250 V8 H300" fill="none" stroke="var(--primary)" strokeWidth="3" />
          <path d="M0 78 H40 V70 H72 V30 H250 V8 H300 V80 H0 Z" fill="var(--primary)" opacity="0.08" />
        </svg>
      </div>
    </div>
  );
}

function TryIt() {
  const [svg, setSvg] = useState('');
  useEffect(() => {
    QRCode.toString(BOT_URL, { type: 'svg', margin: 0, color: { dark: '#14141F', light: '#FFFFFF' } }).then(setSvg, () => setSvg(''));
  }, []);
  return (
    <div className="split try">
      <div className="qr-block">
        <div className="qr-big" role="img" aria-label="QR-код: открыть бота Регуляр в Telegram" dangerouslySetInnerHTML={{ __html: svg }} />
        <a className="btn big" href={BOT_URL} target="_blank" rel="noreferrer">
          Открыть бота в Telegram
        </a>
        <Link to="/s/hvost" className="fallback">
          Без Telegram — витрина в браузере
        </Link>
      </div>
      <div className="say">
        <h1>Попробуйте сами</h1>
        <ol className="steps">
          <li>Откройте бота</li>
          <li>
            {typo('Купите корм на витрине. Тестовая карта')} <b className="num nowrap">5555 5555 5555 4444</b>, {typo('любой срок и CVC')}
          </li>
          <li>{typo('Согласитесь на поручение и нажмите «Подтверждаю»')}</li>
        </ol>
        <ul className="facts-list">
          <li>{typo('Не ответил — ничего не спишется.')}</li>
          <li>{typo('Суммы считает код, ИИ — расход и ответы.')}</li>
          <li>{typo('Бюджет ставит покупатель.')}</li>
          <li>{typo('Магазин не теряет клиента на маркетплейсе.')}</li>
        </ul>
      </div>
    </div>
  );
}
