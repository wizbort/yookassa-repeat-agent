import { useCallback, useEffect, useState, type ReactNode } from 'react';

/** Client-side navigation without a router dependency (see main.tsx). */
export function navigate(to: string) {
  history.pushState(null, '', to);
  dispatchEvent(new PopStateEvent('popstate'));
}

export function Link({ to, children, className }: { to: string; children: ReactNode; className?: string }) {
  return (
    <a
      href={to}
      className={className}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey) return;
        e.preventDefault();
        navigate(to);
      }}
    >
      {children}
    </a>
  );
}

/** Load once on mount; `reload` refetches; `set` lets actions patch the data in place. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const reload = useCallback(() => {
    setError(null);
    return load().then(setData, (e: Error) => setError(e.message));
  }, deps);
  useEffect(() => {
    reload();
  }, [reload]);
  return { data, error, reload, set: setData };
}

export function ErrorBox({ error, onRetry }: { error: string; onRetry?: () => void }) {
  return (
    <div className="card error" role="alert">
      <p>{error}</p>
      {onRetry && (
        <button className="btn ghost" onClick={onRetry}>
          Повторить
        </button>
      )}
    </div>
  );
}

export function Badge({ kind, children }: { kind: 'real' | 'sim' | 'ok' | 'warn' | 'muted'; children: ReactNode }) {
  return <span className={`badge ${kind}`}>{children}</span>;
}

export function Logo() {
  return (
    <Link to="/" className="logo">
      <span className="logo-mark">Р</span> Регуляр
    </Link>
  );
}
