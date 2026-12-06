import { typo } from '../format';
import { Icon, Link, Logo, navigate } from '../ui';
import { useEffect } from 'react';
import { pauseTour, startTour } from './Tour';
import './tour.css';

/** `/` and `/demo`: what the tour shows, then the tour or free exploring. */
export default function StartCard() {
  useEffect(pauseTour, []);
  return (
    <div className="start">
      <header className="start-top">
        <Logo />
        <Link to="/demo/story">Коротко о продукте</Link>
      </header>
      <main className="start-card">
        <h1>{typo('Регуляр — повторные заказы в одно «да»')}</h1>
        <p className="start-lead">{typo('Готовое решение для магазинов ЮKassa на базе MCP — подключается одним ключом.')}</p>
        <p className="start-sub">Что вы увидите в туре:</p>
        <ol className="start-steps">
          <li>{typo('Магазин подключается без разработки — ИИ собирает витрину из прайса')}</li>
          <li>{typo('Покупатель покупает и соглашается на поручение — привозить, когда заканчивается')}</li>
          <li>{typo('«Подтверждаю» — оплата и чек через MCP ЮKassa, магазин видит будущую выручку')}</li>
        </ol>
        <div className="start-actions">
          <button
            className="btn big"
            onClick={() => {
              startTour();
              navigate('/shop/new');
            }}
          >
            <Icon name="play" size={18} />
            Начать тур
          </button>
          <Link to="/home" className="btn secondary big">
            Осмотреться самостоятельно
          </Link>
        </div>
        <p className="start-meta">{typo('≈3 минуты · без регистрации · у каждого свой демо-магазин')}</p>
      </main>
    </div>
  );
}
