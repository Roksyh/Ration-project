import { useState } from 'react';
import { ArrowUpRight, Check, ClipboardCheck } from 'lucide-react';
import type { BasketItem, Day, Meal, MealType, TrackedMeal } from './Planner';
import { dateLabel, format, mealNames, nutrientLabels, nutrientUnits } from './plannerMetrics';

function dateForDay(startedOn: string, day: number) {
  const date = new Date(`${startedOn}T00:00:00`);
  date.setDate(date.getDate() + day);
  return date;
}

function todayIndex(startedOn: string, length: number) {
  const today = new Date();
  const elapsed = Math.floor((Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) - Date.parse(startedOn)) / 86400000);
  return Math.max(0, Math.min(length - 1, Number.isFinite(elapsed) ? elapsed : 0));
}

function totalsForDay(completed: TrackedMeal[], day: number) {
  const meals = completed.filter(meal => meal.day === day + 1);
  return nutrientLabels.map((_, index) => meals.reduce((sum, meal) => sum + meal.nutrients[index], 0));
}

export function remainingFromMeals(basket: BasketItem[], completed: TrackedMeal[]) {
  const used = new Map<string, number>();
  for (const meal of completed) {
    for (const [name, quantity] of Object.entries(meal.ingredients)) {
      used.set(name, (used.get(name) ?? 0) + quantity);
    }
  }
  return Object.fromEntries(basket.map(item => [item.name, Math.max(0, item.required + item.leftover - (used.get(item.name) ?? 0))]));
}

type TrackerData = { days: Day[]; completed: TrackedMeal[]; startedOn: string };

export function TrackerSummary({ days, completed, startedOn }: TrackerData) {
  const today = todayIndex(startedOn, days.length);
  const count = completed.filter(meal => meal.day === today + 1).length;
  const total = days.reduce((sum, day) => sum + day.meals.length, 0);
  const eaten = totalsForDay(completed, today);
  return <section className="dashboard-panel tracker-summary" aria-label="Прогресс питания">
    <div className="tracker-summary-title"><ClipboardCheck size={23} strokeWidth={1.7} aria-hidden="true" /><div><h2>Трекер питания</h2><p>День {today + 1} · {count} из {days[today].meals.length} приёмов пищи</p></div></div>
    <div className="tracker-summary-progress"><div><strong>{completed.length} / {total}</strong><span>за неделю</span></div><div className="tracker-progress-track"><i style={{ width: `${completed.length / total * 100}%` }} /></div></div>
    <div className="tracker-summary-today"><strong>{format(eaten[0], 0)} ккал</strong><span>Отмечено за день</span></div>
    <a className="dashboard-secondary tracker-open" href="#tracker">Открыть <ArrowUpRight size={15} aria-hidden="true" /></a>
  </section>;
}

export function MealTracker({ days, completed, startedOn, goals, busy, onToggle, onRecipe }: TrackerData & {
  goals: number[];
  busy: boolean;
  onToggle: (day: number, meal: MealType, eaten: boolean) => void;
  onRecipe: (meal: Meal) => void;
}) {
  const [day, setDay] = useState(() => todayIndex(startedOn, days.length));
  const currentDay = days[day];
  const currentMeals = completed.filter(meal => meal.day === day + 1);
  const actual = totalsForDay(completed, day);
  const total = days.reduce((sum, entry) => sum + entry.meals.length, 0);
  return <div className="meal-tracker" aria-busy={busy}>
    <section className="dashboard-panel tracker-week">
      <div className="dashboard-panel-head"><div><h2>План питания</h2><p>Неделя с {dateLabel(startedOn)}</p></div>
        <div className="tracker-week-progress"><strong>{completed.length} из {total}</strong><span>приёмов пищи отмечено</span><div className="tracker-progress-track"><i style={{ width: `${completed.length / total * 100}%` }} /></div></div></div>
      <div className="tracker-days" role="group" aria-label="Дни недели">
        {days.map((entry, index) => {
          const date = dateForDay(startedOn, index);
          const count = completed.filter(meal => meal.day === index + 1).length;
          return <button type="button" className={`tracker-day ${count === entry.meals.length ? 'complete' : ''}`} key={index} aria-pressed={day === index} onClick={() => setDay(index)}>
            <span>{date.toLocaleDateString('ru-RU', { weekday: 'short' })}</span><strong>{date.getDate()}</strong><small>{count}/{entry.meals.length} {count === entry.meals.length && <Check size={12} aria-hidden="true" />}</small>
          </button>;
        })}
      </div>
    </section>
    <div className="tracker-workspace">
      <section className="dashboard-panel tracker-meals">
        <div className="dashboard-panel-head"><div><h2>День {day + 1} · {dateForDay(startedOn, day).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })}</h2><p>{currentMeals.length} из {currentDay.meals.length} приёмов пищи отмечено</p></div></div>
        {currentDay.meals.map(meal => {
          const eaten = currentMeals.some(entry => entry.meal === meal.meal);
          return <article className={`tracker-meal ${eaten ? 'eaten' : ''}`} key={meal.meal}>
            <div className="tracker-meal-main"><span className="tracker-meal-type">{mealNames[meal.meal]}</span><button type="button" className="tracker-recipe" onClick={() => onRecipe(meal)}>{meal.name} <ArrowUpRight size={14} aria-hidden="true" /></button>
              <p>{format(meal.portions)} порц. · {format(meal.nutrients[0], 0)} ккал</p><p>Б {format(meal.nutrients[1])} г · Ж {format(meal.nutrients[2])} г · У {format(meal.nutrients[3])} г</p></div>
            <button type="button" className="tracker-meal-toggle" aria-pressed={eaten} aria-label={`${eaten ? 'Снять отметку' : 'Отметить как съеденное'}: ${mealNames[meal.meal]}`} disabled={busy}
              onClick={() => onToggle(day + 1, meal.meal, !eaten)}>{eaten ? <Check size={16} aria-hidden="true" /> : <span className="tracker-unchecked" aria-hidden="true" />}{eaten ? 'Съедено' : 'Отметить'}</button>
          </article>;
        })}
      </section>
      <section className="dashboard-panel tracker-nutrients">
        <div className="dashboard-panel-head"><div><h2>КБЖУ за день</h2><p>По отмеченным блюдам</p></div></div>
        {actual.map((value, index) => {
          const goal = goals[index];
          const ratio = goal > 0 ? 100 * value / goal : 0;
          return <div className="tracker-nutrient" key={nutrientLabels[index]}>
            <div><span>{nutrientLabels[index]}</span><strong>{format(value, index === 0 ? 0 : 1)} <small>{nutrientUnits[index]}</small></strong></div>
            <div className={`tracker-progress-track ${ratio > 100 ? 'over-goal' : ''}`}><i style={{ width: `${Math.min(100, ratio)}%` }} /></div>
            <div className="tracker-nutrient-meta"><span>Цель {format(goal, index === 0 ? 0 : 1)} {nutrientUnits[index]}</span><span>{format(ratio, 0)}%</span></div>
          </div>;
        })}
      </section>
    </div>
  </div>;
}
