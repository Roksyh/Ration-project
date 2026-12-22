import type { CompletedWeek } from './Dashboard';

export function spendingForecast(history: CompletedWeek[], today: Date) {
  const month = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
  const todayLabel = `${month}-${String(today.getDate()).padStart(2, '0')}`;
  const completed = history.filter(week => week.finished_on <= todayLabel)
    .sort((a, b) => b.finished_on.localeCompare(a.finished_on));
  const recent = completed.slice(0, 4);
  if (!recent.length) return null;

  const spend = (week: CompletedWeek) => week.receipt_kopecks ?? week.planned_kopecks;
  const weeklyAverage = recent.reduce((sum, week) => sum + spend(week), 0) / recent.length;
  const monthWeeks = completed.filter(week => week.finished_on.startsWith(month));
  const recorded = monthWeeks.reduce((sum, week) => sum + spend(week), 0);
  const lastClosedDay = monthWeeks.length ? Number(monthWeeks[0].finished_on.slice(8, 10)) : 0;
  const unclosedDays = today.getDate() - lastClosedDay;
  const remainingDays = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate() - today.getDate();
  const unclosed = Math.round(weeklyAverage * unclosedDays / 7);
  const remaining = Math.round(weeklyAverage * remainingDays / 7);

  return {
    recorded, unclosed, remaining, total: recorded + unclosed + remaining,
    unclosedDays, remainingDays, weeklyAverage: Math.round(weeklyAverage),
    sampleSize: recent.length, receiptCount: recent.filter(week => week.receipt_kopecks !== null).length,
  };
}
