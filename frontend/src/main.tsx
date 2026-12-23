import { StrictMode, lazy, Suspense, useState, useEffect, useLayoutEffect, useRef } from 'react';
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

const accountSections = ['#overview', '#planner', '#tracker', '#basket', '#stock', '#saved'];

function requestsAccount() {
  return location.pathname.replace(/\/$/, '') === '/account' || location.hash === '#login' || accountSections.includes(location.hash);
}

function Account() {
  const [session, setSession] = useState<Session>();
  const [error, setError] = useState('');
  const button = useRef<HTMLDivElement>(null);
  const [login, setLogin] = useState(requestsAccount);
  const dialog = useRef<HTMLDialogElement>(null);
  const signedIn = Boolean(session?.name);
  const sessionResolved = Boolean(session || error);

  function closeLogin() {
    if (!signedIn && requestsAccount()) history.replaceState(history.state, '', '/' + location.search);
    setLogin(false);
  }

  useEffect(() => {
    const onHash = () => { if (!signedIn) setLogin(requestsAccount()); };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [signedIn]);
  useEffect(() => {
    if (login && !signedIn && sessionResolved && !dialog.current?.open) dialog.current?.showModal();
  }, [login, signedIn, sessionResolved]);
  useLayoutEffect(() => {
    if (!signedIn) return;
    const section = accountSections.includes(location.hash) ? location.hash : '';
    const path = '/account' + location.search + section;
    if (location.pathname + location.search + location.hash !== path) {
      history.replaceState(history.state, '', path);
    }
    window.scrollTo(0, 0);
  }, [signedIn]);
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
        if (data.name) { setSession(data); setLogin(false); return; }
        nonce = data.nonce;
      } catch { return setError('Не удалось подключиться к серверу.'); }
      if (!script.isConnected) return;
      const id = window.google?.accounts.id;
      if (!id || !button.current) return setError('Вход через Google недоступен.');
      id.initialize({ client_id: clientId, nonce, callback: async ({ credential }) => {
        try {
          const r = await fetch('/api/auth/google', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ credential }) });
          if (!r.ok) throw Error();
          setSession(await r.json());
          setLogin(false);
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
  const profile = session?.name && <div className="account-actions">
    <div className="profile-chip" title={session.name}>
      <b aria-hidden="true">{session.name.trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]).join('').toLocaleUpperCase('ru')}</b>
      <span>{session.name}</span>
    </div>
    <button className="nav-cta" onClick={logout}>Выйти</button>
    {error && <small role="alert">{error}</small>}
  </div>;
  if (!sessionResolved) return <p role="status">Загрузка…</p>;
  return <>
    {profile ? <Planner account={profile} /> : <Story />}
    {login && !signedIn && <dialog className="login-dialog" ref={dialog} aria-labelledby="login-title" onClose={closeLogin}>
      <button className="login-close" aria-label="Закрыть" onClick={() => dialog.current?.close()}>×</button>
      <p className="eyebrow"><span /> Личный кабинет</p>
      <h2 id="login-title">Твой <em>рацион.</em></h2>
      <p>Войди через Google, чтобы составлять и сохранять рационы.</p>
      <div ref={button} />
      {error ? <p role="alert">{error}</p> : !session ? <p>Проверяем вход…</p> :
        !session.clientId && <p>Вход через Google пока не настроен.</p>}
      {error && <button className="pill primary" onClick={() => location.reload()}>Попробовать снова</button>}
    </dialog>}
  </>;
}

const pages = import.meta.env.MODE === 'pages';
createRoot(document.getElementById('root')!).render(
  <StrictMode><Suspense fallback={<p>Загрузка…</p>}>
    {pages ? (location.search === '?landing' ? <Story /> : <Planner />) : <Account />}
  </Suspense></StrictMode>,
);
