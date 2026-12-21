"""Reproduce the design example against the local catalog without writing to it."""
import sqlite3
from collections import defaultdict
from contextlib import closing
from itertools import product, combinations
from pathlib import Path

from .basket import Pack, basket

TARGET = (2200, 120, 80, 250)
SCALE = 20000  # half portions, nutrients in hundredths per 100 units
MEALS = ('breakfast', 'lunch', 'dinner')


def variants(db):
    groups = defaultdict(list)
    for rid, meal, name in db.execute("""
        SELECT id, meal, name FROM recipes JOIN recipe_meals ON recipe_id=id ORDER BY id
    """):
        foods = db.execute("""
            SELECT name, quantity, unit, basis, kcal_x100, protein_x100, fat_x100, carbs_x100
            FROM ingredients JOIN products ON product_id=id WHERE recipe_id=?
        """, (rid,)).fetchall()
        if not foods:
            raise ValueError(name)
        for half in (1, 2, 3):
            if any(u == 'pc' and q*half % 2 for _, q, u, *_ in foods):
                continue
            amounts = [(n, q*half) for n, q, *_ in foods]
            nutrients = tuple(sum(q*half*(100//basis)*v[i] for _, q, _, basis, *v in foods)
                              for i in range(4))
            groups[meal].append((name, half, amounts, nutrients))
    return [groups[m] for m in MEALS]


def check(db):
    packs = defaultdict(list)
    day = db.execute('SELECT max(observed_on) FROM prices').fetchone()[0]
    for name, size, price in db.execute("""
        SELECT p.name, k.size, v.price_kopecks FROM packages k
        JOIN products p ON k.product_id=p.id JOIN prices v ON v.package_id=k.id
        WHERE v.observed_on=(SELECT max(observed_on) FROM prices WHERE package_id=k.id AND observed_on<=?)
    """, (day,)):
        packs[name].append(Pack(2*size, price))
    print('Цены на', day)
    groups = variants(db)
    print('Максимум ккал при стандартных порциях:',
          sum(max(v[3][0] for v in group if v[1]==2) for group in groups)/SCALE)
    days = []
    for meals in product(*groups):
        nutrients = tuple(map(sum, zip(*(v[3] for v in meals))))
        errors = [abs(n-t*SCALE)*100 for n,t in zip(nutrients, TARGET)]
        days.append((meals, nutrients, errors))
    print('Всего сочетаний:', len(days))
    for limits in [(0,0,0,0), (5,10,10,10), (5,5,5,5)]:
        valid = [(m,n) for m,n,e in days if all(
            err <= t*SCALE*tol for err,t,tol in zip(e,TARGET,limits))]
        print(limits, len(valid))
        if limits == (5,5,5,5):
            rotation_pool = valid
    # A witness only: try a rotation A/B/C/A/B/C/A, with nine distinct recipes.
    for trio in combinations(rotation_pool, 3):
        if len({v[0] for meals,_ in trio for v in meals}) != 9:
            continue
        foods = [item for (meals,_),count in zip(trio,(3,2,2))
                 for v in meals for item in v[2]*count]
        cost = sum(line.cost for line in basket(foods,packs))
        if cost <= 500000:
            print('Пример на 7 дней, руб.', cost/100)
            for meals,n in trio:
                print([(v[0],v[1]/2) for v in meals], [round(x/SCALE,2) for x in n])
            return
    print('Для этой схемы чередования пример не найден.')


if __name__ == '__main__':
    path = Path(__file__).resolve().parents[1] / 'catalog.sqlite3'
    with closing(sqlite3.connect(path.as_uri()+'?mode=ro', uri=True)) as db:
        check(db)
