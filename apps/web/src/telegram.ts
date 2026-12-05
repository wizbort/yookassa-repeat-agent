// Thin wrapper over window.Telegram.WebApp: present only when opened as a Mini App.
interface TgWebApp {
  initData: string;
  initDataUnsafe: { user?: { first_name?: string; last_name?: string }; start_param?: string };
  colorScheme: 'light' | 'dark';
  themeParams: Record<string, string>;
  ready(): void;
  expand(): void;
  openLink(url: string): void;
  HapticFeedback?: { impactOccurred(style: 'light' | 'medium'): void };
}

export const tg: TgWebApp | undefined = (window as unknown as { Telegram?: { WebApp?: TgWebApp } }).Telegram?.WebApp?.initData
  ? (window as unknown as { Telegram: { WebApp: TgWebApp } }).Telegram.WebApp
  : undefined;

const TG_VARS: Record<string, string> = {
  bg_color: '--bg',
  secondary_bg_color: '--bg2',
  text_color: '--text',
  hint_color: '--hint',
  link_color: '--link',
  button_color: '--accent',
  button_text_color: '--accent-text',
};

/** Telegram theme colours win; outside Telegram the CSS follows prefers-color-scheme. */
export function initTelegram() {
  if (!tg) return;
  tg.ready();
  tg.expand();
  const root = document.documentElement;
  root.dataset.theme = tg.colorScheme;
  for (const [k, v] of Object.entries(tg.themeParams)) if (TG_VARS[k]) root.style.setProperty(TG_VARS[k], v);
}

/** Leave the app for the payment page: Telegram needs openLink, a browser just navigates. */
export function openExternal(url: string) {
  if (tg && !url.startsWith(location.origin)) tg.openLink(url);
  else location.assign(url);
}
