import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Arrow, Brand } from './Story';

type MealType = 'breakfast' | 'lunch' | 'dinner';
type Nutrients = [number, number, number, number];
type Meal = { meal: MealType; recipe_id: number; name: string; portions: number; nutrients: Nutrients; ingredients: Record<string, number> };
type Day = { nutrients: Nutrients; meals: Meal[] };
type BasketItem = { name: string; unit: string; required: number; leftover: number; cost_kopecks: number; packs: { count: number; size: number; price_kopecks: number; title?: string; url?: string }[] };
type Plan = Partial<Day> & { status: string; as_of: string; store?: [string, string, string] | null; days?: Day[]; basket?: BasketItem[]; total_kopecks?: number; remaining_kopecks?: number; minimum_kopecks?: number; shortage_kopecks?: number; missing_prices?: string[] };
type Catalog = { products: { id: number; name: string; unit: string }[]; recipes: { id: number; name: string; instructions: string }[]; as_of: string };
type Response = { plan: Plan; plan_id: string | null };
type Saved = { id: string; title: string; created: string; period: number; total: number };
type Inputs = { period: 1 | 7; budget: string; targets: string[]; tolerance: string[]; max_repeat: number; variety: boolean; excluded: number[]; store?: Pick<Snapshot, 'retailer' | 'city' | 'branch'> | null };
type Restored = Response & { plan: Plan & { inputs: Inputs } };
type Swap = { status: string; plan_id: string | null; proposed?: Plan; changes?: { day: number; meal: MealType; before: Meal; after: Meal }[]; package_changes?: { name: string; unit: string; size: number; delta: number }[]; delta_kopecks?: number; old_kopecks?: number; new_kopecks?: number };
type Snapshot = { retailer: string; city: string; branch: string; checked_on: string | null; online?: boolean };
type StoreCatalog = { retailers: { code: string; name: string }[]; snapshots: Snapshot[] };
const retailers = [{ code: '5ka', name: 'Пятёрочка' }, { code: 'magnit', name: 'Магнит' }, { code: 'chizhik', name: 'Чижик' }, { code: 'perekrestok', name: 'Перекрёсток' }];
const isOnlineStore = (store: Pick<Snapshot, 'retailer' | 'city' | 'branch'>) => store.retailer === 'magnit' && store.city === 'Онлайн-каталог' && store.branch === 'Без адреса';
const exampleCities = ['Нижний Новгород', 'Москва', 'Санкт-Петербург', 'Казань', 'Екатеринбург'];

type DemoData = { catalog: Catalog; plans: Record<1 | 7, Response>; swaps: Record<string, Swap> };
const base = import.meta.env.BASE_URL;
const demoMode = import.meta.env.MODE === 'pages';
const mealNames = { breakfast: 'Завтрак', lunch: 'Обед', dinner: 'Ужин' };
const units: Record<string, string> = { g: 'г', ml: 'мл', pc: 'шт.' };
const nutrientLabels = ['Калории', 'Белки', 'Жиры', 'Углеводы'];
const nutrientUnits = ['ккал', 'г', 'г', 'г'];
const format = (n: number, digits = 1) => n.toLocaleString('ru-RU', { maximumFractionDigits: digits });
const money = (kopecks: number) => `${format(kopecks / 100, 2)} ₽`;
const dateLabel = (iso: string) => iso.split('-').reverse().join('.');

async function api<T>(url: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
  const response = await fetch(url, body === undefined ? { method } : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!response.ok) {
    const result = await response.json().catch(() => null);
    throw new Error(typeof result?.detail === 'string' ? result.detail : 'Проверьте параметры и попробуйте ещё раз.');
  }
  return response.json();
}

function statusText(result: Plan | Swap) {
  const statuses: Record<string, string> = {
    nutrition_infeasible: 'В каталоге нет сочетания блюд в заданных диапазонах КБЖУ. Попробуйте изменить цели или допуски.',
    repeat_limit: 'Не получается составить неделю с таким лимитом повторов. Увеличьте лимит.',
    no_recipes: 'Для одного из приёмов пищи не осталось подходящих рецептов. Проверьте исключения.',
    missing_prices: 'Для расчёта не хватает справочных цен на продукты.',
    timeout: 'Время поиска истекло. Попробуйте повторить расчёт.',
    budget_diagnosis_timeout: 'Меню в бюджете пока не найдено. Поиск минимальной стоимости не завершён.',
    no_swap: 'Подходящей замены при заданных ограничениях нет.',
  };
  if ('minimum_kopecks' in result && result.minimum_kopecks !== undefined) return `Минимальная стоимость — ${money(result.minimum_kopecks)}. Не хватает ${money(result.shortage_kopecks ?? 0)}.`;
  return statuses[result.status] ?? 'Не удалось подобрать меню при заданных параметрах.';
}

function Modal({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog className="dialog" ref={dialog} onCancel={event => { event.preventDefault(); onClose(); }} onClick={event => { if (event.target === dialog.current) onClose(); }} aria-label={title}>
    <div className="dialog-inner"><div className="dialog-head"><h3>{title}</h3><button type="button" className="close-dialog" onClick={onClose} aria-label="Закрыть">×</button></div>{children}</div>
  </dialog>;
}

function NutrientRow({ values }: { values: Nutrients }) {
  return <div className="nutrient-row">{values.map((value, i) => <div key={i}><span>{nutrientLabels[i]}</span><strong>{format(value)} <small>{nutrientUnits[i]}</small></strong></div>)}</div>;
}

export function Planner({ account, onLogin }: { account?: ReactNode; onLogin?: () => void }) {
  const signedIn = Boolean(account);
  const [demo, setDemo] = useState<DemoData | null>(null);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [catalogError, setCatalogError] = useState('');
  const [storeCatalog, setStoreCatalog] = useState<StoreCatalog | null>(null);
  const [storeError, setStoreError] = useState(false);
  const [city, setCity] = useState('');
  const [retailer, setRetailer] = useState('magnit');
  const [useOnline, setUseOnline] = useState(true);
  const [branch, setBranch] = useState('');
  const [period, setPeriod] = useState<1 | 7>(7);
  const [budget, setBudget] = useState('5000');
  const [targets, setTargets] = useState(['2200', '120', '80', '250']);
  const [tolerances, setTolerances] = useState(['5', '5', '5', '5']);
  const [repeat, setRepeat] = useState('');
  const [variety, setVariety] = useState(true);
  const [excluded, setExcluded] = useState<number[]>([]);
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<Response | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [dirty, setDirty] = useState(false);
  const [day, setDay] = useState(0);
  const [tab, setTab] = useState<'menu' | 'basket'>('menu');
  const [recipe, setRecipe] = useState<Meal | null>(null);
  const [swap, setSwap] = useState<Swap | null>(null);
  const [swapPending, setSwapPending] = useState(false);
  const [swapError, setSwapError] = useState('');
  const [swapOpen, setSwapOpen] = useState(false);
  const [checked, setChecked] = useState<string[]>([]);
  const resultRef = useRef<HTMLDivElement>(null);
  const [library, setLibrary] = useState(!demoMode && location.hash === '#saved');
  const [items, setItems] = useState<Saved[]>();
  const [libraryError, setLibraryError] = useState('');
  const [saving, setSaving] = useState(false);
  const [opening, setOpening] = useState(false);
  const [title, setTitle] = useState<string | null>(null);
  const [savedTitle, setSavedTitle] = useState('');
  const [savedId, setSavedId] = useState('');
  const [modified, setModified] = useState(false);
  const [action, setAction] = useState<{ item: Saved; kind: 'rename' | 'delete' } | null>(null);
  const [newName, setNewName] = useState('');
  const [saveError, setSaveError] = useState('');

  useEffect(() => {
    const change = () => {
      setLibrary(!demoMode && location.hash === '#saved');
    };
    window.addEventListener('hashchange', change);
    return () => window.removeEventListener('hashchange', change);
  }, []);

  useEffect(() => {
    if (!library || !signedIn) return;
    document.getElementById('planner')?.scrollIntoView();
    let active = true;
    setItems(undefined); setLibraryError('');
    api<Saved[]>('/api/saved').then(data => { if (active) setItems(data); })
      .catch(() => { if (active) setLibraryError('Не удалось загрузить рационы. Обнови страницу.'); });
    return () => { active = false; };
  }, [library, signedIn]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!title?.trim() || saving || !result?.plan_id) return;
    setSaving(true); setSaveError('');
    try {
      const saved = await api<{ id: string }>('/api/saved', { title: title.trim(), plan_id: result.plan_id });
      setSavedId(saved.id); setModified(false);
      setSavedTitle(title.trim()); setTitle(null);
    } catch (e) { setSaveError(e instanceof Error ? e.message : 'Не удалось сохранить рацион.'); }
    finally { setSaving(false); }
  }

  async function manage(event: FormEvent) {
    event.preventDefault();
    if (!action || saving) return;
    const { item, kind } = action;
    const path = '/api/saved/' + item.id;
    setSaving(true); setSaveError('');
    try {
      if (kind === 'delete') {
        await api(path, undefined, 'DELETE');
        setItems(old => old?.filter(i => i.id !== item.id));
        if (savedId === item.id) {
          setSavedId(''); setSavedTitle(''); setModified(false); setResult(null);
        }
      } else {
        const name = newName.trim();
        await api(path, { title: name }, 'PATCH');
        setItems(old => old?.map(i => i.id === item.id ? { ...i, title: name } : i));
        if (savedId === item.id) setSavedTitle(name);
      }
      setAction(null);
    } catch (e) { setSaveError(e instanceof Error ? e.message : 'Не удалось изменить рацион.'); }
    finally { setSaving(false); }
  }

  async function updateMenu() {
    if (!result?.plan_id || !savedId || saving) return;
    setSaving(true); setError('');
    try {
      await api('/api/saved/' + savedId, { plan_id: result.plan_id }, 'PATCH');
      setModified(false);
    } catch (e) { setError(e instanceof Error ? e.message : 'Не удалось сохранить изменения.'); }
    finally { setSaving(false); }
  }

  async function restore(item: Saved) {
    setOpening(true); setLibraryError('');
    try {
      const next = await api<Restored>('/api/saved/' + item.id);
      if (location.hash !== '#saved') return;
      const input = next.plan.inputs;
      setPeriod(input.period); setBudget(String(input.budget)); setTargets(input.targets.map(String));
      setTolerances(input.tolerance.map(String)); setRepeat(String(input.max_repeat));
      setVariety(input.variety); setExcluded(input.excluded); setQuery('');
      setRetailer(input.store?.retailer ?? 'magnit'); setCity(input.store?.city ?? '');
      setBranch(input.store?.branch ?? ''); setUseOnline(!input.store || isOnlineStore(input.store));
      setResult(next); setDay(0); setTab(next.plan.store ? 'basket' : 'menu'); setChecked([]); setDirty(false);
      setError(''); setSavedTitle(item.title); setSavedId(item.id); setModified(false);
      location.hash = 'planner';
    } catch { setLibraryError('Не удалось открыть рацион. Попробуй ещё раз.'); }
    finally { setOpening(false); }
  }

  function loadCatalog() {
    setCatalogError('');
    if (demoMode) {
      api<DemoData>(`${base}demo.json`).then(data => { setDemo(data); setCatalog(data.catalog); }).catch(() => setCatalogError('Не удалось загрузить готовые примеры.'));
    } else {
      api<Catalog>('/api/catalog').then(setCatalog).catch(() => setCatalogError('Каталог недоступен. Проверьте подключение к локальному серверу.'));
    }
  }
  useEffect(loadCatalog, []);
  function loadStores() {
    setStoreError(false);
    api<StoreCatalog>('/api/stores').then(setStoreCatalog).catch(() => setStoreError(true));
  }
  useEffect(() => { if (!demoMode) loadStores(); }, []);
  const storeOptions = storeCatalog?.retailers ?? retailers;
  const onlineStore = storeCatalog?.snapshots.find(row => row.retailer === retailer && row.online);
  const onlineMode = !demoMode && retailer === 'magnit' && useOnline;
  const repeatLimit = repeat || (onlineMode ? '4' : '3');
  const cities = [...new Set([...(storeCatalog?.snapshots.filter(row => !row.online).map(row => row.city) ?? []), ...exampleCities])];
  const locations = storeCatalog?.snapshots.filter(row => !row.online && row.retailer === retailer && row.city.toLocaleLowerCase('ru') === city.trim().toLocaleLowerCase('ru')) ?? [];
  const selectedStore = onlineMode ? onlineStore : locations.length === 1 ? locations[0] : locations.find(row => row.branch === branch);
  const markDirty = () => setDirty(true);
  const plan = result?.plan;
  const onlinePlan = Boolean(plan?.store && isOnlineStore({ retailer: plan.store[0], city: plan.store[1], branch: plan.store[2] }));
  const days: Day[] = plan?.days ?? (plan?.meals && plan.nutrients ? [{ meals: plan.meals, nutrients: plan.nutrients }] : []);
  const currentDay = days[day];
  const products = catalog?.products.filter(p => p.name.toLocaleLowerCase('ru').includes(query.toLocaleLowerCase('ru'))) ?? [];
  const selectedRecipe = recipe && catalog?.recipes.find(r => r.id === recipe.recipe_id);

  function choosePeriod(value: 1 | 7) {
    if (value !== period) { setPeriod(value); if (budget === (period === 7 ? '5000' : '1500')) setBudget(value === 7 ? '5000' : '1500'); markDirty(); }
  }

  function submitPlan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || pending || swapPending || (!demoMode && !selectedStore)) return;
    void calculate();
  }

  async function calculate() {
    setPending(true); setError('');
    try {
      const store = selectedStore ? { retailer: selectedStore.retailer, city: selectedStore.city, branch: selectedStore.branch } : undefined;
      const next = demoMode ? demo?.plans[period] : await api<Response>('/api/plan', { period, budget, targets, tolerance: tolerances, max_repeat: Number(repeatLimit), variety, excluded, store });
      if (!next) throw new Error('Готовый пример пока недоступен.');
      if (savedId && !next.plan_id) { setError(statusText(next.plan)); return; }
      setResult(next); setModified(Boolean(savedId)); setDay(0); setTab(next.plan.store && next.plan.basket ? 'basket' : 'menu'); setChecked([]); setDirty(false);
      requestAnimationFrame(() => resultRef.current?.scrollIntoView({ block: innerWidth < 850 ? 'start' : 'nearest' }));
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Не удалось рассчитать меню.'); }
    finally { setPending(false); }
  }

  async function requestSwap(meal: MealType) {
    if (!result?.plan_id || swapPending) return;
    setSwap(null); setSwapError(''); setSwapOpen(true); setSwapPending(true);
    try {
      const preview = demoMode ? demo?.swaps[`${day + 1}-${meal}`] : await api<Swap>('/api/swap', { plan_id: result.plan_id, day: day + 1, meal });
      if (!preview) throw new Error('Не удалось загрузить пример замены.');
      setSwap(preview);
    }
    catch (reason) { setSwapError(reason instanceof Error ? reason.message : 'Не удалось найти замену.'); }
    finally { setSwapPending(false); }
  }

  function acceptSwap() {
    if (!swap?.proposed || !swap.plan_id) return;
    setModified(Boolean(savedId));
    setResult({ plan: swap.proposed, plan_id: swap.plan_id }); setSwapOpen(false); setSwap(null); setChecked([]);
  }

  return <main className="planner" id="planner">
    <header className="planner-nav"><a href={account ? "#planner" : base} aria-label="В начало"><Brand /></a>{account ? <nav className="planner-links">
      <a className="nav-cta" href={library ? '#planner' : '#saved'}>{library ? '← Планировщик' : 'Сохранённые рационы'}</a>
      {account}
    </nav> : <a href={base} className="back-link">← На главную</a>}</header>
    {library && signedIn ? <section className="planner-shell library">
      <div className="planner-heading"><div><p className="eyebrow"><span /> Личный кабинет</p><h2>Сохранённые <em>рационы.</em></h2></div>
        <a className="pill primary" href="#planner">К планировщику <Arrow /></a></div>
      {libraryError && <p className="notice error" role="alert">{libraryError}</p>}
      {!items && !libraryError && <p role="status">Загружаем рационы…</p>}
      {items?.length === 0 && <div className="results result-empty"><img src={base + 'images/meals.webp'} alt="" />
        <h3>Здесь появятся твои рационы</h3><p>Рассчитай меню на день или неделю и нажми «Сохранить рацион».</p></div>}
      <div className="saved-grid">{items?.map(item => <article className="saved-card" key={item.id}>
        <p className="eyebrow"><span />{item.period === 7 ? '7 дней' : '1 день'}</p>
        <h3>{item.title}</h3>
        <time dateTime={item.created}>{new Date(item.created).toLocaleString('ru-RU', { dateStyle: 'long', timeStyle: 'short' })}</time>
        <section className="card-tools">
          <button disabled={opening || saving || pending} onClick={() => { setSaveError(''); setNewName(item.title); setAction({ item, kind: 'rename' }); }}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 16 16 4a2.83 2.83 0 0 1 4 4L8 20l-5 1zM14 6l4 4" /></svg>Переименовать
          </button>
          <button disabled={opening || saving || pending} onClick={() => { setSaveError(''); setAction({ item, kind: 'delete' }); }}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7" /></svg>Удалить
          </button>
        </section>
        <div><strong>{money(item.total)}</strong><button className="nav-cta" disabled={opening || pending || saving} onClick={() => restore(item)}>Открыть <Arrow /></button></div>
      </article>)}</div>
    </section> :
    <div className="planner-shell">
      <div className="planner-heading"><div><p className="eyebrow"><span /> Планировщик питания</p><h2>Собери свой <em>рацион.</em></h2></div><p>{demoMode ? 'Открой готовый пример расчёта на день или неделю.' : 'Выбери магазин и бюджет. В покупках будут конкретные товары, фасовки и ссылки на каталог.'}</p></div>
      <div className="workspace">
        <form className="settings" onSubmit={submitPlan}>
          {demoMode && <div className="notice" role="status">Демонстрационная версия. Примеры рассчитаны алгоритмом RationOpt. Для изменения параметров и последовательных замен нужен запущенный сервер.</div>}
          {demoMode && catalogError && <p className="notice error">{catalogError} <button type="button" className="text-button" onClick={loadCatalog}>Повторить</button></p>}
          <fieldset disabled={saving || pending || swapPending}>
            <h3>Параметры</h3>
            <label className="field-label" htmlFor="budget">Бюджет на весь период</label>
            <div className="input-unit"><input id="budget" readOnly={demoMode} type="number" min=".01" max="100000000" step="0.01" required value={budget} onChange={e => { setBudget(e.target.value); markDirty(); }} /><span>₽</span></div>
            {!demoMode && <div className="store-fields">
              <label className="field-label" htmlFor="retailer">Магазин</label>
              <select id="retailer" className="store-input" value={retailer} onChange={event => { setRetailer(event.target.value); setUseOnline(event.target.value === 'magnit'); setBranch(''); markDirty(); }}>
                {storeOptions.map(store => <option key={store.code} value={store.code}>{store.name}</option>)}
              </select>
              {retailer === 'magnit' && <label className="check-label"><input type="checkbox" checked={useOnline} onChange={event => { setUseOnline(event.target.checked); markDirty(); }} /> Онлайн-каталог без адреса</label>}
              {onlineMode ? <p className="settings-note">Цены открытого каталога Магнита. По адресу цена и наличие могут отличаться.</p> : <>
                <label className="field-label" htmlFor="city">Город</label>
                <input id="city" className="store-input" list="store-cities" value={city} placeholder="Выбери или введи город" onChange={event => { setCity(event.target.value); setBranch(''); markDirty(); }} />
                <datalist id="store-cities">{cities.map(name => <option key={name} value={name} />)}</datalist>
                {locations.length > 1 && <><label className="field-label" htmlFor="branch">Филиал</label><select id="branch" className="store-input" value={branch} onChange={event => { setBranch(event.target.value); markDirty(); }}><option value="">Выбери адрес</option>{locations.map(location => <option key={location.branch}>{location.branch}</option>)}</select></>}
                {selectedStore && <p className="settings-note">{selectedStore.branch} · {selectedStore.checked_on ? `цены на ${dateLabel(selectedStore.checked_on)}` : 'цены проверим при расчёте'}</p>}
                {storeCatalog && city.trim() && locations.length === 0 && <p className="notice store-notice" role="status">Для этого города и сети пока нет подтверждённых цен.</p>}
              </>}
              {storeError && <p className="settings-note">Каталог магазинов недоступен. <button className="text-button" type="button" onClick={loadStores}>Повторить</button></p>}
            </div>}
            <details className="advanced-settings" open={demoMode || undefined}>
              <summary>{demoMode ? 'Параметры примера' : 'Настройки рациона'}</summary>
            <label className="field-label">Период</label>
            <div className="segmented" aria-label="Период расчёта">{([1, 7] as const).map(value => <button key={value} type="button" aria-pressed={period === value} onClick={() => choosePeriod(value)}>{value === 1 ? '1 день' : '7 дней'}</button>)}</div>
            <div className="target-head"><h4>Дневные цели КБЖУ</h4><span>Допуск ±%</span></div>
            <div className="target-fields">{nutrientLabels.map((label, index) => <div key={label} className="target-field"><label htmlFor={`target-${index}`}>{label}</label><div className="input-unit"><input id={`target-${index}`} readOnly={demoMode} aria-label={`${label}, дневная цель`} type="number" min={index === 0 ? '.01' : '0'} max="100000" step=".01" required value={targets[index]} onChange={e => { setTargets(values => values.map((value, i) => i === index ? e.target.value : value)); markDirty(); }} /><span>{nutrientUnits[index]}</span></div><div className="input-unit tolerance"><input aria-label={`Допуск: ${label}`} readOnly={demoMode} type="number" min="0" max="100" step=".01" required value={tolerances[index]} onChange={e => { setTolerances(values => values.map((value, i) => i === index ? e.target.value : value)); markDirty(); }} /><span>%</span></div></div>)}</div>
            {period === 7 && <div className="weekly-settings"><label className="field-label" htmlFor="repeat">Максимум повторов блюда</label><select id="repeat" disabled={demoMode} value={repeatLimit} onChange={e => { setRepeat(e.target.value); markDirty(); }}>{[1, 2, 3, 4, 5, 6, 7].map(n => <option value={n} key={n}>{n} {n === 1 ? 'раз' : n < 5 ? 'раза' : 'раз'}</option>)}</select><label className="check-label"><input type="checkbox" disabled={demoMode} checked={variety} onChange={e => { setVariety(e.target.checked); markDirty(); }} /> Разнообразие обедов и ужинов</label></div>}
            {!demoMode && <details className="exclude"><summary>Исключить продукты <span>{excluded.length > 0 ? `${excluded.length} выбрано` : '+'}</span></summary>{catalogError ? <p>{catalogError} <button type="button" className="text-button" onClick={loadCatalog}>Повторить</button></p> : <><input className="search" type="search" placeholder="Поиск продуктов" value={query} onChange={e => setQuery(e.target.value)} /><div className="product-list">{products.map(product => <label key={product.id} className="check-label"><input type="checkbox" checked={excluded.includes(product.id)} onChange={e => { setExcluded(old => e.target.checked ? [...old, product.id] : old.filter(id => id !== product.id)); markDirty(); }} /> {product.name}</label>)}{products.length === 0 && <p>{catalog ? 'Ничего не найдено' : 'Загружаем каталог…'}</p>}</div></>}</details>}
            </details>
          </fieldset>
          <button type="submit" className="pill primary calculate" disabled={saving || pending || swapPending || (demoMode ? !demo : !selectedStore)}>{pending ? 'Рассчитываем меню…' : demoMode ? 'Показать пример' : 'Составить рацион'} {pending ? <span className="spinner" /> : <Arrow />}</button>
          {!demoMode && !onlineMode && !selectedStore && <button type="button" className="text-button store-switch" onClick={() => { setRetailer('magnit'); setUseOnline(true); setBranch(''); markDirty(); }}>Выбрать онлайн-каталог Магнита</button>}
          {demoMode && <p className="settings-note">Цены ориентировочные{catalog ? ` · ${dateLabel(catalog.as_of)}` : ''}.</p>}
        </form>
        <div className="results" ref={resultRef} aria-busy={pending}>
          {error && <div className="notice error" role="alert">{error}</div>}
          {pending ? <div className="result-empty"><span className="large-spinner" /><h3>Собираем рацион</h3><p>Проверяем цены каталога и подбираем блюда в пределах бюджета.</p></div> : !plan ? <div className="result-empty"><img src={`${base}images/meals.webp`} alt="Пример блюд на день" /><h3>{demoMode ? 'Пример рациона' : 'Твой план — здесь'}</h3><p>{demoMode ? 'Выбери период, чтобы посмотреть меню, рецепты и список продуктов.' : 'После расчёта появятся меню, дневные показатели и единый список продуктов.'}</p></div> : !plan.basket || !currentDay ? <div className="result-empty result-failed" role="status"><span className="status-icon">!</span><h3>Пока нет подходящего плана</h3><p>{statusText(plan)}</p>{plan.missing_prices && plan.missing_prices.length > 0 && <p>Нет цен: {plan.missing_prices.join(', ')}.</p>}</div> : <>
            {dirty && <div className="notice" role="status">{demoMode ? 'Выбран другой период. Покажи пример заново, чтобы обновить меню.' : 'Параметры изменились. Рассчитай меню заново, чтобы обновить результат.'}</div>}
            <div className="result-top"><div><p className="result-label">{demoMode && 'Пример · '}{plan.store ? `${storeOptions.find(shop => shop.code === plan.store?.[0])?.name ?? plan.store[0]} · ${plan.store[1]}` : demoMode ? (plan.status === 'optimal' ? 'Оптимальный вариант' : 'Допустимый вариант') : 'Справочные цены RationOpt'}</p><h3>{days.length === 7 ? 'Меню на неделю' : 'Меню на день'}</h3></div><div className="bill"><span>{plan.store ? 'Общий чек' : 'Ориентировочная стоимость'}</span><strong>{money(plan.total_kopecks ?? 0)}</strong><small>Остаток бюджета {money(plan.remaining_kopecks ?? 0)}</small></div></div>
            {!demoMode && result?.plan_id && (savedTitle
              ? <div className="menu-edit">
                  <a href="#saved" className="saved-label">{modified ? 'Есть изменения' : '✓ Сохранено'} · {savedTitle}</a>
                  {modified && <div className="menu-options">
                    <button className="pill primary" disabled={saving || dirty || swapPending} onClick={updateMenu}>{saving ? 'Сохраняем…' : 'Сохранить изменения'}</button>
                    <button className="text-button" disabled={saving || dirty || swapPending} onClick={() => { setSaveError(''); setTitle((savedTitle + ' — копия').slice(0, 80)); }}>Сохранить как новый</button>
                  </div>}
                </div>
              : <button className="nav-cta save-menu" disabled={swapPending} onClick={() => {
                  if (!signedIn) { onLogin?.(); return; }
                  setSaveError(''); setTitle(days.length === 7 ? 'Меню на неделю' : 'Меню на день');
                }}>{signedIn ? 'Сохранить рацион' : 'Войти, чтобы сохранить'}</button>)}
            {plan.status === 'feasible' && <p className="notice">Найден допустимый план. Оптимальность не доказана за отведённое время.</p>}
            <div className="result-tabs" role="group" aria-label="Раздел результатов"><button type="button" aria-pressed={tab === 'menu'} onClick={() => setTab('menu')}>Меню</button><button type="button" aria-pressed={tab === 'basket'} onClick={() => setTab('basket')}>Покупки <span>{plan.basket.length}</span></button></div>
            {tab === 'menu' ? <div className="menu-result">
              {days.length > 1 && <div className="day-tabs" role="group" aria-label="Дни недели">{days.map((_, i) => <button type="button" key={i} aria-pressed={day === i} onClick={() => setDay(i)}>День {i + 1}</button>)}</div>}
              <NutrientRow values={currentDay.nutrients} />
              <div className="meal-list">{currentDay.meals.map(meal => <article className="meal" key={meal.meal}><div className="meal-main"><p className="meal-type">{mealNames[meal.meal]}</p><button className="recipe-name" onClick={() => setRecipe(meal)}>{meal.name} <span>↗</span></button><div className="meal-details">{format(meal.portions)} порц. · {format(meal.nutrients[0])} ккал · Б {format(meal.nutrients[1])} · Ж {format(meal.nutrients[2])} · У {format(meal.nutrients[3])}</div></div>{(!demoMode || result?.plan_id === 'demo-week') && <button className="swap-button" type="button" disabled={dirty || swapPending || saving} onClick={() => requestSwap(meal.meal)}><span aria-hidden="true">↻</span> Заменить</button>}</article>)}</div>
              <p className="result-footnote">Нажми на название блюда, чтобы открыть состав и рецепт.</p>
              {demoMode && result?.plan_id === 'demo-replacement' && <p className="result-footnote">Для просмотра другой замены открой исходный пример заново.</p>}
            </div> : <div className="basket-result">
              <p className="basket-progress">{checked.length} из {plan.basket.length} продуктов отмечено</p>
              <div className="basket-table">{plan.basket.map(item => {
                const purchased = checked.includes(item.name);
                return <div className={`basket-row ${purchased ? 'checked' : ''}`} key={item.name}>
                  <input type="checkbox" aria-label={`Отметить покупку: ${item.name}`} checked={purchased} onChange={event => {
                    const checkedNow = event.target.checked;
                    setChecked(old => checkedNow ? [...old, item.name] : old.filter(value => value !== item.name));
                  }} />
                  <div>
                    {!plan.store && <strong>{item.name}</strong>}
                    {item.packs.map(pack => <div key={pack.size}>
                      {pack.title && pack.url && <strong><a className="product-source" href={pack.url} target="_blank" rel="noreferrer">{pack.title} ↗</a></strong>}
                      <span>{pack.count} × {format(pack.size)} {units[item.unit]}{pack.title && ` · ${money(pack.price_kopecks)} за ${format(pack.size)} ${units[item.unit]}`}</span>
                    </div>)}
                    <span>Останется {format(item.leftover)} {units[item.unit]}</span>
                  </div>
                  <b>{money(item.cost_kopecks)}</b>
                </div>;
              })}</div>
              <div className="basket-total"><span>Итого за все покупки</span><strong>{money(plan.total_kopecks ?? 0)}</strong></div>
            </div>}
            <p className="result-footnote">{onlinePlan ? `Цены онлайн-каталога на ${dateLabel(plan.as_of)}. По адресу цена и наличие могут отличаться.` : plan.store ? `Цены на ${dateLabel(plan.as_of)} · ${plan.store[1]}, ${plan.store[2]}.` : `Справочные цены на ${dateLabel(plan.as_of)}.`}</p>
          </>}
        </div>
      </div>
    </div>}
    {action && <Modal title={action.kind === 'delete' ? 'Удалить рацион?' : 'Переименовать рацион'} onClose={() => { if (!saving) setAction(null); }}>
      <form onSubmit={manage}>
        {action.kind === 'delete' ? <p className="delete-warning">Рацион «{action.item.title}» и его список покупок будут удалены. Восстановить их не получится.</p> : <>
          <label className="field-label" htmlFor="rename-menu">Название рациона</label>
          <div className="input-unit"><input id="rename-menu" required autoFocus maxLength={80} value={newName} onChange={e => setNewName(e.target.value)} onFocus={e => e.currentTarget.select()} /></div>
        </>}
        {saveError && <p className="notice error" role="alert">{saveError}</p>}
        <div className="dialog-actions">
          <button type="button" className="pill outline" autoFocus={action.kind === 'delete'} disabled={saving} onClick={() => setAction(null)}>Отмена</button>
          <button className={action.kind === 'delete' ? 'pill danger' : 'pill primary'} disabled={saving || (action.kind === 'rename' && !newName.trim())}>{action.kind === 'delete' ? 'Удалить' : 'Сохранить'}</button>
        </div>
      </form>
    </Modal>}
    {title !== null && <Modal title="Сохранить рацион" onClose={() => { if (!saving) setTitle(null); }}>
      <form onSubmit={save}>
        <label className="field-label" htmlFor="menu-title">Название рациона</label>
        <div className="input-unit"><input id="menu-title" autoFocus maxLength={80} required value={title} onChange={e => setTitle(e.target.value)} onFocus={e => e.target.select()} /></div>
        {saveError && <p className="notice error" role="alert">{saveError}</p>}
        <div className="dialog-actions"><button className="pill primary" disabled={!title.trim() || saving}>{saving ? 'Сохраняем…' : 'Сохранить'}</button>
          <button type="button" className="pill outline" disabled={saving} onClick={() => setTitle(null)}>Отмена</button></div>
      </form>
    </Modal>}
    <footer className="planner-footer"><Brand /><span>Планирование питания с учётом бюджета и КБЖУ.</span><a href={account ? "#planner" : base}>{account ? "В начало ↑" : "На главную"}</a></footer>
    {recipe && <Modal title={recipe.name} onClose={() => setRecipe(null)}><p className="dialog-subtitle">{format(recipe.portions)} порц. · {mealNames[recipe.meal]}</p><NutrientRow values={recipe.nutrients} /><h4>Ингредиенты</h4><div className="ingredients">{Object.entries(recipe.ingredients).map(([name, qty]) => <div key={name}><span>{name}</span><b>{format(qty)} {units[catalog?.products.find(product => product.name === name)?.unit ?? ''] ?? ''}</b></div>)}</div><h4>Приготовление</h4><p className="instructions">{selectedRecipe?.instructions ?? 'Инструкция пока недоступна.'}</p></Modal>}
    {swapOpen && <Modal title="Замена блюда" onClose={() => setSwapOpen(false)}>
      {swapPending ? <div className="swap-loading"><span className="large-spinner" /><p>Подбираем замену с учётом бюджета и КБЖУ…</p></div> : swapError ? <p className="notice error">{swapError}</p> : swap?.proposed ? <><div className="swap-cost"><span>Чек после замены</span><strong>{money(swap.new_kopecks ?? 0)}</strong><small>{(swap.delta_kopecks ?? 0) > 0 ? '+' : ''}{money(swap.delta_kopecks ?? 0)}</small></div>{swap.status === 'feasible' && <p className="notice">Минимум изменений не доказан за время поиска.</p>}<h4>Что изменится</h4>{swap.changes?.map(change => <div className="swap-change" key={`${change.day}-${change.meal}`}><span>День {change.day} · {mealNames[change.meal]}</span><del>{change.before.name} × {format(change.before.portions)}</del><strong>{change.after.name} × {format(change.after.portions)}</strong></div>)}{swap.package_changes && swap.package_changes.length > 0 && <details className="exclude"><summary>Изменения покупок</summary>{swap.package_changes.map(item => <p key={`${item.name}-${item.size}`}>{item.delta > 0 ? '+' : ''}{item.delta} уп. {item.name}, {item.size} {units[item.unit]}</p>)}</details>}<div className="dialog-actions"><button className="pill primary" onClick={acceptSwap}>Принять замену <Arrow /></button><button className="pill outline" onClick={() => setSwapOpen(false)}>Отменить</button></div></> : swap ? <p className="notice">{statusText(swap)}</p> : null}
    </Modal>}
  </main>;
}
