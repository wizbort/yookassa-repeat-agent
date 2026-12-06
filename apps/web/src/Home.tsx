import { typo } from './format';
import { Link, Logo } from './ui';
import './home.css';

const VALUES: [string, string, string][] = [
  ['1 касание', 'вместо 5 шагов и 11 полей', 'Повторный заказ — одно «Подтверждаю». Средний чекаут по Baymard — 5 шагов и 11 полей формы.'],
  ['1,5%', 'с оборота поручений', 'Против 40–48% цены, которые магазин отдаёт маркетплейсу. Окупается при +5–8% заказов.'],
  ['83%', 'выручки Chewy', 'Столько дают клиенты автодоставки — $10,5 млрд в год. Повторные покупки — основа выручки таких магазинов.'],
];

export default function Home() {
  return (
    <div className="home">
      <header className="home-top">
        <Logo />
        <nav>
          <Link to="/demo">Демо</Link>
          <Link to="/shop/demo">Кабинет магазина</Link>
          <Link to="/s/hvost">Витрина</Link>
        </nav>
      </header>

      <section className="home-hero">
        <div>
          <h1>Повторные заказы в одно «да» для магазинов ЮKassa</h1>
          <p className="home-lead">
            Агент замечает, что покупатель берёт одно и то же, сам предлагает поручение с бюджетом, за 3 дня спрашивает «как запасы?» и списывает
            сохранённым способом только после «Подтверждаю».
          </p>
          <div className="row">
            <Link to="/demo" className="btn">
              Смотреть демо
            </Link>
            <Link to="/shop/new" className="btn secondary">
              Подключить магазин
            </Link>
          </div>
        </div>
        <figure className="home-chat" aria-label="Пример сообщения бота">
          <div className="chat-note">6 декабря · оплачено 2 990 ₽ · чек отправлен</div>
          <div className="bot-msg">
            <div className="bubble bot">
              {typo('Urinary 2 кг у вас уходит примерно за 4 недели: 4 покупки за 3 месяца. Привозить самим, пока не закончилось?')}
              {'\n\n'}
              {typo('Бюджет: до 6 000 ₽ за раз, 12 000 ₽ в месяц.')}
            </div>
            <div className="kbd">
              <div className="kbd-row">
                <button tabIndex={-1} aria-disabled>
                  Создать поручение
                </button>
              </div>
              <div className="kbd-row">
                <button tabIndex={-1} aria-disabled>
                  Изменить бюджет
                </button>
                <button tabIndex={-1} aria-disabled>
                  Не нужно
                </button>
              </div>
            </div>
          </div>
          <figcaption className="muted small">Сообщение бота после второй покупки. Расчёт — код, текст — ИИ.</figcaption>
        </figure>
      </section>

      <section className="home-values" aria-label="Польза в цифрах">
        {VALUES.map(([num, unit, text]) => (
          <div key={num}>
            <p className="home-num">
              <b>{num}</b> <span>{unit}</span>
            </p>
            <p className="muted small">{text}</p>
          </div>
        ))}
      </section>

      <footer className="home-foot muted small">
        Хакатон «Агентизация платежей с MCP ЮKassa», трек 2. Оплаты, повторные списания, ссылки на оплату, возвраты и чеки — через MCP ЮKassa.
      </footer>
    </div>
  );
}
