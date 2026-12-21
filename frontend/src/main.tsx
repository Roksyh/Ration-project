import { StrictMode, lazy, Suspense, useState, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { Story } from './Story';
import './styles.css';

const Planner = lazy(async () => ({ default: (await import('./Planner')).Planner }));
type Session = { name?: string; clientId?: string; nonce?: string };
type GoogleId = {
  initialize(options: { client_id: string; nonce: string; callback: (data: { credential: string }) => void }): void;
  renderButton(element: HTMLElement, options: Record<string, string>): void;
};
declare global { interface Window { google?: { accounts: { id: GoogleId } } } }

function Account() {
  const [session, setSession] = useState<Session>();
  const [error, setError] = useState('');
  const button = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onHash = () => setLogin(location.hash === '#login');
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const [login, setLogin] = useState(account || location.hash === '#login');
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (login && !session?.name) dialog.current?.showModal();
    if (session?.name) {
      document.title = 'Личный кабинет — RationOpt';
      history.replaceState(null, '', location.hash === '#saved' ? '/account#saved' : '/account');
      window.scrollTo(0, 0);
    }
  }, [login, session, error]);
  useEffect(() => {
    setError('');
    const controller = new AbortController();
    const restore = (event: PageTransitionEvent) => { if (event.persisted) location.reload(); };
    window.addEventListener('pageshow', restore);
    fetch('/api/auth/session', { signal: controller.signal, cache: 'no-store' })
      .then(r => r.ok ? r.json() : Promise.reject()).then(setSession)
      .catch(() => { if (!controller.signal.aborted) setError('Не удалось подключиться к серверу.'); });
    return () => { controller.abort(); window.removeEventListener('pageshow', restore); };
  }, []);

  useEffect(() => {
    if (!login || !session?.clientId || !session.nonce || session.name) return;
    const { clientId } = session;
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.onerror = () => setError('Не удалось загрузить вход через Google.');
    script.onload = async () => {
      let nonce: string;
      try {
        const refresh = await fetch('/api/auth/session', { cache: 'no-store' });
        if (!refresh.ok) throw Error();
        const data = await refresh.json();
        if (data.name) return location.replace('/account');
        nonce = data.nonce;
      } catch { return setError('Не удалось подключиться к серверу.'); }
      if (!script.isConnected) return;
      const id = window.google?.accounts.id;
      if (!id || !button.current) return setError('Вход через Google недоступен.');
      id.initialize({ client_id: clientId, nonce, callback: async ({ credential }) => {
        try {
          const r = await fetch('/api/auth/google', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ credential }) });
          if (!r.ok) throw Error();
          location.replace('/account');
        } catch { setError('Не удалось подтвердить вход. Обнови страницу и попробуй снова.'); }
      } });
      id.renderButton(button.current, { type: 'standard', size: 'large', shape: 'pill', locale: 'ru' });
    };
    document.head.append(script);
    return () => script.remove();
  }, [session, login]);

  async function logout() {
    try {
      const r = await fetch('/api/auth/logout', { method: 'POST' });
      if (!r.ok) throw Error();
      location.replace('/');
    } catch { setError('Не удалось выйти. Попробуй ещё раз.'); }
  }
  if (session?.name) return <Planner account={<div className="account-actions">
    <div className="profile-chip" title={session.name}>
      <b aria-hidden="true">{session.name.trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]).join('').toLocaleUpperCase('ru')}</b>
      <span>{session.name}</span>
    </div>
    <button className="nav-cta" onClick={logout}>Выйти</button>
    {error && <small role="alert">{error}</small>}
  </div>} />;
  if (!session && !error) return <p className="eyebrow">Загрузка…</p>;
  return <>
    <Story />
    {login && <dialog className="login-dialog" ref={dialog} aria-labelledby="login-title" onClose={() => {
      history.replaceState(null, '', '/');
      setLogin(false);
    }}>
      <button className="login-close" aria-label="Закрыть" onClick={() => dialog.current?.close()}>×</button>
      <p className="eyebrow"><span /> Личный кабинет</p>
      <h2 id="login-title">Твой <em>рацион.</em></h2>
      <p>Войди через Google, чтобы составить меню и получить список покупок.</p>
      <div ref={button} />
      {error ? <p role="alert">{error}</p> : !session ? <p>Проверяем вход…</p> :
        !session.clientId && <p>Вход через Google пока не настроен.</p>}
      {error && <button className="pill primary" onClick={() => location.reload()}>Попробовать снова</button>}
    </dialog>}
  </>;
}

const pages = import.meta.env.MODE === 'pages';
const account = location.pathname.replace(/\/$/, '') === '/account';
createRoot(document.getElementById('root')!).render(
  <StrictMode><Suspense fallback={<p>Загрузка…</p>}>
    {pages ? (location.search === '?demo' ? <Planner /> : <Story />) : <Account />}
  </Suspense></StrictMode>,
);
