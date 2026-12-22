"""Import one-portion recipes and publish a readable catalog."""
from collections import Counter
from contextlib import closing
from datetime import date
import json
from pathlib import Path

from .catalog import connect, shopping_list
from .recipe_combinations import combination_rows

ROOT = Path(__file__).resolve().parents[1]
MEALS = dict(breakfast='Завтраки', lunch='Обеды', dinner='Ужины')
UNITS = dict(g='г', ml='мл', pc='шт.')


def recipe_rows():
    return json.loads((ROOT / 'recipes.json').read_text('utf-8'))


def load(db, *, combinations=False):
    products = {name: pid for pid, name in db.execute('SELECT id,name FROM products')}
    if combinations:
        rows = [r for r in combination_rows() if r['ingredients'].keys() <= products.keys()]
    else:
        rows = recipe_rows()
        if Counter(r['meal'] for r in rows) != dict.fromkeys(MEALS, 20) or len({r['name'] for r in rows}) != len(rows):
            raise ValueError('Нужно по 20 разных рецептов на каждый прием пищи')
    with db:
        existing_names = {name for name, in db.execute('SELECT name FROM recipes')} if combinations else set()
        if combinations and any(row['name'] not in existing_names for row in rows):
            db.execute('BEGIN IMMEDIATE')
        for r in rows:
            if not r['ingredients']:
                raise ValueError(r['name'])
            ingredients = {products[k]: v for k, v in r['ingredients'].items()}
            old = db.execute('SELECT id,instructions FROM recipes WHERE name=?', (r['name'],)).fetchone()
            if old:
                rid, instructions = old
                saved = dict(db.execute('SELECT product_id,quantity FROM ingredients WHERE recipe_id=?', (rid,)))
                meals = db.execute('SELECT meal FROM recipe_meals WHERE recipe_id=?', (rid,)).fetchall()
                if saved != ingredients or instructions != r['instructions'] or meals != [(r['meal'],)]:
                    raise ValueError('Конфликт с сохраненным рецептом: ' + r['name'])
                continue
            rid = db.execute('INSERT INTO recipes(name,instructions) VALUES (?,?)',
                             (r['name'], r['instructions'])).lastrowid
            db.execute('INSERT INTO recipe_meals VALUES (?,?)', (rid, r['meal']))
            db.executemany('INSERT INTO ingredients VALUES (?,?,?)',
                           [(rid, pid, qty) for pid, qty in ingredients.items()])


def publish(db):
    rows = recipe_rows()
    sources = {row['name']: row['source_url'] for row in rows if 'source_url' in row}
    lines = [f'# RationOpt | {len(rows)} рецептов на одну порцию',
             'КБЖУ и цены приблизительные. Чек показывает покупку полных упаковок с нуля для одного блюда. '
             'В общем списке покупок упаковки распределяются между блюдами, поэтому чеки складывать нельзя.',
             'Указан вес сырых ингредиентов, круп и макарон в сухом виде, консервов без заливки. '
             'Для фруктов и овощей указан вес съедобной части. Вода в корзину не входит.']
    for meal, title in MEALS.items():
        lines.append('## ' + title)
        for i, (rid, name, steps, kcal, protein, fat, carbs) in enumerate(db.execute("""
            SELECT r.id,r.name,r.instructions,n.kcal,n.protein_g,n.fat_g,n.carbs_g
            FROM recipes r JOIN recipe_meals m ON r.id=m.recipe_id
            JOIN recipe_nutrition n ON r.id=n.recipe_id WHERE m.meal=? ORDER BY r.id
        """, (meal,)), 1):
            cost = sum(x.cost for x in shopping_list(db,[rid],date.today())) / 100
            foods = db.execute("""SELECT p.name,i.quantity,p.unit FROM ingredients i
                JOIN products p ON p.id=i.product_id WHERE i.recipe_id=? ORDER BY i.rowid""", (rid,))
            lines.extend([f'### {i}. {name}',
                          f'**{kcal:g} ккал** · Белки {protein:g} г · Жиры {fat:g} г · Углеводы {carbs:g} г · Чек {cost:g} ₽'.replace('.', ','),
                          '\n'.join(f'- {food}, {qty} {UNITS[unit]}' for food, qty, unit in foods), steps])
            if name in sources:
                lines.append(f'[Источник идеи рецепта]({sources[name]})')
    (ROOT / 'Меню.md').write_text('\n\n'.join(lines)+'\n', encoding='utf-8')


if __name__ == '__main__':
    with closing(connect(ROOT / 'catalog.sqlite3')) as db:
        load(db)
        publish(db)
