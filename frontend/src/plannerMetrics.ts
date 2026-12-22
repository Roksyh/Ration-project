export const mealNames = { breakfast: 'Завтрак', lunch: 'Обед', dinner: 'Ужин' };
export const units: Record<string, string> = { g: 'г', ml: 'мл', pc: 'шт.' };
export const nutrientLabels = ['Калории', 'Белки', 'Жиры', 'Углеводы'];
export const nutrientUnits = ['ккал', 'г', 'г', 'г'];
export const format = (n: number, digits = 1) => n.toLocaleString('ru-RU', { maximumFractionDigits: digits });
export const money = (kopecks: number) => `${format(kopecks / 100, 2)} ₽`;
export const dateLabel = (iso: string) => iso.split('-').reverse().join('.');
