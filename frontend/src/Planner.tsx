import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Arrow, Brand } from './Story';
import { DashboardOverview, DashboardShell, StockTable, dashboardView, type CompletedWeek, type DashboardView, type StockEntry } from './Dashboard';
import { mealNames, units, nutrientLabels, nutrientUnits, format, money, dateLabel } from './plannerMetrics';
import { MealTracker, TrackerSummary, remainingFromMeals } from './MealTracker';

export type MealType = 'breakfast' | 'lunch' | 'dinner';
type Nutrients = [number, number, number, number];
export type Meal = { meal: MealType; recipe_id: number; name: string; portions: number; nutrients: Nutrients; ingredients: Record<string, number>; cook_minutes?: number };
export type TrackedMeal = Meal & { day: number };
export type Day = { nutrients: Nutrients; meals: Meal[] };
type Pack = { count: number; size: number; price_kopecks: number; title?: string; url?: string };
export type BasketItem = { name: string; unit: string; required: number; leftover: number; cost_kopecks: number; from_home?: number; from_purchased?: number; packs: Pack[] };
type ShelfEdit = { name: string; size: number; price_kopecks: number | null; url?: string | null };
type Mode = 'fitness' | 'economy' | 'quick';
type PreviewKind = 'meal' | 'shopping' | 'economy';
export type Plan = Partial<Day> & { inputs?: Inputs; mode?: Mode; status: string; as_of: string; prices_stale?: boolean; store?: [string, string, string] | null; days?: Day[]; basket?: BasketItem[]; total_kopecks?: number; remaining_kopecks?: number; minimum_kopecks?: number; shortage_kopecks?: number; missing_prices?: string[]; shopping?: { purchased: BasketItem[]; edits: ShelfEdit[] }; paid_kopecks?: number };
type Catalog = { products: { id: number; name: string; unit: string }[]; recipes: { id: number; name: string; instructions: string; source_url?: string | null }[]; as_of: string };
type Response = { plan: Plan; plan_id: string | null };
type PlannerResult = Response & { nextWeekRevision?: string };
type Saved = { id: string; title: string; created: string; period: number; total: number };
type Inputs = { period: 1 | 7; budget: string; targets: string[]; tolerance: string[]; max_repeat: number; variety: boolean; excluded: number[]; mode?: Mode; max_cook_minutes?: number; pantry?: Record<string, string>; store?: Pick<Snapshot, 'retailer' | 'city' | 'branch'> | null };
type Restored = Response & { plan: Plan & { inputs: Inputs } };
type WeekProgress = { revision: string; started_on: string | null; active: boolean; next_inputs: Inputs | null; completed_meals: TrackedMeal[] };
type RestoredWeek = Restored & { week: WeekProgress };
type Swap = { status: string; plan_id: string | null; proposed?: Plan; changes?: { day: number; meal: MealType; before: Meal; after: Meal }[]; package_changes?: { name: string; unit: string; size: number; delta: number; url?: string; title?: string }[]; nutrition_changes?: { day: number; before: Nutrients; after: Nutrients }[]; delta_kopecks?: number; old_kopecks?: number; new_kopecks?: number };
type Snapshot = { retailer: string; city: string; branch: string; checked_on: string | null; online?: boolean };
type StoreCatalog = { retailers: { code: string; name: string }[]; snapshots: Snapshot[] };
const retailers = [{ code: '5ka', name: 'Пятёрочка' }, { code: 'magnit', name: 'Магнит' }, { code: 'chizhik', name: 'Чижик' }, { code: 'perekrestok', name: 'Перекрёсток' }];
const isOnlineStore = (store: Pick<Snapshot, 'retailer' | 'city' | 'branch'>) => store.retailer === 'magnit' && store.city === 'Онлайн-каталог' && store.branch === 'Без адреса';
const exampleCities = ['Нижний Новгород', 'Москва', 'Санкт-Петербург', 'Казань', 'Екатеринбург'];

type DemoData = { catalog: Catalog; plans: Record<1 | 7, Response>; swaps: Record<string, Swap> };
const base = import.meta.env.BASE_URL;
const demoMode = import.meta.env.MODE === 'pages';
const previewTitles = { meal: 'Замена блюда', shopping: 'Пересчёт покупок', economy: 'Сравнение рационов' };
const modes = {
  fitness: { label: 'Фитнес', description: 'Точнее подбираем КБЖУ. Если бюджет позволяет, пробуем другие марки и товары.' },
  economy: { label: 'Эконом', description: 'Подбираем блюда и упаковки с самым низким общим чеком в рамках КБЖУ.' },
  quick: { label: 'Быстро', description: 'Приоритет — сократить время приготовления с учётом КБЖУ.' },
};
const pantryKey = 'rationopt-pantry';

function readPantry(): Record<string, string> {
  try {
    const saved = JSON.parse(localStorage.getItem(pantryKey) ?? '{}');
    return Object.fromEntries(Object.entries(saved).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
  } catch { return {}; }
}

async function api<T>(url: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
  const response = await fetch(url, body === undefined ? { method } : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!response.ok) {
    if (!demoMode && response.status === 401) location.replace(base + '#login');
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
    no_alternative: 'В этом бюджете и диапазонах КБЖУ другой состав меню не найден.',
    missing_prices: 'Для расчёта не хватает справочных цен на продукты.',
    timeout: 'Время поиска истекло. Попробуйте повторить расчёт.',
    budget_diagnosis_timeout: 'Меню в бюджете пока не найдено. Поиск минимальной стоимости не завершён.',
    no_swap: 'Подходящей замены при заданных ограничениях нет.',
    no_cheaper_plan: 'При этих ограничениях более дешёвый вариант не найден.',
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

function menuDays(plan?: Plan): Day[] {
  return plan?.days ?? (plan?.meals && plan.nutrients ? [{ meals: plan.meals, nutrients: plan.nutrients }] : []);
}

function averageNutrients(days: Day[]) {
  return nutrientLabels.map((_, index) =>
    days.reduce((total, day) => total + day.nutrients[index], 0) / days.length);
}

function PlanComparison({ current, alternative }: { current: Plan; alternative: Plan }) {
  const before = menuDays(current);
  const after = menuDays(alternative);
  const beforeNutrients = averageNutrients(before);
  const afterNutrients = averageNutrients(after);
  const countRecipes = (days: Day[]) => new Set(days.flatMap(day => day.meals.map(meal => meal.recipe_id))).size;
  const currentCost = current.total_kopecks ?? 0;
  const newCost = alternative.total_kopecks ?? 0;

  return <div className="plan-comparison">
    <div className="swap-cost"><span>Чек ниже на</span><strong>{money(currentCost - newCost)}</strong></div>
    <p className="settings-note">Тот же бюджет и диапазоны КБЖУ. Цены на {dateLabel(current.as_of)}.</p>
    <table className="comparison-table">
      <caption>Средние показатели питания за день</caption>
      <thead><tr><th scope="col">Показатель</th><th scope="col">Текущий план</th><th scope="col">Эконом</th></tr></thead>
      <tbody>
        <tr><th scope="row">Чек</th><td>{money(currentCost)}</td><td>{money(newCost)}</td></tr>
        {nutrientLabels.map((label, index) => <tr key={label}>
          <th scope="row">{label}, {nutrientUnits[index]}</th>
          <td>{format(beforeNutrients[index])}</td><td>{format(afterNutrients[index])}</td>
        </tr>)}
        <tr><th scope="row">Разных блюд</th><td>{countRecipes(before)}</td><td>{countRecipes(after)}</td></tr>
      </tbody>
    </table>
    {Boolean(alternative.paid_kopecks) && <p className="settings-note">Уже учтено купленных продуктов на {money(alternative.paid_kopecks ?? 0)}.</p>}
  </div>;
}

function ShoppingProductName({ name, retailer }: { name: string; retailer?: string }) {
  if (retailer !== 'magnit') return name;
  return <a className="shopping-product-link" href={`https://magnit.ru/search?term=${encodeURIComponent(name)}`}
    target="_blank" rel="noreferrer" aria-label={`Найти в Магните: ${name}`}>
    {name} <span aria-hidden="true">↗</span>
  </a>;
}

export function Planner({ account }: { account?: ReactNode }) {
  const signedIn = Boolean(account);
  const showDashboard = signedIn || demoMode;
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
  const [budget, setBudget] = useState('');
  const [mode, setMode] = useState<Mode>('fitness');
  const [cookLimit, setCookLimit] = useState('50');
  const [pantry, setPantry] = useState<Record<string, string>>(readPantry);
  const [pantryIsLocal, setPantryIsLocal] = useState(true);
  const pantryRef = useRef<HTMLDetailsElement>(null);
  const [targets, setTargets] = useState(['2200', '120', '80', '250']);
  const [tolerances, setTolerances] = useState(['5', '5', '5', '5']);
  const [repeat, setRepeat] = useState('');
  const [variety, setVariety] = useState(true);
  const [excluded, setExcluded] = useState<number[]>([]);
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<PlannerResult | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [dirty, setDirty] = useState(false);
  const [day, setDay] = useState(0);
  const [tab, setTab] = useState<'menu' | 'basket'>(() => location.hash === '#basket' ? 'basket' : 'menu');
  const [recipe, setRecipe] = useState<Meal | null>(null);
  const [swap, setSwap] = useState<Swap | null>(null);
  const [swapPending, setSwapPending] = useState(false);
  const [swapError, setSwapError] = useState('');
  const [swapOpen, setSwapOpen] = useState(false);
  const [previewKind, setPreviewKind] = useState<PreviewKind>('meal');
  const [shelf, setShelf] = useState<{ item: BasketItem; pack: Pack } | null>(null);
  const [shelfPrice, setShelfPrice] = useState('');
  const [unavailable, setUnavailable] = useState(false);
  const [shelfEdits, setShelfEdits] = useState<ShelfEdit[]>([]);
  const [receiptTotal, setReceiptTotal] = useState('');
  const [checked, setChecked] = useState<string[]>([]);
  const resultRef = useRef<HTMLDivElement>(null);
  const planLoadVersion = useRef(0);
  const [view, setView] = useState<DashboardView>(() => dashboardView(location.hash, demoMode));
  const library = view === 'saved';
  const [openPantryRequested, setOpenPantryRequested] = useState(false);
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
  const [week, setWeek] = useState<WeekProgress | null>();
  const [trackedWeek, setTrackedWeek] = useState<{ revision: string; planId: string }>();
  const [weekBusy, setWeekBusy] = useState(false);
  const [weekError, setWeekError] = useState('');
  const [stockReview, setStockReview] = useState<Record<string, string> | null>(null);
  const [reviewTrackedStock, setReviewTrackedStock] = useState(false);
  const [history, setHistory] = useState<CompletedWeek[]>();
  const [historyError, setHistoryError] = useState('');
  const [historyVersion, setHistoryVersion] = useState(0);

  useEffect(() => {
    if (!demoMode && pantryIsLocal) {
      try { localStorage.setItem(pantryKey, JSON.stringify(pantry)); } catch { /* Storage is optional. */ }
    }
  }, [pantry, pantryIsLocal]);

  useEffect(() => {
    const change = () => {
      const next = dashboardView(location.hash, demoMode);
      setView(next);
      if (next === 'basket') setTab('basket');
      if (next === 'plan') setTab('menu');
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', change);
    return () => window.removeEventListener('hashchange', change);
  }, []);

  useEffect(() => {
    if (view === 'plan' && openPantryRequested && pantryRef.current) {
      pantryRef.current.open = true;
      pantryRef.current.scrollIntoView({ block: 'center' });
      setOpenPantryRequested(false);
    }
  }, [view, openPantryRequested]);

  useEffect(() => {
    if (!library || !signedIn) return;
    document.getElementById('planner')?.scrollIntoView();
    let active = true;
    setItems(undefined); setLibraryError('');
    api<Saved[]>('/api/saved').then(data => { if (active) setItems(data); })
      .catch(() => { if (active) setLibraryError('Не удалось загрузить рационы. Обнови страницу.'); });
    return () => { active = false; };
  }, [library, signedIn]);

  useEffect(() => {
    if (!signedIn || demoMode) return;
    let active = true;
    const version = planLoadVersion.current;
    async function loadWeek() {
      try {
        const progress = await api<WeekProgress | null>('/api/week');
        if (!active) return;
        setWeek(progress);
        if (progress?.active) {
          const next = await api<RestoredWeek>('/api/week/plan');
          if (!active) return;
          setWeek(next.week);
          if (planLoadVersion.current !== version) return;
          if (next.plan_id) setTrackedWeek({ revision: next.week.revision, planId: next.plan_id });
          fillInputs(next.plan.inputs);
          displayPlan(next);
        }
      } catch {
        if (active) setWeekError('Не удалось загрузить текущую неделю.');
      }
    }
    void loadWeek();
    return () => { active = false; };
  }, [signedIn]);

  useEffect(() => {
    if (!signedIn || demoMode) return;
    let active = true;
    setHistoryError('');
    api<CompletedWeek[]>('/api/week/history')
      .then(data => { if (active) setHistory(data); })
      .catch(() => { if (active) setHistoryError('Не удалось загрузить историю недель.'); });
    return () => { active = false; };
  }, [signedIn, historyVersion]);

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
          setShelfEdits([]); setReceiptTotal('');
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

  function fillInputs(input: Inputs) {
    setPeriod(input.period); setBudget(String(input.budget)); setTargets(input.targets.map(String));
    setTolerances(input.tolerance.map(String)); setRepeat(String(input.max_repeat));
    setVariety(input.variety); setExcluded(input.excluded); setQuery('');
    setMode(input.mode ?? 'fitness'); setCookLimit(String(input.max_cook_minutes ?? 50)); setPantry(input.pantry ?? {});
    setPantryIsLocal(false);
    setRetailer(input.store?.retailer ?? 'magnit'); setCity(input.store?.city ?? '');
    setBranch(input.store?.branch ?? ''); setUseOnline(!input.store || isOnlineStore(input.store));
  }

  function displayPlan(next: PlannerResult) {
    setResult(next); setDay(0); setTab(location.hash === '#basket' ? 'basket' : 'menu');
    setChecked([]); setDirty(false); setShelfEdits([]); setReceiptTotal('');
  }

  async function restore(item: Saved) {
    planLoadVersion.current++;
    setOpening(true); setLibraryError('');
    try {
      const next = await api<Restored>('/api/saved/' + item.id);
      if (location.hash !== '#saved') return;
      fillInputs(next.plan.inputs);
      displayPlan(next);
      setError(''); setSavedTitle(item.title); setSavedId(item.id); setModified(false);
      location.hash = 'planner';
    } catch { setLibraryError('Не удалось открыть рацион. Попробуй ещё раз.'); }
    finally { setOpening(false); }
  }

  function loadCatalog() {
    setCatalogError('');
    if (demoMode) {
      api<DemoData>(`${base}demo.json`).then(data => {
        setDemo(data); setCatalog(data.catalog);
        setResult(current => current ?? data.plans[7]);
      }).catch(() => setCatalogError('Не удалось загрузить готовые примеры.'));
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
  const canReroll = !demoMode && Boolean(result?.plan_id && plan?.inputs) &&
    !dirty && !saving && !pending && !swapPending && !weekBusy && !shelfEdits.length;
  const onlinePlan = Boolean(plan?.store && isOnlineStore({ retailer: plan.store[0], city: plan.store[1], branch: plan.store[2] }));
  const days = menuDays(plan);
  const currentDay = days[day];
  const products = catalog?.products.filter(p => p.name.toLocaleLowerCase('ru').includes(query.toLocaleLowerCase('ru'))) ?? [];
  const selectedRecipe = recipe && catalog?.recipes.find(r => r.id === recipe.recipe_id);
  const basket = plan?.basket ?? [];
  const toBuy = basket.filter(item => item.packs.length > 0);
  const currentWeek = Boolean(trackedWeek && week?.active &&
    trackedWeek.revision === week.revision && trackedWeek.planId === result?.plan_id);
  const completedMeals = currentWeek ? week?.completed_meals ?? [] : [];
  const trackedRemaining = remainingFromMeals(basket, completedMeals);
  const reviewEstimate = reviewTrackedStock ? trackedRemaining : Object.fromEntries(basket.map(item => [item.name, item.leftover]));
  const nextWeekInputs = week?.next_inputs;
  const nextWeekReady = Boolean(nextWeekInputs && result?.plan_id && result.nextWeekRevision === week?.revision);
  const availableStock: StockEntry[] = Object.entries(nextWeekInputs?.pantry ?? pantry).flatMap(([name, value]) => {
    const product = catalog?.products.find(item => item.name === name);
    return product && Number(value) > 0 ? [{ name, quantity: Number(value), unit: product.unit }] : [];
  });
  const predictedStock: StockEntry[] = basket.filter(item => item.leftover > 0).map(item =>
    ({ name: item.name, quantity: item.leftover, unit: item.unit }));
  const activeStoreName = plan?.basket && !plan.store ? 'Справочные цены' : storeOptions.find(shop => shop.code === (plan?.store?.[0] ?? nextWeekInputs?.store?.retailer ?? retailer))?.name ?? 'Магазин';
  const dashboardGoals = (plan?.inputs?.targets ?? nextWeekInputs?.targets ?? targets).map(Number);
  const overviewPeriod = plan?.inputs?.period ?? nextWeekInputs?.period ?? period;
  const draftBudget = Math.max(0, Math.round(Number(nextWeekInputs?.budget ?? budget) * 100)) || 0;
  const demoPlan = demo?.plans[period]?.plan;
  const formBudget = demoMode ? (demoPlan ? ((demoPlan.total_kopecks ?? 0) + (demoPlan.remaining_kopecks ?? 0)) / 100 : '') : budget;
  const homeStock = Object.entries(pantry).filter(([name]) => catalog?.products.some(product => product.name === name));
  const previewTitle = previewTitles[previewKind];
  const actualTotal = Math.round(Number(receiptTotal) * 100);
  const receiptDelta = actualTotal - (plan?.total_kopecks ?? 0);

  function choosePeriod(value: 1 | 7) {
    if (value === period) return;
    setPeriod(value);
    setBudget('');
    markDirty();
  }

  function submitPlan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || pending || swapPending || weekBusy || (!demoMode && !selectedStore)) return;
    void calculate();
  }

  function showTab(next: 'menu' | 'basket') {
    setTab(next);
    if (showDashboard && view === 'basket' && next === 'menu') location.hash = 'planner';
  }

  function editStock() {
    setOpenPantryRequested(true);
    if (nextWeekInputs) { fillInputs(nextWeekInputs); markDirty(); }
    location.hash = 'planner';
  }

  function beginPreview(kind: PreviewKind) {
    setPreviewKind(kind); setSwap(null); setSwapError(''); setSwapOpen(true); setSwapPending(true);
  }

  async function calculate(inputOverride?: Inputs, reroll = false) {
    const previousPlanId = reroll || (!inputOverride && canReroll) ? result?.plan_id : undefined;
    const nextWeekRevision = inputOverride && !reroll ? week?.revision : nextWeekReady && period === 7 ? result?.nextWeekRevision : undefined;
    planLoadVersion.current++;
    setPending(true); setError('');
    try {
      const store = selectedStore ? { retailer: selectedStore.retailer, city: selectedStore.city, branch: selectedStore.branch } : undefined;
      const inputs = inputOverride ?? {
        period, budget, targets, tolerance: tolerances, max_repeat: Number(repeatLimit), variety, excluded, store,
        mode, max_cook_minutes: mode === 'quick' ? Number(cookLimit) : 50,
        pantry: Object.fromEntries(homeStock.filter(([, amount]) => Number(amount) > 0)),
      };
      const next = demoMode ? demo?.plans[period] : await api<Response>('/api/plan', {
        ...inputs, previous_plan_id: previousPlanId,
      });
      if (!next) throw new Error('Готовый пример пока недоступен.');
      if (!next.plan_id && (previousPlanId || (!inputOverride && savedId))) { setError(statusText(next.plan)); return; }
      displayPlan({ ...next, nextWeekRevision }); setModified((!inputOverride || reroll) && Boolean(savedId));
      if (signedIn && next.plan_id && view === 'plan' && !nextWeekRevision) location.hash = 'overview';
      else requestAnimationFrame(() => resultRef.current?.scrollIntoView({ block: innerWidth < 850 ? 'start' : 'nearest' }));
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Не удалось рассчитать меню.'); }
    finally { setPending(false); }
  }

  function rerollPlan() {
    if (canReroll && plan?.inputs) void calculate(plan.inputs, true);
  }

  async function requestSwap(meal: MealType) {
    if (!result?.plan_id || swapPending || weekBusy || completedMeals.some(entry => entry.day === day + 1 && entry.meal === meal)) return;
    beginPreview('meal');
    try {
      const preview = demoMode ? demo?.swaps[`${day + 1}-${meal}`] : await api<Swap>('/api/swap', { plan_id: result.plan_id, day: day + 1, meal, week_revision: currentWeek ? week?.revision : undefined });
      if (!preview) throw new Error('Не удалось загрузить пример замены.');
      setSwap(preview);
    }
    catch (reason) { setSwapError(reason instanceof Error ? reason.message : 'Не удалось найти замену.'); }
    finally { setSwapPending(false); }
  }

  function queueShelfEdit(event: FormEvent) {
    event.preventDefault();
    if (!shelf) return;
    const edit = {
      name: shelf.item.name, size: shelf.pack.size,
      url: shelf.pack.url,
      price_kopecks: unavailable ? null : Math.round(Number(shelfPrice) * 100),
    };
    setShelfEdits(old => {
      const others = old.filter(change => change.name !== edit.name || change.size !== edit.size || change.url !== edit.url);
      return edit.price_kopecks === shelf.pack.price_kopecks ? others : [...others, edit];
    });
    if (unavailable) setChecked(old => old.filter(name => name !== edit.name));
    setShelf(null);
  }

  async function replanShopping() {
    if (!result?.plan_id || !shelfEdits.length || swapPending || weekBusy) return;
    beginPreview('shopping');
    try {
      setSwap(await api<Swap>('/api/shopping', { plan_id: result.plan_id, checked, edits: shelfEdits, week_revision: currentWeek ? week?.revision : undefined }));
    } catch (reason) { setSwapError(reason instanceof Error ? reason.message : 'Не удалось пересчитать покупки.'); }
    finally { setSwapPending(false); }
  }

  async function compareEconomy() {
    if (!result?.plan_id || swapPending || weekBusy || dirty || shelfEdits.length) return;
    beginPreview('economy');
    try {
      setSwap(await api<Swap>('/api/compare', { plan_id: result.plan_id, checked, week_revision: currentWeek ? week?.revision : undefined }));
    } catch (reason) { setSwapError(reason instanceof Error ? reason.message : 'Не удалось сравнить рационы.'); }
    finally { setSwapPending(false); }
  }

  function carryStock() {
    setPantry(Object.fromEntries(basket.filter(item => item.leftover > 0)
      .map(item => [item.name, String(item.leftover)])));
    if (period !== 7) choosePeriod(7);
    setSavedId(''); setSavedTitle(''); setModified(false);
    markDirty();
    if (pantryRef.current) {
      pantryRef.current.open = true;
      pantryRef.current.scrollIntoView({ block: 'center' });
    }
  }

  async function persistWeek(planId: string) {
    const updated = await api<WeekProgress>('/api/week', { plan_id: planId, revision: week?.revision ?? null }, 'PUT');
    setWeek(updated);
    setTrackedWeek({ revision: updated.revision, planId });
  }

  async function startWeek() {
    if (!result?.plan_id || weekBusy || pending) return;
    setWeekBusy(true); setWeekError('');
    try { await persistWeek(result.plan_id); }
    catch (e) { setWeekError(e instanceof Error ? e.message : 'Не удалось сохранить неделю.'); }
    finally { setWeekBusy(false); }
  }

  async function toggleTrackedMeal(dayNumber: number, meal: MealType, eaten: boolean) {
    if (!currentWeek || !week || !result?.plan_id || weekBusy || pending || swapPending) return;
    setWeekBusy(true); setWeekError('');
    try {
      const updated = await api<WeekProgress>('/api/week/meal', { revision: week.revision, day: dayNumber, meal, eaten }, 'PUT');
      setWeek(updated);
      setTrackedWeek({ revision: updated.revision, planId: result.plan_id });
    } catch (reason) { setWeekError(reason instanceof Error ? reason.message : 'Не удалось сохранить отметку.'); }
    finally { setWeekBusy(false); }
  }

  async function openCurrentWeek() {
    if (weekBusy || pending) return;
    planLoadVersion.current++;
    setWeekBusy(true); setWeekError('');
    try {
      const next = await api<RestoredWeek>('/api/week/plan');
      setWeek(next.week);
      if (next.plan_id) setTrackedWeek({ revision: next.week.revision, planId: next.plan_id });
      fillInputs(next.plan.inputs);
      displayPlan(next);
      setSavedId(''); setSavedTitle(''); setModified(false); setError('');
    } catch (e) { setWeekError(e instanceof Error ? e.message : 'Не удалось открыть текущую неделю.'); }
    finally { setWeekBusy(false); }
  }

  function populateStockReview(useTracked: boolean) {
    setReviewTrackedStock(useTracked);
    setStockReview(Object.fromEntries(basket.map(item => [item.name, String(useTracked ? trackedRemaining[item.name] : item.leftover)])));
  }

  function reviewStock() {
    setWeekError('');
    populateStockReview(completedMeals.length > 0);
  }

  async function finishWeek(event: FormEvent) {
    event.preventDefault();
    if (!currentWeek || !week || !stockReview || weekBusy) return;
    setWeekBusy(true); setWeekError('');
    try {
      const next = await api<WeekProgress>('/api/week/finish', {
        revision: week.revision,
        pantry: Object.fromEntries(Object.entries(stockReview).filter(([, amount]) => Number(amount) > 0)),
        receipt_total: receiptTotal === '' ? null : receiptTotal,
      });
      setWeek(next); setTrackedWeek(undefined); setStockReview(null); setResult(null);
      setReceiptTotal(''); setChecked([]); setShelfEdits([]);
      setSavedId(''); setSavedTitle(''); setModified(false);
      setHistory(undefined); setHistoryVersion(version => version + 1);
      location.hash = 'overview';
      window.scrollTo(0, 0);
    } catch (e) { setWeekError(e instanceof Error ? e.message : 'Не удалось завершить неделю.'); }
    finally { setWeekBusy(false); }
  }

  function planNextWeek() {
    if (!nextWeekInputs || pending || weekBusy || saving || swapPending) return;
    fillInputs(nextWeekInputs);
    setOpenPantryRequested(false);
    setError(''); setWeekError(''); setResult(null);
    setSavedId(''); setSavedTitle(''); setModified(false);
    location.hash = 'planner';
    void calculate(nextWeekInputs);
  }

  async function acceptSwap() {
    if (!swap?.proposed || !swap.plan_id) return;
    if (currentWeek) {
      setWeekBusy(true);
      try { await persistWeek(swap.plan_id); }
      catch (e) { setSwapError(e instanceof Error ? e.message : 'Не удалось обновить текущую неделю.'); return; }
      finally { setWeekBusy(false); }
    }
    if (previewKind === 'economy') {
      setMode('economy');
      setReceiptTotal('');
    }
    setModified(Boolean(savedId));
    setResult({ plan: swap.proposed, plan_id: swap.plan_id, nextWeekRevision: result?.nextWeekRevision }); setSwapOpen(false); setSwap(null); setChecked([]);
    setShelfEdits([]);
  }

  function stockFields(items: BasketItem[]) {
    return items.map(item => <label className="week-stock-row" key={item.name}>
      <span>{item.name}</span>
      <span className="input-unit"><input type="number" min="0" max="100000" step={item.unit === 'pc' ? '1' : '0.5'}
        aria-label={`Осталось: ${item.name}`} value={stockReview?.[item.name] ?? ''}
        onChange={event => {
          const amount = event.target.value;
          setStockReview(old => old && ({ ...old, [item.name]: amount }));
        }} /><span>{units[item.unit]}</span></span>
    </label>);
  }

  const weekStatus = <>
    {weekError && !stockReview && <p className="notice error" role="alert">{weekError}</p>}
    {week?.active && (!currentWeek || view === 'overview' || view === 'stock' || view === 'tracker') && <div className="week-banner">
      <div><strong>Текущая неделя</strong>{week.started_on && <p>Начата {dateLabel(week.started_on)}</p>}</div>
      <button type="button" className="nav-cta" disabled={weekBusy || pending || saving || swapPending || (currentWeek && (dirty || shelfEdits.length > 0))}
        onClick={currentWeek ? reviewStock : openCurrentWeek}>{currentWeek ? 'Завершить неделю' : 'Открыть неделю'} <Arrow /></button>
    </div>}
    {nextWeekReady ? <div className="week-banner">
      <div><strong>Рацион на следующую неделю готов</strong><p>Запасы учтены. Нажми «Начать неделю», когда будешь готов вести трекер.</p></div>
      {view !== 'plan' && <a className="nav-cta" href="#planner">Открыть рацион <Arrow /></a>}
    </div> : nextWeekInputs && <div className="week-banner">
      <div><strong>Запасы на следующую неделю</strong><p>{Object.keys(nextWeekInputs.pantry ?? {}).length > 0
        ? `Сохранено позиций ${Object.keys(nextWeekInputs.pantry ?? {}).length}` : 'Все продукты из предыдущей недели использованы.'}</p></div>
      <button type="button" className="nav-cta" disabled={weekBusy || pending || saving || swapPending} onClick={planNextWeek}>
        {pending ? 'Собираем рацион…' : 'Собрать следующую неделю'} <Arrow />
      </button>
    </div>}
  </>;

  const contents = <>
    {library && signedIn ? <section className="planner-shell library">
      <div className="dashboard-heading"><div><h1>Сохранённые <em>рационы</em></h1><p>Мои планы питания</p></div>
        <a className="dashboard-primary" href="#planner">Новый рацион <Arrow /></a></div>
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
    showDashboard && view === 'overview' ? <div className="planner-shell">
      {demoMode && catalogError && <p className="notice error" role="alert">{catalogError} <button type="button" className="text-button" onClick={loadCatalog}>Повторить</button></p>}
      {error && <p className="notice error" role="alert">{error}</p>}
      {plan && !plan.basket && <p className="notice error" role="alert">{statusText(plan)} <a href="#planner" className="text-button">Изменить параметры</a></p>}
      <DashboardOverview plan={plan} days={days} targets={dashboardGoals} budget={draftBudget} period={overviewPeriod}
        storeName={activeStoreName} selectedDay={day} onDay={setDay} stock={predictedStock.length ? predictedStock : availableStock}
        expectedStock={predictedStock.length > 0} actual={receiptTotal === '' ? null : actualTotal} checkedCount={checked.length}
        pending={pending} weekStatus={weekStatus} history={demoMode ? [] : history} historyError={historyError}
        retryHistory={() => setHistoryVersion(version => version + 1)}
        tracker={currentWeek && week?.started_on ? <TrackerSummary days={days} completed={completedMeals} startedOn={week.started_on} /> : undefined} actions={<>
          {result?.plan_id && plan?.inputs && <button type="button" className="dashboard-secondary" disabled={!canReroll}
            onClick={rerollPlan}>{pending ? 'Подбираем меню…' : 'Другой вариант'}</button>}
          {result?.plan_id && days.length === 7 && !currentWeek && week !== undefined &&
            <button type="button" className="dashboard-secondary" disabled={dirty || pending || saving || swapPending || weekBusy || shelfEdits.length > 0}
              onClick={startWeek}>{week?.active ? 'Обновить неделю' : 'Начать неделю'}</button>}
          {signedIn && result?.plan_id && (plan?.mode ?? 'fitness') === 'fitness' &&
            <button type="button" className="dashboard-secondary" disabled={dirty || pending || saving || swapPending || weekBusy || shelfEdits.length > 0} onClick={compareEconomy}>Найти дешевле</button>}
        </>} />
    </div> : signedIn && view === 'tracker' ? <section className="planner-shell">
      <div className="dashboard-heading"><div><h1>Трекер <em>питания</em></h1><p>Отмечай съеденные блюда и следи за КБЖУ.</p></div><a className="dashboard-primary" href="#planner">Открыть рацион <Arrow /></a></div>
      {weekStatus}
      {weekError && currentWeek && <p className="settings-note"><button type="button" className="text-button" disabled={weekBusy} onClick={openCurrentWeek}>Обновить данные недели</button></p>}
      {currentWeek && week?.started_on ? <MealTracker key={week.started_on} days={days} completed={completedMeals} startedOn={week.started_on}
        goals={dashboardGoals} busy={weekBusy || pending || swapPending} onToggle={toggleTrackedMeal} onRecipe={setRecipe} /> : <section className="dashboard-panel tracker-empty">
        <h2>{week === undefined ? 'Загружаем неделю…' : week?.active ? 'Открой текущую неделю' : 'Начни неделю'}</h2>
        <p>{week === undefined ? 'Проверяем сохранённый план.' : week?.active ? 'После открытия ты сможешь просматривать и отмечать приёмы пищи.' : 'Составь рацион на семь дней и начни неделю, чтобы вести трекер.'}</p>
        {week !== undefined && !week?.active && <a className="dashboard-primary" href="#planner">Составить рацион <Arrow /></a>}
      </section>}
    </section> : showDashboard && view === 'stock' ? <section className="planner-shell">
      <div className="dashboard-heading"><div><h1>Домашние <em>запасы</em></h1><p>Продукты, которые можно использовать при планировании.</p></div>
        {!demoMode && <button type="button" className="dashboard-primary" onClick={editStock}>Уточнить запасы <Arrow /></button>}</div>
      {weekStatus}
      <div className="dashboard-stock-columns">
        <section className="dashboard-panel"><div className="dashboard-panel-head"><div><h2>Уже есть дома</h2><p>{availableStock.length} позиций</p></div></div><StockTable entries={availableStock} /></section>
        <section className="dashboard-panel"><div className="dashboard-panel-head"><div><h2>Ожидаемые остатки рациона</h2><p>После выполнения текущего меню</p></div></div><StockTable entries={predictedStock} /></section>
      </div>
    </section> :
    <div className="planner-shell">
      {showDashboard ? <div className="dashboard-heading"><div><h1>{view === 'basket' ? 'Покупки' : 'Планировщик'} <em>{view === 'basket' ? 'на период' : 'рациона'}</em></h1><p>{view === 'basket' ? (demoMode ? 'Список покупок для примера' : 'Список упаковок и сверка цен') : demoMode ? 'Готовые примеры рациона' : 'Настрой цели и бюджет'}</p></div>{view === 'basket' && <a className="dashboard-primary" href="#planner">Параметры рациона <Arrow /></a>}</div>
        : <div className="planner-heading"><div><p className="eyebrow"><span /> Планировщик питания</p><h2>Собери свой <em>рацион.</em></h2></div><p>Открой готовый пример расчёта на день или неделю.</p></div>}
      {weekStatus}
      <div className={`workspace ${showDashboard && view === 'basket' ? 'workspace-basket' : ''}`}>
        {(!showDashboard || view === 'plan') && <form className="settings" onSubmit={submitPlan}>
          {demoMode && <div className="notice" role="status">Демонстрационная версия. Примеры рассчитаны алгоритмом RationOpt. Для изменения параметров и последовательных замен нужен запущенный сервер.</div>}
          {demoMode && catalogError && <p className="notice error">{catalogError} <button type="button" className="text-button" onClick={loadCatalog}>Повторить</button></p>}
          <fieldset disabled={saving || pending || swapPending || weekBusy}>
            <h3>Параметры</h3>
            <p className="field-label">Период</p>
            <div className="segmented" role="group" aria-label="Период расчёта">{([1, 7] as const).map(value => <button key={value} type="button" aria-pressed={period === value} onClick={() => choosePeriod(value)}>{value === 1 ? '1 день' : '7 дней'}</button>)}</div>
            <label className="field-label" htmlFor="budget">{demoMode ? 'Бюджет примера' : period === 1 ? 'Бюджет на день' : 'Бюджет на неделю'}</label>
            <div className="input-unit"><input id="budget" readOnly={demoMode} type="number" min=".01" max="100000000" step="0.01" required value={formBudget} placeholder="Введи сумму" onChange={e => { setBudget(e.target.value); markDirty(); }} /><span>₽</span></div>
            {!demoMode && <div className="store-fields">
              <label className="field-label" htmlFor="retailer">Магазин</label>
              <select id="retailer" className="store-input" value={retailer} onChange={event => { setRetailer(event.target.value); setUseOnline(event.target.value === 'magnit'); setBranch(''); markDirty(); }}>
                {storeOptions.map(store => <option key={store.code} value={store.code}>{store.name}</option>)}
              </select>
              {retailer === 'magnit' && <label className="check-label"><input type="checkbox" checked={useOnline} onChange={event => { setUseOnline(event.target.checked); markDirty(); }} /> Онлайн-каталог без адреса</label>}
              {onlineMode ? <p className="settings-note">Цены и упаковки подбираем автоматически по онлайн-каталогу «Магнита».</p> : <>
                <label className="field-label" htmlFor="city">Город</label>
                <input id="city" className="store-input" list="store-cities" value={city} placeholder="Выбери или введи город" onChange={event => { setCity(event.target.value); setBranch(''); markDirty(); }} />
                <datalist id="store-cities">{cities.map(name => <option key={name} value={name} />)}</datalist>
                {locations.length > 1 && <><label className="field-label" htmlFor="branch">Филиал</label><select id="branch" className="store-input" value={branch} onChange={event => { setBranch(event.target.value); markDirty(); }}><option value="">Выбери адрес</option>{locations.map(location => <option key={location.branch}>{location.branch}</option>)}</select></>}
                {selectedStore && <p className="settings-note">{selectedStore.branch} · {selectedStore.checked_on ? `цены на ${dateLabel(selectedStore.checked_on)}` : 'цены проверим при расчёте'}</p>}
                {storeCatalog && city.trim() && locations.length === 0 && <p className="notice store-notice" role="status">Для этого города и сети пока нет подтверждённых цен.</p>}
              </>}
              {storeError && <p className="settings-note">Каталог магазинов недоступен. <button className="text-button" type="button" onClick={loadStores}>Повторить</button></p>}
            </div>}
            {!demoMode && <>
              <p className="field-label">Режим рациона</p>
              <div className="segmented" role="group" aria-label="Режим рациона">
                {(Object.keys(modes) as Mode[]).map(value => <button key={value} type="button" aria-pressed={mode === value} onClick={() => { setMode(value); markDirty(); }}>{modes[value].label}</button>)}
              </div>
              <p className="settings-note">{modes[mode].description}</p>
              {mode === 'quick' && <><label className="field-label" htmlFor="cook-limit">Время на одно блюдо</label>
                <div className="input-unit"><input id="cook-limit" value={cookLimit} type="number" min="10" max="120" required onChange={event => { setCookLimit(event.target.value); markDirty(); }} /><span>мин</span></div>
              </>}
              <details className="advanced-settings pantry-settings" ref={pantryRef}>
                <summary>Уже есть дома{homeStock.length > 0 && ` · ${homeStock.length}`}</summary>
                <label className="field-label" htmlFor="pantry-product">Добавить продукт</label>
                <select id="pantry-product" className="store-input" value="" onChange={event => {
                  const name = event.target.value;
                  if (name) { setPantry(old => ({ ...old, [name]: '' })); markDirty(); }
                }}>
                  <option value="">Выбери продукт</option>
                  {catalog?.products.filter(product => !Object.hasOwn(pantry, product.name)).map(product => <option key={product.id}>{product.name}</option>)}
                </select>
                {homeStock.map(([name, amount]) => {
                  const unit = catalog?.products.find(product => product.name === name)?.unit ?? '';
                  return <div className="pantry-row" key={name}>
                    <span>{name}</span>
                    <div className="input-unit"><input aria-label={`Запас: ${name}`} type="number" min={unit === 'pc' ? '1' : '0.5'} max="100000" step={unit === 'pc' ? '1' : '0.5'} required value={amount} onChange={event => { setPantry(old => ({ ...old, [name]: event.target.value })); markDirty(); }} /><span>{units[unit]}</span></div>
                    <button className="text-button" type="button" aria-label={`Убрать из запасов: ${name}`} onClick={() => {
                      setPantry(old => Object.fromEntries(Object.entries(old).filter(([product]) => product !== name)));
                      markDirty();
                    }}>Убрать</button>
                  </div>;
                })}
              </details>
            </>}
            <details className="advanced-settings" open={demoMode || undefined}>
              <summary>{demoMode ? 'Параметры примера' : 'Настройки рациона'}</summary>
            <div className="target-head"><h4>Дневные цели КБЖУ</h4><span>Допуск ±%</span></div>
            <div className="target-fields">{nutrientLabels.map((label, index) => <div key={label} className="target-field"><label htmlFor={`target-${index}`}>{label}</label><div className="input-unit"><input id={`target-${index}`} readOnly={demoMode} aria-label={`${label}, дневная цель`} type="number" min={index === 0 ? '.01' : '0'} max="100000" step=".01" required value={targets[index]} onChange={e => { setTargets(values => values.map((value, i) => i === index ? e.target.value : value)); markDirty(); }} /><span>{nutrientUnits[index]}</span></div><div className="input-unit tolerance"><input aria-label={`Допуск: ${label}`} readOnly={demoMode} type="number" min="0" max="100" step=".01" required value={tolerances[index]} onChange={e => { setTolerances(values => values.map((value, i) => i === index ? e.target.value : value)); markDirty(); }} /><span>%</span></div></div>)}</div>
            {period === 7 && <div className="weekly-settings"><label className="field-label" htmlFor="repeat">Максимум повторов блюда</label><select id="repeat" disabled={demoMode} value={repeatLimit} onChange={e => { setRepeat(e.target.value); markDirty(); }}>{[1, 2, 3, 4, 5, 6, 7].map(n => <option value={n} key={n}>{n} {n === 1 ? 'раз' : n < 5 ? 'раза' : 'раз'}</option>)}</select><label className="check-label"><input type="checkbox" disabled={demoMode} checked={variety} onChange={e => { setVariety(e.target.checked); markDirty(); }} /> Разнообразие обедов и ужинов</label></div>}
            {!demoMode && <details className="exclude"><summary>Исключить продукты <span>{excluded.length > 0 ? `${excluded.length} выбрано` : '+'}</span></summary>{catalogError ? <p>{catalogError} <button type="button" className="text-button" onClick={loadCatalog}>Повторить</button></p> : <><input className="search" type="search" placeholder="Поиск продуктов" value={query} onChange={e => setQuery(e.target.value)} /><div className="product-list">{products.map(product => <label key={product.id} className="check-label"><input type="checkbox" checked={excluded.includes(product.id)} onChange={e => { setExcluded(old => e.target.checked ? [...old, product.id] : old.filter(id => id !== product.id)); markDirty(); }} /> {product.name}</label>)}{products.length === 0 && <p>{catalog ? 'Ничего не найдено' : 'Загружаем каталог…'}</p>}</div></>}</details>}
            </details>
          </fieldset>
          <button type="submit" className="pill primary calculate" disabled={saving || pending || swapPending || weekBusy || (demoMode ? !demo : !selectedStore)}>{pending ? 'Рассчитываем меню…' : demoMode ? 'Показать пример' : canReroll ? 'Другой вариант' : 'Составить рацион'} {pending ? <span className="spinner" /> : <Arrow />}</button>
          {!demoMode && !onlineMode && !selectedStore && <button type="button" className="text-button store-switch" onClick={() => { setRetailer('magnit'); setUseOnline(true); setBranch(''); markDirty(); }}>Выбрать онлайн-каталог Магнита</button>}
          {demoMode && <p className="settings-note">Цены ориентировочные{catalog ? ` · ${dateLabel(catalog.as_of)}` : ''}.</p>}
        </form>}
        <div className="results" ref={resultRef} aria-busy={pending}>
          {error && <div className="notice error" role="alert">{error}</div>}
          {!pending && plan?.prices_stale && <div className="notice" role="status">Каталог магазина временно недоступен. Цены взяты из последней проверки за {dateLabel(plan.as_of)}.</div>}
          {pending ? <div className="result-empty"><span className="large-spinner" /><h3>Собираем рацион</h3><p>Проверяем цены каталога и подбираем блюда в пределах бюджета.</p></div> : !plan ? <div className="result-empty"><img src={`${base}images/meals.webp`} alt="Пример блюд на день" /><h3>{demoMode ? 'Пример рациона' : 'Твой план — здесь'}</h3><p>{demoMode ? 'Выбери период, чтобы посмотреть меню, рецепты и список продуктов.' : 'После расчёта появятся меню и список покупок с ценами.'}</p></div> : !plan.basket || !currentDay ? <div className="result-empty result-failed" role="status"><span className="status-icon">!</span><h3>Пока нет подходящего плана</h3><p>{statusText(plan)}</p>{plan.mode === 'quick' && <p>Попробуй увеличить время на одно блюдо.</p>}{plan.missing_prices && plan.missing_prices.length > 0 && <p>Нет цен: {plan.missing_prices.join(', ')}.</p>}</div> : <>
            {dirty && <div className="notice" role="status">{demoMode ? 'Выбран другой период. Покажи пример заново, чтобы обновить меню.' : 'Параметры изменились. Рассчитай меню заново, чтобы обновить результат.'}</div>}
            <div className="result-top"><div><p className="result-label">{demoMode && 'Пример · '}{plan.store ? `${storeOptions.find(shop => shop.code === plan.store?.[0])?.name ?? plan.store[0]} · ${plan.store[1]}` : demoMode ? (plan.status === 'optimal' ? 'Оптимальный вариант' : 'Допустимый вариант') : 'Справочные цены RationOpt'}{!demoMode && plan.mode && ` · ${modes[plan.mode].label}`}</p><h3>{days.length === 7 ? 'Меню на неделю' : 'Меню на день'}</h3></div><div className="bill"><span>{plan.store ? 'Общий чек' : 'Ориентировочная стоимость'}</span><strong>{money(plan.total_kopecks ?? 0)}</strong><small>Остаток бюджета {money(plan.remaining_kopecks ?? 0)}</small></div></div>
            {!demoMode && result?.plan_id && days.length === 7 && week !== undefined && <div className="week-actions">
              {currentWeek && <span>Текущая неделя</span>}
              <button type="button" className="nav-cta" disabled={dirty || pending || saving || swapPending || weekBusy || shelfEdits.length > 0}
                onClick={currentWeek ? reviewStock : startWeek}>{currentWeek ? 'Завершить неделю' : week?.active ? 'Обновить текущую неделю' : 'Начать неделю'}</button>
            </div>}
            {!demoMode && result?.plan_id && (plan.mode ?? 'fitness') === 'fitness' &&
              <button type="button" className="nav-cta economy-button" disabled={dirty || saving || swapPending || shelfEdits.length > 0}
                title={shelfEdits.length > 0 ? 'Сначала примени или сбрось поправки к покупкам' : undefined}
                onClick={compareEconomy}>Найти дешевле <Arrow /></button>}
            {!demoMode && result?.plan_id && (savedTitle
              ? <div className="menu-edit">
                  <a href="#saved" className="saved-label">{modified ? 'Есть изменения' : '✓ Сохранено'} · {savedTitle}</a>
                  {modified && <div className="menu-options">
                    <button className="pill primary" disabled={saving || dirty || swapPending} onClick={updateMenu}>{saving ? 'Сохраняем…' : 'Сохранить изменения'}</button>
                    <button className="text-button" disabled={saving || dirty || swapPending} onClick={() => { setSaveError(''); setTitle((savedTitle + ' — копия').slice(0, 80)); }}>Сохранить как новый</button>
                  </div>}
                </div>
              : <button className="nav-cta save-menu" disabled={swapPending} onClick={() => {
                  setSaveError(''); setTitle(days.length === 7 ? 'Меню на неделю' : 'Меню на день');
                }}>Сохранить рацион</button>)}
            {plan.status === 'feasible' && <p className="notice">Найден допустимый план. Оптимальность не доказана за отведённое время.</p>}
            <div className="result-tabs" role="group" aria-label="Раздел результатов"><button type="button" aria-pressed={tab === 'menu'} onClick={() => showTab('menu')}>Меню</button><button type="button" aria-pressed={tab === 'basket'} onClick={() => showTab('basket')}>Покупки <span>{toBuy.length}</span></button></div>
            {tab === 'menu' ? <div className="menu-result">
              {days.length > 1 && <div className="day-tabs" role="group" aria-label="Дни недели">{days.map((_, i) => <button type="button" key={i} aria-pressed={day === i} onClick={() => setDay(i)}>День {i + 1}</button>)}</div>}
              <NutrientRow values={currentDay.nutrients} />
              <div className="meal-list">{currentDay.meals.map(meal => <article className="meal" key={meal.meal}><div className="meal-main"><p className="meal-type">{mealNames[meal.meal]}</p><button className="recipe-name" onClick={() => setRecipe(meal)}>{meal.name} <span>↗</span></button><div className="meal-details">{format(meal.portions)} порц. · {format(meal.nutrients[0])} ккал · Б {format(meal.nutrients[1])} · Ж {format(meal.nutrients[2])} · У {format(meal.nutrients[3])}{meal.cook_minutes && ` · ≈ ${meal.cook_minutes} мин`}</div></div>{completedMeals.some(entry => entry.day === day + 1 && entry.meal === meal.meal) ? <a href="#tracker" className="swap-button tracked-meal-label">✓ Съедено</a> : (!demoMode || result?.plan_id === 'demo-week') && <button className="swap-button" type="button" disabled={dirty || swapPending || saving || weekBusy} onClick={() => requestSwap(meal.meal)}><span aria-hidden="true">↻</span> Заменить</button>}</article>)}</div>
              <p className="result-footnote">Нажми на название блюда, чтобы открыть состав и рецепт.</p>
              {demoMode && result?.plan_id === 'demo-replacement' && <p className="result-footnote">Для просмотра другой замены открой исходный пример заново.</p>}
            </div> : <div className="basket-result">
              {toBuy.length > 0 && <p className="basket-progress">{checked.length} из {toBuy.length} продуктов отмечено</p>}
              {shelfEdits.length > 0 && <div className="basket-edits">
                <button type="button" className="pill primary" disabled={dirty || saving || swapPending} onClick={replanShopping}>Пересчитать покупки · {shelfEdits.length} <Arrow /></button>
                <button type="button" className="text-button" disabled={saving || swapPending} onClick={() => setShelfEdits([])}>Сбросить поправки</button>
              </div>}
              <div className="basket-table">{toBuy.map(item => {
                const purchased = checked.includes(item.name);
                const missing = shelfEdits.some(edit => edit.name === item.name && edit.price_kopecks === null);
                return <div className={`basket-row ${purchased ? 'checked' : ''}`} key={item.name}>
                  <input type="checkbox" aria-label={`Отметить покупку: ${item.name}`} checked={purchased} disabled={missing} onChange={event => {
                    const checkedNow = event.target.checked;
                    setChecked(old => checkedNow ? [...old, item.name] : old.filter(value => value !== item.name));
                  }} />
                  <div>
                    {!plan.store && <strong>{item.name}</strong>}
                    {item.packs.map(pack => {
                      const edit = shelfEdits.find(change => change.name === item.name && change.size === pack.size && change.url === pack.url);
                      return <div key={pack.size}>
                        {(pack.title || plan.store) && <strong><ShoppingProductName
                          name={pack.title ?? item.name} retailer={plan.store?.[0]} /></strong>}
                        <span>{pack.count} × {format(pack.size)} {units[item.unit]} · {money(pack.price_kopecks)} за упаковку
                          {plan.shopping?.edits.some(correction => correction.name === item.name && correction.size === pack.size &&
                            (correction.url == null || correction.url === pack.url)) && ' · цена с полки'}</span>
                        {edit && <span className="queued-edit">{edit.price_kopecks === null ? 'Нет в магазине' : `Цена с полки ${money(edit.price_kopecks)}`} · к пересчёту</span>}
                        {!demoMode && plan.store && <button type="button" className="text-button shelf-action" disabled={dirty || saving || swapPending} aria-label={`Цена или наличие: ${pack.title ?? item.name}, ${pack.size} ${units[item.unit]}`} onClick={() => {
                          setShelf({ item, pack });
                          setShelfPrice(String((edit?.price_kopecks ?? pack.price_kopecks) / 100));
                          setUnavailable(edit?.price_kopecks === null);
                        }}>Цена или наличие</button>}
                      </div>;
                    })}
                    {Boolean(item.from_home) && <span>Из домашних запасов {format(item.from_home ?? 0)} {units[item.unit]}</span>}
                    <span>Останется {format(item.leftover)} {units[item.unit]}</span>
                  </div>
                  <b>{money(item.cost_kopecks)}</b>
                </div>;
              })}</div>
              {plan.shopping && plan.shopping.purchased.length > 0 && <details className="exclude shopping-summary">
                <summary>Уже куплено <span>{money(plan.paid_kopecks ?? 0)}</span></summary>
                {plan.shopping.purchased.flatMap((item, index) => item.packs.map(pack => <p key={`${index}-${pack.size}`}>
                  {pack.count} × <ShoppingProductName name={pack.title ?? item.name} retailer={plan.store?.[0]} />, {format(pack.size)} {units[item.unit]} · {money(pack.count * pack.price_kopecks)}
                </p>))}
              </details>}
              {basket.some(item => !item.packs.length && item.from_home) && <details className="exclude shopping-summary">
                <summary>Используем из домашних запасов</summary>
                {basket.filter(item => !item.packs.length && item.from_home).map(item => <p key={item.name}>{item.name} · {format(item.from_home ?? 0)} {units[item.unit]}</p>)}
              </details>}
              <div className="basket-total"><span>Итого за все покупки</span><strong>{money(plan.total_kopecks ?? 0)}</strong></div>
              {!demoMode && plan.store && <details className="exclude shopping-summary receipt-summary" open={receiptTotal !== '' || undefined}>
                <summary>Сверить с чеком</summary>
                <label className="field-label" htmlFor="receipt-total">Фактически заплачено за продукты из списка</label>
                <div className="input-unit"><input id="receipt-total" type="number" min="0" max="100000000" step=".01" value={receiptTotal} onChange={event => setReceiptTotal(event.target.validity.valid ? event.target.value : receiptTotal)} /><span>₽</span></div>
                {receiptTotal !== '' && <p role="status">{receiptDelta === 0 ? 'Сумма совпала с расчётом.' :
                  `По чеку на ${money(Math.abs(receiptDelta))} ${receiptDelta > 0 ? 'дороже' : 'дешевле'} расчёта.`}</p>}
              </details>}
              {!demoMode && days.length === 1 && basket.some(item => item.leftover > 0) && <div className="carry-stock">
                <button type="button" className="text-button" disabled={dirty || saving || swapPending} onClick={carryStock}>Перенести остатки на следующую неделю</button>
                <p className="settings-note">Добавим ожидаемые остатки после этого меню. Количество можно уточнить перед расчётом.</p>
              </div>}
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
    {!showDashboard && <footer className="planner-footer"><Brand /><span>Планирование питания с учётом бюджета и КБЖУ.</span><a href={base}>На главную</a></footer>}
    {recipe && <Modal title={recipe.name} onClose={() => setRecipe(null)}><p className="dialog-subtitle">{format(recipe.portions)} порц. · {mealNames[recipe.meal]}</p><NutrientRow values={recipe.nutrients} /><h4>Ингредиенты</h4><div className="ingredients">{Object.entries(recipe.ingredients).map(([name, qty]) => <div key={name}><span>{name}</span><b>{format(qty)} {units[catalog?.products.find(product => product.name === name)?.unit ?? ''] ?? ''}</b></div>)}</div><h4>Приготовление</h4><p className="instructions">{selectedRecipe?.instructions ?? 'Инструкция пока недоступна.'}</p>{selectedRecipe?.source_url && <a className="text-button" href={selectedRecipe.source_url} target="_blank" rel="noreferrer">Источник идеи рецепта ↗</a>}</Modal>}
    {shelf && <Modal title="Цена и наличие в магазине" onClose={() => setShelf(null)}>
      <p className="dialog-subtitle">{shelf.pack.title ?? shelf.item.name} · {format(shelf.pack.size)} {units[shelf.item.unit]}</p>
      <form onSubmit={queueShelfEdit}>
        <label className="check-label"><input type="checkbox" checked={unavailable} onChange={event => setUnavailable(event.target.checked)} /> Этого товара нет в магазине</label>
        <label className="field-label" htmlFor="shelf-price">Цена за упаковку</label>
        <div className="input-unit"><input id="shelf-price" type="number" min=".01" max="1000000" step=".01" required disabled={unavailable} value={shelfPrice} onChange={event => setShelfPrice(event.target.value)} /><span>₽</span></div>
        <div className="dialog-actions">
          <button className="pill primary">Добавить поправку <Arrow /></button>
          <button type="button" className="pill outline" onClick={() => setShelf(null)}>Отмена</button>
        </div>
      </form>
    </Modal>}
    {stockReview && <Modal title="Завершить неделю" onClose={() => { if (!weekBusy) setStockReview(null); }}>
      <form onSubmit={finishWeek}>
        <div className="week-receipt">
          <label className="field-label" htmlFor="week-receipt">Фактически потрачено за неделю</label>
          <div className="input-unit"><input id="week-receipt" type="number" min="0" max="100000000" step=".01" value={receiptTotal}
            onChange={event => setReceiptTotal(event.target.value)} placeholder="Сумма по чекам" disabled={weekBusy} /><span>₽</span></div>
          <p className="settings-note">Расчётная корзина — {money(plan?.total_kopecks ?? 0)}. Если оставить поле пустым, используем эту сумму в истории с пометкой «По расчёту».</p>
        </div>
        <p className="dialog-subtitle">Подтверди, сколько продуктов у тебя осталось. Эти запасы войдут в расчёт следующей недели.</p>
        {completedMeals.length > 0 && <div className="notice tracker-stock-review">
          <strong>{reviewTrackedStock ? `Остатки по трекеру · отмечено ${completedMeals.length} из 21` : 'Остатки после всего меню'}</strong>
          <p>Оценка предполагает, что все продукты из корзины куплены. Уточни фактическое количество.</p>
          <button type="button" className="text-button" disabled={weekBusy} onClick={() => populateStockReview(!reviewTrackedStock)}>{reviewTrackedStock ? 'Пересчитать по всему меню' : 'Пересчитать по отмеченным блюдам'}</button>
        </div>}
        {stockFields(basket.filter(item => reviewEstimate[item.name] > 0))}
        {basket.some(item => reviewEstimate[item.name] === 0) && <details className="exclude shopping-summary">
          <summary>Остальные продукты</summary>
          {stockFields(basket.filter(item => reviewEstimate[item.name] === 0))}
        </details>}
        {weekError && <p className="notice error" role="alert">{weekError}</p>}
        <div className="dialog-actions">
          <button className="pill primary" disabled={weekBusy}>{weekBusy ? 'Сохраняем…' : 'Завершить и сохранить'}</button>
          <button type="button" className="pill outline" disabled={weekBusy} onClick={() => setStockReview(null)}>Отмена</button>
        </div>
      </form>
    </Modal>}
    {swapOpen && <Modal title={previewTitle} onClose={() => { if (!weekBusy) setSwapOpen(false); }}>
      {swapPending ? <div className="swap-loading"><span className="large-spinner" /><p>Пересчитываем меню, бюджет и КБЖУ…</p></div> : swapError ? <p className="notice error" role="alert">{swapError}</p> : swap?.proposed ? <>
        {previewKind === 'economy' && plan ? <PlanComparison current={plan} alternative={swap.proposed} /> :
          <div className="swap-cost"><span>Новый чек</span><strong>{money(swap.new_kopecks ?? 0)}</strong><small>{(swap.delta_kopecks ?? 0) > 0 ? '+' : ''}{money(swap.delta_kopecks ?? 0)}</small></div>}
        {swap.status === 'feasible' && <p className="notice">Найден допустимый план. Оптимальность не доказана за отведённое время.</p>}
        {swap.changes?.length ? <details className="exclude shopping-summary" open={previewKind !== 'economy' || undefined}>
          <summary>Изменения меню <span>{swap.changes.length}</span></summary>
          {swap.changes.map(change => <div className="swap-change" key={`${change.day}-${change.meal}`}>
            <span>День {change.day} · {mealNames[change.meal]}</span>
            <del>{change.before.name} × {format(change.before.portions)}</del>
            <strong>{change.after.name} × {format(change.after.portions)}</strong>
          </div>)}
        </details> : <p>Меню остаётся прежним.</p>}
        {Boolean(swap.nutrition_changes?.length) && <details className="exclude shopping-summary"><summary>Изменения КБЖУ по дням</summary>
          {swap.nutrition_changes?.map(change => <p key={change.day}><strong>День {change.day}</strong> · {change.after.map((value, i) => `${nutrientLabels[i]} ${format(change.before[i])} → ${format(value)} ${nutrientUnits[i]}`).join(' · ')}</p>)}
        </details>}
        {previewKind !== 'meal' ? <details className="exclude shopping-summary"><summary>Новый список покупок</summary>
          {swap.proposed.basket?.flatMap(item => item.packs.map(pack => <p key={`${item.name}-${pack.size}`}>{pack.count} × {pack.title ?? item.name}, {format(pack.size)} {units[item.unit]} · {money(pack.price_kopecks * pack.count)}</p>))}
          {Boolean(swap.proposed.paid_kopecks) && <p>Уже оплачено · {money(swap.proposed.paid_kopecks ?? 0)}</p>}
        </details> : Boolean(swap.package_changes?.length) && <details className="exclude shopping-summary"><summary>Изменения покупок</summary>
          {swap.package_changes?.map(item => <p key={`${item.name}-${item.size}-${item.url ?? ''}`}>{item.delta > 0 ? '+' : ''}{item.delta} уп. {item.title || item.name}, {item.size} {units[item.unit]}</p>)}
        </details>}
        <div className="dialog-actions"><button className="pill primary" disabled={weekBusy} onClick={acceptSwap}>{previewKind === 'economy' ? 'Выбрать «Эконом»' : 'Применить'} <Arrow /></button><button className="pill outline" disabled={weekBusy} onClick={() => setSwapOpen(false)}>Отмена</button></div>
      </> : swap ? <p className="notice" role="status">{statusText(swap)}</p> : null}
    </Modal>}
  </>;
  return <main className="planner" id="planner">{showDashboard ? <DashboardShell view={view} demo={demoMode} account={demoMode ? <a className="nav-cta" href="?landing">О сервисе</a> : account}>{contents}</DashboardShell>
    : <><header className="planner-nav"><a href={base} aria-label="В начало"><Brand /></a><a href={base} className="back-link">← На главную</a></header>{contents}</>}</main>;
}
