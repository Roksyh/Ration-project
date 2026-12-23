import { useState, type ReactNode } from 'react';
import { ArrowDownRight, ArrowUpRight, Bookmark, CalendarDays, CircleDollarSign, ClipboardCheck, CookingPot, LayoutGrid, Package, Plus, ShoppingBasket, Target, TrendingUp, Utensils } from 'lucide-react';
import { Brand } from './Story';
import type { Day, Plan } from './Planner';
import { dateLabel, format, money, mealNames, nutrientLabels, nutrientUnits, units } from './plannerMetrics';
import { spendingForecast } from './spendingForecast';
import './dashboard.css';

export type DashboardView = 'overview' | 'plan' | 'tracker' | 'basket' | 'stock' | 'saved';

export const dashboardLinks: { id: DashboardView; hash: string; label: string; icon: typeof LayoutGrid }[] = [
  { id: 'overview', hash: '#overview', label: 'Обзор', icon: LayoutGrid },
  { id: 'plan', hash: '#planner', label: 'Рацион', icon: CalendarDays },
  { id: 'tracker', hash: '#tracker', label: 'Трекер', icon: ClipboardCheck },
  { id: 'basket', hash: '#basket', label: 'Покупки', icon: ShoppingBasket },
  { id: 'stock', hash: '#stock', label: 'Запасы', icon: Package },
  { id: 'saved', hash: '#saved', label: 'Мои рационы', icon: Bookmark },
];

const demoLinks = dashboardLinks.filter(link => link.id !== 'tracker' && link.id !== 'saved');

export function dashboardView(hash: string, demo = false): DashboardView {
  return (demo ? demoLinks : dashboardLinks).find(link => link.hash === hash)?.id ?? 'overview';
}

export function DashboardShell({ view, account, demo = false, children }: { view: DashboardView; account: ReactNode; demo?: boolean; children: ReactNode }) {
  const links = demo ? demoLinks : dashboardLinks;
  const workspace = demo ? 'Демо RationOpt' : 'Личный кабинет';
  return <div className="account-dashboard">
    <aside className="dashboard-sidebar">
      <a href="#overview" className="dashboard-brand" aria-label="RationOpt, обзор"><Brand /><span className="dashboard-brand-compact" aria-hidden="true">r<b>.</b></span></a>
      <nav className="dashboard-nav" aria-label="Навигация по кабинету">
        {links.map(({ id, hash, label, icon: Icon }) =>
          <a key={id} href={hash} aria-current={view === id ? 'page' : undefined}>
            <Icon size={19} strokeWidth={1.8} aria-hidden="true" /><span>{label}</span>
          </a>
        )}
      </nav>
      <div className="dashboard-side-footer"><span className="dashboard-status-dot" /> {workspace}</div>
    </aside>
    <div className="dashboard-content">
      <header className="dashboard-topbar"><div className="dashboard-breadcrumb">{workspace} <span>/</span> <b>{links.find(link => link.id === view)?.label}</b></div>{account}</header>
      {children}
    </div>
  </div>;
}

function Metric({ label, value, note, icon: Icon, accent = false }: { label: string; value: string; note: string; icon: typeof LayoutGrid; accent?: boolean }) {
  return <article className={`dashboard-metric ${accent ? 'metric-accent' : ''}`}>
    <div className="dashboard-metric-heading"><span>{label}</span><Icon size={17} strokeWidth={1.8} aria-hidden="true" /></div>
    <strong>{value}</strong><small>{note}</small>
  </article>;
}

function NutritionChart({ days, targets, period, selectedDay, onDay }: { days: Day[]; targets: number[]; period: 1 | 7; selectedDay: number; onDay: (day: number) => void }) {
  const [metric, setMetric] = useState(0);
  const target = targets[metric];
  const values = days.map(day => day.nutrients[metric]);
  const max = Math.max(1, Number.isFinite(target) ? target * 1.15 : 0, ...values.map(value => value * 1.08));
  const hasTarget = Number.isFinite(target) && target > 0;
  const displayDays = days.length || period;
  return <section className="dashboard-panel nutrition-chart" aria-labelledby="nutrition-chart-title">
    <div className="dashboard-panel-head"><div><h2 id="nutrition-chart-title">Питание по дням</h2><p>{days.length ? `Цель и показатели на ${days.length} дн.` : 'Показатели рассчитанного меню'}</p></div><div className="chart-filter" role="group" aria-label="Показатель КБЖУ">{nutrientLabels.map((label, index) => <button key={label} type="button" aria-pressed={metric === index} onClick={() => setMetric(index)}>{label}</button>)}</div></div>
    <div className="chart-meta"><span><i className="chart-legend-actual" /> Рацион</span>{hasTarget && <span><i className="chart-legend-target" /> Цель {format(target)} {nutrientUnits[metric]}</span>}</div>
    <div className="nutrition-plot">
      <div className="chart-scale" aria-hidden="true">{[1, .75, .5, .25, 0].map((fraction, index) => <span key={index}>{format(max * fraction, 0)}</span>)}</div>
      <div className="chart-area">
        <div className="chart-gridlines" aria-hidden="true">{[1, .75, .5, .25, 0].map((fraction, index) => <i key={index} style={{ bottom: `${fraction * 100}%` }} />)}</div>
        {hasTarget && <div className="chart-target-line" style={{ bottom: `${Math.min(100, target / max * 100)}%` }} aria-hidden="true" />}
        <div className="chart-bars" style={{ gridTemplateColumns: `repeat(${displayDays}, minmax(0, 1fr))` }}>
          {days.length ? values.map((value, index) => <button type="button" className={`chart-bar ${index === selectedDay ? 'selected' : ''}`} key={index}
            aria-label={`День ${index + 1}, ${nutrientLabels[metric]} ${format(value)} ${nutrientUnits[metric]}`} aria-pressed={index === selectedDay} onClick={() => onDay(index)}>
            <span className="chart-bar-fill" style={{ height: `${value / max * 100}%` }}><span>{format(value, metric === 0 ? 0 : 1)}</span></span>
          </button>) : <div className="chart-empty">После расчёта здесь появится график рациона.</div>}
        </div>
      </div>
      <div className="chart-day-labels" style={{ gridTemplateColumns: `repeat(${displayDays}, minmax(0, 1fr))` }}>{Array.from({ length: displayDays }, (_, index) => <span key={index}>{index + 1} д.</span>)}</div>
    </div>
  </section>;
}

function BudgetCard({ cost, budget }: { cost: number | null; budget: number }) {
  const percentage = cost !== null && budget > 0 ? Math.max(0, cost / budget * 100) : 0;
  const fill = Math.min(100, percentage);
  return <section className="dashboard-panel dashboard-budget" aria-labelledby="dashboard-budget-title">
    <div className="dashboard-panel-head"><div><h2 id="dashboard-budget-title">Бюджет</h2><p>На выбранный период</p></div><CircleDollarSign size={20} strokeWidth={1.6} aria-hidden="true" /></div>
    <div className="budget-gauge" style={{ background: `conic-gradient(var(--dashboard-green) 0% ${fill}%, var(--dashboard-track) ${fill}% 100%)` }}>
      <div className="budget-gauge-center"><strong>{cost === null ? '—' : `${format(percentage, 0)}%`}</strong><span>от бюджета</span></div>
    </div>
    <div className="dashboard-budget-values"><div><span>Корзина</span><strong>{cost === null ? '—' : money(cost)}</strong></div><div><span>Лимит</span><strong>{budget > 0 ? money(budget) : '—'}</strong></div></div>
    <a className="dashboard-card-link" href="#basket">Список покупок <ArrowUpRight size={15} aria-hidden="true" /></a>
  </section>;
}

export type StockEntry = { name: string; quantity: number; unit: string };

export type CompletedWeek = {
  id: string;
  started_on: string;
  finished_on: string;
  budget_kopecks: number;
  planned_kopecks: number;
  receipt_kopecks: number | null;
  tracked_meals?: number | null;
};

function monthLabel(month: string) {
  return new Date(`${month}-01T12:00:00`).toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' });
}

function MonthlyForecast({ history, today }: { history: CompletedWeek[]; today: Date }) {
  const forecast = spendingForecast(history, today);
  return <section className="history-forecast" aria-labelledby="forecast-title">
    <div className="forecast-heading"><h3 id="forecast-title"><TrendingUp size={17} strokeWidth={1.8} aria-hidden="true" /> Прогноз расходов</h3>
      {forecast && <span>До конца месяца {forecast.remainingDays} дн.</span>}
    </div>
    {forecast ? <>
      <div className="forecast-totals">
        <div className="forecast-total"><span>Ожидаемый итог месяца</span><strong>{money(forecast.total)}</strong></div>
        <div><span>С завтрашнего дня до конца месяца</span><strong>{money(forecast.remaining)}</strong></div>
        <div><span>Средние расходы за неделю</span><strong>{money(forecast.weeklyAverage)}</strong></div>
      </div>
      <div className="forecast-meter" aria-hidden="true">
        {forecast.total > 0 && <><i className="forecast-recorded" style={{ width: `${forecast.recorded / forecast.total * 100}%` }} />
          <i className="forecast-unclosed" style={{ width: `${forecast.unclosed / forecast.total * 100}%` }} />
          <i className="forecast-remaining" style={{ width: `${forecast.remaining / forecast.total * 100}%` }} /></>}
      </div>
      <div className="forecast-breakdown">
        <span><i className="forecast-recorded" /> Учтено в истории <b>{money(forecast.recorded)}</b></span>
        {forecast.unclosedDays > 0 && <span><i className="forecast-unclosed" /> Оценка незакрытого периода ({forecast.unclosedDays} дн.) <b>{money(forecast.unclosed)}</b></span>}
        <span><i className="forecast-remaining" /> Ожидается до конца месяца <b>{money(forecast.remaining)}</b></span>
      </div>
      <p className="forecast-note">Недель в расчёте — {forecast.sampleSize} (последние завершённые). По чекам — {forecast.receiptCount}, по расчёту — {forecast.sampleSize - forecast.receiptCount}.{forecast.unclosedDays > 0 && ' Незакрытые дни оценены по средним расходам.'}</p>
    </> : <p className="forecast-note">Заверши первую неделю, чтобы получить прогноз расходов.</p>}
  </section>;
}

type HistoryPoint = CompletedWeek & { cost: number; saved: number };

const chartRubles = new Intl.NumberFormat('ru-RU', { notation: 'compact', maximumFractionDigits: 1 });

function WeeklySpendingChart({ weeks }: { weeks: HistoryPoint[] }) {
  const [selectedId, setSelectedId] = useState<string>();
  const chronological = [...weeks].reverse();
  const selected = chronological.find(week => week.id === selectedId) ?? chronological[chronological.length - 1];
  const highest = Math.max(100, ...weeks.flatMap(week => [week.cost, week.saved]));
  const lowest = Math.min(0, ...weeks.map(week => week.saved));
  const roughStep = Math.max(highest, -lowest) / 4;
  const magnitude = 10 ** Math.floor(Math.log10(roughStep));
  const step = Math.max(100, Math.ceil(roughStep / magnitude) * magnitude);
  const upper = Math.ceil(highest / step) * step;
  const lower = Math.floor(lowest / step) * step;
  const range = upper - lower;
  const position = (value: number) => (value - lower) / range * 100;
  const ticks = Array.from({ length: Math.round(range / step) + 1 }, (_, index) => lower + index * step);

  function bar(value: number, kind: string) {
    return <span aria-hidden="true" className={`history-chart-bar ${kind}`} style={{
      bottom: `${position(Math.min(0, value))}%`, height: `${Math.abs(value) / range * 100}%`,
    }} />;
  }

  return <section className="history-chart" aria-labelledby="history-chart-title">
    <div className="history-chart-heading"><h3 id="history-chart-title">Динамика по неделям</h3>
      <div className="history-chart-legend">
        <span><i className="history-legend-expense" />Расходы</span><span><i className="history-legend-saving" />Экономия</span>
        {lowest < 0 && <span><i className="history-legend-overrun" />Перерасход</span>}
      </div>
    </div>
    <div className="history-chart-scroll">
      <div className="history-chart-plot" style={{ minWidth: `${chronological.length * 86 + 56}px` }}>
        <div className="history-chart-axis" aria-hidden="true">
          {ticks.map(value => <span key={value} style={{ bottom: `${position(value)}%` }}>{chartRubles.format(value / 100)} ₽</span>)}
        </div>
        <div className="history-chart-area">
          <div className="history-chart-grid" aria-hidden="true">{ticks.map(value => <i key={value} className={value === 0 ? 'history-chart-zero' : ''} style={{ bottom: `${position(value)}%` }} />)}</div>
          <div className="history-chart-columns" style={{ gridTemplateColumns: `repeat(${chronological.length}, minmax(0, 1fr))` }}>
            {chronological.map((week, index) => <button key={week.id} type="button" className={`history-chart-week ${week.receipt_kopecks === null ? 'history-chart-estimated' : ''}`}
              aria-pressed={week.id === selected.id} aria-label={`Неделя ${index + 1}, ${dateLabel(week.finished_on)}, расходы ${money(week.cost)}, ${week.saved < 0 ? 'перерасход' : 'экономия'} ${money(Math.abs(week.saved))}, ${week.receipt_kopecks === null ? 'по расчёту' : 'по чеку'}`}
              onClick={() => setSelectedId(week.id)}>
              {bar(week.cost, 'history-chart-expense')}{bar(week.saved, week.saved < 0 ? 'history-chart-overrun' : 'history-chart-saving')}
            </button>)}
          </div>
        </div>
        <div className="history-chart-labels" aria-hidden="true" style={{ gridTemplateColumns: `repeat(${chronological.length}, minmax(0, 1fr))` }}>
          {chronological.map((week, index) => <span key={week.id}><b>Неделя {index + 1}</b><small>{dateLabel(week.finished_on).slice(0, 5)}</small></span>)}
        </div>
      </div>
    </div>
    <div className="history-chart-detail" aria-live="polite">
      <div><b>{dateLabel(selected.started_on)} – {dateLabel(selected.finished_on)}</b><small>{selected.receipt_kopecks === null ? 'По расчёту' : 'По чеку'}</small></div>
      <div><small>Расходы</small><b>{money(selected.cost)}</b></div>
      <div className={selected.saved < 0 ? 'history-overspent' : 'history-saved'}><small>{selected.saved < 0 ? 'Перерасход' : 'Экономия'}</small><b>{money(Math.abs(selected.saved))}</b></div>
    </div>
    {weeks.some(week => week.receipt_kopecks === null) && <p className="history-chart-note">Штриховка — стоимость по расчёту.</p>}
  </section>;
}

function MonthlyHistory({ history, error, retry }: { history: CompletedWeek[] | undefined; error: string; retry: () => void }) {
  const today = new Date();
  const currentMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
  const [month, setMonth] = useState(currentMonth);
  const months = [...new Set([currentMonth, ...(history ?? []).map(week => week.finished_on.slice(0, 7))])].sort().reverse();
  const weeks = (history ?? []).filter(week => week.finished_on.startsWith(month)).map(week => {
    const cost = week.receipt_kopecks ?? week.planned_kopecks;
    return { ...week, cost, saved: week.budget_kopecks - cost };
  });
  const budget = weeks.reduce((sum, week) => sum + week.budget_kopecks, 0);
  const confirmed = weeks.filter(week => week.receipt_kopecks !== null);
  const receiptSum = confirmed.reduce((sum, week) => sum + (week.receipt_kopecks ?? 0), 0);
  const estimatedSum = weeks.filter(week => week.receipt_kopecks === null).reduce((sum, week) => sum + week.planned_kopecks, 0);
  const spent = receiptSum + estimatedSum;
  const savings = budget - spent;
  const hasEstimates = confirmed.length < weeks.length;
  return <section className="dashboard-panel monthly-history" aria-labelledby="monthly-history-title" aria-busy={!history && !error}>
    <div className="dashboard-panel-head">
      <div><h2 id="monthly-history-title">Расходы за месяц</h2><p>Завершённые недели по дате закрытия</p></div>
      <select className="history-month" aria-label="Месяц отчёта" value={month} onChange={event => setMonth(event.target.value)}>
        {months.map(value => <option value={value} key={value}>{monthLabel(value)}</option>)}
      </select>
    </div>
    {error ? <p className="dashboard-empty-copy" role="alert">{error} <button type="button" className="text-button" onClick={retry}>Повторить</button></p>
      : !history ? <p className="dashboard-empty-copy" role="status">Загружаем историю…</p> : <>
        <div className="history-totals">
          <div><span>Бюджет</span><strong>{money(budget)}</strong><small>Завершено недель: {weeks.length}</small></div>
          <div><span>{hasEstimates ? 'Расходы с учётом расчётов' : 'Потрачено'}</span><strong>{money(spent)}</strong><small>{hasEstimates ? `По чекам ${money(receiptSum)} · по расчёту ${money(estimatedSum)}` : 'По чекам'}</small></div>
          <div className={savings < 0 ? 'history-overspent' : 'history-saved'}><span>{savings < 0 ? 'Перерасход' : 'Экономия'}</span><strong>{money(Math.abs(savings))}</strong><small>{hasEstimates ? 'Оценка относительно бюджета' : 'Относительно бюджета'}</small></div>
        </div>
        {month === currentMonth && <MonthlyForecast history={history} today={today} />}
        {weeks.length ? <><WeeklySpendingChart key={month} weeks={weeks} /><div className="history-table-wrap"><table className="history-table">
          <thead><tr><th scope="col">Неделя</th><th scope="col">Бюджет</th><th scope="col">Расходы</th><th scope="col">Экономия</th></tr></thead>
          <tbody>{weeks.map(week => <tr key={week.id}>
              <th scope="row"><span>{dateLabel(week.started_on)} – {dateLabel(week.finished_on)}</span><small>{week.receipt_kopecks === null ? 'По расчёту' : 'По чеку'}{week.tracked_meals != null && ` · Отмечено ${week.tracked_meals}/21 приёмов`}</small></th>
              <td>{money(week.budget_kopecks)}</td><td>{money(week.cost)}</td>
              <td className={week.saved < 0 ? 'history-overspent' : 'history-saved'}>{week.saved < 0 ? '−' : '+'}{money(Math.abs(week.saved))}</td>
            </tr>)}</tbody>
        </table></div></> : <p className="dashboard-empty-copy history-empty">Здесь появится история расходов после завершения первой недели в этом месяце.</p>}
      </>}
  </section>;
}

export function StockTable({ entries, compact = false }: { entries: StockEntry[]; compact?: boolean }) {
  const visible = compact ? entries.slice(0, 5) : entries;
  return visible.length ? <div className="dashboard-stock-table">{visible.map(entry => <div key={entry.name}><span>{entry.name}</span><b>{format(entry.quantity)} {units[entry.unit] ?? entry.unit}</b></div>)}</div>
    : <p className="dashboard-empty-copy">Запасы пока отсутствуют.</p>;
}

export function DashboardOverview({ plan, days, targets, budget, period, storeName, selectedDay, onDay, stock, expectedStock, actual, checkedCount, pending, weekStatus, actions, history, historyError, retryHistory, tracker }: {
  plan?: Plan; days: Day[]; targets: number[]; budget: number; period: 1 | 7; storeName: string;
  selectedDay: number; onDay: (day: number) => void; stock: StockEntry[]; expectedStock: boolean; actual: number | null; checkedCount: number; pending: boolean; weekStatus: ReactNode; actions: ReactNode;
  history: CompletedWeek[] | undefined; historyError: string; retryHistory: () => void; tracker?: ReactNode;
}) {
  const hasPlan = Boolean(plan?.basket && days.length);
  const total = hasPlan ? plan?.total_kopecks ?? 0 : null;
  const limit = total !== null ? total + (plan?.remaining_kopecks ?? 0) : budget;
  const average = days.length ? nutrientLabels.map((_, index) => days.reduce((sum, day) => sum + day.nutrients[index], 0) / days.length) : null;
  const currentDay = days[selectedDay];
  const toBuy = plan?.basket?.filter(item => item.packs.length > 0).length ?? 0;
  const purchases = new Map<string, number>();
  for (const row of [...(plan?.basket ?? []), ...(plan?.shopping?.purchased ?? [])]) {
    if (row.cost_kopecks > 0) purchases.set(row.name, (purchases.get(row.name) ?? 0) + row.cost_kopecks);
  }
  const expenseItems = [...purchases].sort((a, b) => b[1] - a[1]).slice(0, 4);

  return <div className="dashboard-overview" aria-busy={pending}>
    <div className="dashboard-heading"><div><h1>Обзор <em>{period === 7 ? 'недели' : 'дня'}</em></h1><p>{storeName} <span>·</span> {period === 7 ? '7 дней' : '1 день'}</p></div>
      <div className="dashboard-heading-actions">{actions}<a className="dashboard-primary" href="#planner">{!hasPlan && <Plus size={18} aria-hidden="true" />}{hasPlan ? 'Параметры рациона' : 'Составить рацион'}</a></div></div>
    {weekStatus}
    <div className="dashboard-metrics">
      <Metric label="Стоимость корзины" value={total === null ? '—' : money(total)} note={actual === null ? 'Расчётная стоимость' : `По чеку ${money(actual)}`} icon={ShoppingBasket} accent />
      <Metric label="Остаток бюджета" value={limit > 0 ? money(limit - (total ?? 0)) : '—'} note={limit > 0 ? `Лимит ${money(limit)}` : 'Укажи бюджет в рационе'} icon={ArrowDownRight} />
      <Metric label="Калории в день" value={average ? `${format(average[0], 0)} ккал` : '—'} note={Number.isFinite(targets[0]) && targets[0] > 0 ? `Цель ${format(targets[0], 0)} ккал` : 'Укажи цель'} icon={Target} />
      <Metric label="Белок в день" value={average ? `${format(average[1])} г` : '—'} note={Number.isFinite(targets[1]) && targets[1] > 0 ? `Цель ${format(targets[1])} г` : 'Укажи цель'} icon={Utensils} />
    </div>
    {tracker}
    <MonthlyHistory history={history} error={historyError} retry={retryHistory} />
    <div className="dashboard-chart-row"><NutritionChart days={days} targets={targets} period={period} selectedDay={selectedDay} onDay={onDay} /><BudgetCard cost={total} budget={limit} /></div>
    <div className="dashboard-detail-row">
      <section className="dashboard-panel dashboard-meals">
        <div className="dashboard-panel-head"><div><h2>{currentDay ? `Меню · день ${selectedDay + 1}` : 'Меню'}</h2><p>Приёмы пищи и порции</p></div><a href="#planner" className="dashboard-icon-link" aria-label="Открыть рацион"><ArrowUpRight size={18} /></a></div>
        {currentDay ? currentDay.meals.map(meal => <div className="dashboard-meal-line" key={meal.meal}><CookingPot size={17} strokeWidth={1.7} aria-hidden="true" /><div><small>{mealNames[meal.meal]}</small><b>{meal.name}</b></div><span>{format(meal.portions)} порц.</span></div>) : <p className="dashboard-empty-copy">Собери первый рацион, чтобы увидеть блюда.</p>}
      </section>
      <section className="dashboard-panel">
        <div className="dashboard-panel-head"><div><h2>Покупки</h2><p>{hasPlan ? `${checkedCount} из ${toBuy} позиций отмечено` : 'Основные расходы корзины'}</p></div><a href="#basket" className="dashboard-icon-link" aria-label="Открыть покупки"><ArrowUpRight size={18} /></a></div>
        {expenseItems.length ? <div className="dashboard-expenses">{expenseItems.map(([name, value]) => <div key={name}><span>{name}</span><b>{money(value)}</b><div className="expense-track"><i style={{ width: `${total ? 100 * value / total : 0}%` }} /></div></div>)}</div> : <p className="dashboard-empty-copy">После расчёта отобразятся самые дорогие позиции.</p>}
      </section>
      <section className="dashboard-panel">
        <div className="dashboard-panel-head"><div><h2>Запасы</h2><p>{expectedStock ? 'Расчётные остатки' : 'Продукты дома'}</p></div><a href="#stock" className="dashboard-icon-link" aria-label="Открыть запасы"><ArrowUpRight size={18} /></a></div>
        <StockTable entries={stock} compact />
      </section>
    </div>
  </div>;
}
