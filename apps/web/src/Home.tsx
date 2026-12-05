import { Link, Logo } from './ui';

export default function Home() {
  return (
    <div className="page">
      <div className="topbar"><Logo /></div>
      <div className="hero">
        <h1>Повторные заказы в одно «да» для магазинов ЮKassa</h1>
        <p className="hint">
          Агент замечает, что покупатель берёт одно и то же, и со второй покупки предлагает поручение: привозить, когда заканчивается, в пределах
          бюджета. За 3 дня — «как запасы?», покупатель отвечает «Подтверждаю» — списание по сохранённому способу оплаты с чеком.
        </p>
      </div>
      <div className="grid two">
        <Link to="/demo" className="card"><h3>Демо для жюри →</h3><p className="hint small">Сценарий по шагам, вызовы MCP ЮKassa, было / стало</p></Link>
        <Link to="/s/hvost" className="card"><h3>Витрина покупателя →</h3><p className="hint small">«Хвост и Миска»: каталог, корзина, мои поручения</p></Link>
        <Link to="/shop/shop_hvost" className="card"><h3>Кабинет магазина →</h3><p className="hint small">Покупатели с регулярным спросом, прогноз на 30 дней</p></Link>
        <Link to="/shop/new" className="card"><h3>Подключить магазин →</h3><p className="hint small">Токен ЮKassa + прайс = витрина и ссылка-приглашение</p></Link>
      </div>
    </div>
  );
}
