# apps/web — витрина, кабинет магазина, демо для жюри

Vite + React 19 + TypeScript. Без UI-кита; тема из Telegram (`themeParams`) или `prefers-color-scheme`.

| Маршрут | Что это |
|---|---|
| `/demo` | Публичная страница для жюри: сценарий по шагам, вызовы MCP ЮKassa, «было / стало», «Перемотать время», второй магазин за 30 с. Без входа; если API недоступен — показывает сохранённую копию сценария. |
| `/s/:inviteCode` | Витрина покупателя: каталог с поиском и фильтром, корзина, оплата через ЮKassa, «Мои поручения» с кнопками Подтверждаю / Раньше / Перенести / Пропустить / Поправить корзину / Отменить и объяснением интервала. |
| `/` в Telegram | Mini App: `start_param` = код приглашения → та же витрина. |
| `/shop/new` | Подключение магазина: название и ниша → токен ЮKassa → прайс CSV/XLSX с предпросмотром и предупреждениями → ссылка и QR. `?preset=water` — «Родник 19». |
| `/shop/demo` | Публичный кабинет демо-магазина только для просмотра (контакты скрыты). |
| `/shop/:id` | Кабинет (нужен ключ доступа магазина): покупатели с регулярным спросом, ближайшие заказы, прогноз выручки и спроса на 30 дней, подтверждение наличия, журнал агента. |

## Запуск

```bash
npm install
VITE_MOCK=1 npm run dev -w apps/web     # без сервера, демо-данные «Хвост и Миска», «Родник 19»
npm run dev -w apps/web                 # /api проксируется на http://localhost:3000 (VITE_PROXY меняет адрес)
npm run build -w apps/web               # → apps/web/dist
npm test -w apps/web
```

Оплата: живой MCP ЮKassa не принимает `return_url`, поэтому в браузере страница оплаты открывается в новой вкладке, а витрина показывает «Я оплатил — обновить». Офлайн-заглушка сервера возвращает на `returnUrl?paid=<orderId>`.

Переменные сборки: `VITE_API_URL` — адрес API (по умолчанию тот же origin), `VITE_MOCK=1` — встроенные данные вместо API.

Раздача `dist`: любой статический сервер с SPA-fallback (все пути, кроме `/api/*` и `/assets/*`, отдают `index.html`).

## Доступ

- Покупатель: в Telegram — заголовок `X-Telegram-Init-Data: <initData>`; в браузере — подписанный токен из ссылки бота `?t=<token>` (сохраняется в `sessionStorage`, убирается из адреса) или из ответа `POST /api/join/:code`, отправляется как `Authorization: Bearer`. `buyerId` в теле запросов не передаётся никогда.
- Магазин: `POST /api/shops` возвращает `adminToken` один раз — показываем его, храним в `localStorage` и шлём как `Authorization: Bearer` на маршруты кабинета. Без ключа `/shop/:id` просит его вставить.
- Жюри: `/demo` и `/shop/demo` публичные и только для чтения (`GET /api/demo/*`). «Перемотать время» → `POST /api/demo/simulate`, лимит раз в минуту — кнопка показывает обратный отсчёт и уважает `Retry-After` при 429.

## Контракт с сервером

Типы — `src/api.ts` (на основе `packages/core/src/types.ts`), эталонные ответы — `src/mock.ts`. Кроме маршрутов из ARCHITECTURE.md клиент использует:
`GET /api/join/:code` (магазин по приглашению до входа), `GET /api/buyers/me/shops`, `GET /api/buyers/me/mandates` (поручения с объяснением и бюджетом), `POST /api/orders/:id/stock` (магазин подтвердил наличие), `GET /api/demo/timeline`, `GET /api/demo/metrics`, `GET /api/demo/dashboard?shop=hvost|rodnik`, `GET /api/demo/buyers` (ссылки «Открыть как покупатель»), `GET /api/buyers/me/inbox` + `POST /api/actions {data}` + `POST /api/buyers/me/reply {text}` (вкладка «Сообщения» — бот в вебе), `POST /api/demo/simulate` с `{action: 'advance'|'connect_second_shop'|'reset'}`.
Ошибки: `{ "error": "текст для человека" }` с кодом 4xx/5xx; при 5xx или недоступном сервере `/demo` показывает встроенную копию сценария с пометкой.
