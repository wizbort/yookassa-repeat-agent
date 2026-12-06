import { StrictMode, Suspense, lazy, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { initTelegram, tg } from './telegram';
import { auth } from './api';
import { Toaster } from './ui';
import { Tour } from './tour/Tour';
import '@fontsource-variable/manrope';
import './styles.css';

const Storefront = lazy(() => import('./storefront/Storefront'));
const Cabinet = lazy(() => import('./cabinet/Cabinet'));
const Onboarding = lazy(() => import('./cabinet/Onboarding'));
const Demo = lazy(() => import('./tour/StartCard'));
const Story = lazy(() => import('./demo/Story'));
const Replay = lazy(() => import('./demo/Stage'));
const DemoLive = lazy(() => import('./demo/Demo'));
const Home = lazy(() => import('./Home'));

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
      <Tour />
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
