# apps/web — витрина, кабинет магазина, демо для жюри

Vite + React 19 + TypeScript. Без UI-кита; тема из Telegram (`themeParams`) или `prefers-color-scheme`.

| Маршрут | Что это |
|---|---|
| `/demo` | Публичная страница для жюри: сценарий по шагам, вызовы MCP ЮKassa, «было / стало», «Перемотать время», второй магазин за 30 с. Без входа; если API недоступен — показывает сохранённую копию сценария. |
| `/s/:inviteCode` | Витрина покупателя: каталог с поиском и фильтром, корзина, оплата через ЮKassa, «Мои поручения» с кнопками Подтверждаю / Раньше / Перенести / Пропустить / Поправить корзину / Отменить и объяснением интервала. |
| `/` в Telegram | Mini App: `start_param` = код приглашения → та же витрина. |
| `/shop/new` | Подключение магазина: название и ниша → токен ЮKassa → прайс CSV/XLSX с предпросмотром и предупреждениями → ссылка и QR. `?preset=water` — «Родник 19». |
| `/shop/:id` | Кабинет: покупатели с регулярным спросом, ближайшие заказы, прогноз выручки и спроса на 30 дней, подтверждение наличия, журнал агента. |

## Запуск

```bash
npm install
VITE_MOCK=1 npm run dev -w apps/web     # без сервера, демо-данные «Хвост и Миска», «Родник 19»
npm run dev -w apps/web                 # /api проксируется на http://localhost:3000 (VITE_PROXY меняет адрес)
npm run build -w apps/web               # → apps/web/dist
npm test -w apps/web
```

Переменные сборки: `VITE_API_URL` — адрес API (по умолчанию тот же origin), `VITE_MOCK=1` — встроенные данные вместо API.

Раздача `dist`: любой статический сервер с SPA-fallback (все пути, кроме `/api/*` и `/assets/*`, отдают `index.html`).

## Контракт с сервером

Типы — `src/api.ts` (на основе `packages/core/src/types.ts`), эталонные ответы — `src/mock.ts`. Кроме маршрутов из ARCHITECTURE.md клиент использует:
`GET /api/join/:code` (магазин по приглашению до входа), `GET /api/buyers/:id/mandates` (поручения с объяснением и бюджетом), `POST /api/orders/:id/stock` (магазин подтвердил наличие), `GET /api/demo/timeline`, `GET /api/demo/metrics`, `POST /api/demo/simulate` с `{action: 'advance'|'connect_second_shop'|'reset'}`.
Ошибки: `{ "error": "текст для человека" }` с кодом 4xx/5xx.
