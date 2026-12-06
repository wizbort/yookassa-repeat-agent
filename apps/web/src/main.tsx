import { StrictMode, Suspense, lazy, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { initTelegram, tg } from './telegram';
import { auth } from './api';
import { Toaster } from './ui';
import { Tour } from './tour/Tour';
import '@fontsource-variable/manrope';
import './styles.css';

/**
 * A tab opened before a redeploy asks for old chunk names; the server answers them with index.html,
 * the import fails and React renders nothing. Reload once (new index.html, new chunk names).
 */
const chunk = <T,>(load: () => Promise<T>) => () =>
  load().catch((e) => {
    const last = Number(sessionStorage.getItem('regulyar.chunkReload') ?? 0);
    if (Date.now() - last < 10000) throw e;
    sessionStorage.setItem('regulyar.chunkReload', String(Date.now()));
    location.reload();
    return new Promise<T>(() => {});
  });

const Storefront = lazy(chunk(() => import('./storefront/Storefront')));
const Cabinet = lazy(chunk(() => import('./cabinet/Cabinet')));
const Onboarding = lazy(chunk(() => import('./cabinet/Onboarding')));
const Demo = lazy(chunk(() => import('./tour/StartCard')));
const Story = lazy(chunk(() => import('./demo/Story')));
const Replay = lazy(chunk(() => import('./demo/Stage')));
const DemoLive = lazy(chunk(() => import('./demo/Demo')));
const Home = lazy(chunk(() => import('./Home')));

function usePath() {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const on = () => setPath(location.pathname);
    addEventListener('popstate', on);
    return () => removeEventListener('popstate', on);
  }, []);
  return path;
}

function App() {
  const path = usePath();
  let m: RegExpMatchArray | null;
  let page;
  if ((m = path.match(/^\/s\/([^/]+)/))) page = <Storefront inviteCode={decodeURIComponent(m[1])} />;
  else if (path === '/shop/new') page = <Onboarding />;
  else if ((m = path.match(/^\/shop\/([^/]+)/))) page = <Cabinet shopId={decodeURIComponent(m[1])} />;
  else if (path.startsWith('/demo/live')) page = <DemoLive />;
  else if (path.startsWith('/demo/replay')) page = <Replay />;
  else if (path.startsWith('/demo/story')) page = <Story />;
  else if (path === '/home') page = <Home />;
  else if (path.startsWith('/demo')) page = <Demo />;
  // Mini App entry: the bot opens the root with start_param = invite code.
  else if (tg?.initDataUnsafe.start_param) page = <Storefront inviteCode={tg.initDataUnsafe.start_param} />;
  else page = <Demo />;
  return (
    <>
      <Suspense fallback={<div className="loading" aria-busy="true" />}>{page}</Suspense>
      <Toaster />
      {/* Inside the Telegram Mini App there is no tour at all. */}
      {!tg && <Tour hideButton={page.type === Demo} />}
    </>
  );
}

initTelegram();
auth.captureLinkToken();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
