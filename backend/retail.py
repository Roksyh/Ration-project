"""Import dated store prices and attach the corresponding product names to a plan."""
import argparse
import csv
from contextlib import closing
from datetime import date
from decimal import Decimal, InvalidOperation
from pathlib import Path
from urllib.parse import urlparse

from .catalog import connect

STORES = {'5ka': 'Пятёрочка', 'magnit': 'Магнит', 'chizhik': 'Чижик', 'perekrestok': 'Перекрёсток'}


def snapshots(db):
    """Use the newest fully named set of regular/promo offers per location."""
    return [dict(retailer=retailer, city=city, branch=branch, checked_on=day) for retailer, city, branch, day in db.execute('''
        SELECT retailer, city, branch, max(checked_on)
        FROM (
            SELECT o.retailer, o.city, o.branch, o.checked_on
            FROM offers o LEFT JOIN store_products s
              USING (retailer, city, branch, package_id, checked_on)
            WHERE o.status IN ('regular','promo') AND o.checked_on <= ?
            GROUP BY o.retailer, o.city, o.branch, o.checked_on
            HAVING count(*) = count(s.title)
        )
        GROUP BY retailer, city, branch
        ORDER BY city, branch, retailer
    ''', (date.today().isoformat(),)) if retailer in STORES]


def attach_products(db, plan):
    if not plan.get('store') or not plan.get('basket'):
        return plan
    products = {(name, size): dict(title=title, url=url) for name, size, title, url in db.execute('''
        SELECT p.name, k.size, s.title, o.url
        FROM offers o JOIN store_products s USING (retailer, city, branch, package_id, checked_on)
        JOIN packages k ON k.id=o.package_id JOIN products p ON p.id=k.product_id
        WHERE o.retailer=? AND o.city=? AND o.branch=? AND o.checked_on=?
          AND o.status IN ('regular','promo')
    ''', (*plan['store'], plan['as_of']))}
    for item in plan['basket']:
        for pack in item['packs']:
            pack.update(products[item['name'], pack['size']])
    return plan


def import_offers(db, rows):
    """Load a verified store snapshot without changing reference prices."""
    seen = set()
    with db:
        for number, row in enumerate(rows, 2):
            try:
                retailer, city, branch, day, ingredient, title, url = (
                    row[key].strip() for key in ('retailer','city','branch','checked_on','ingredient','title','url'))
                size = int(row['size'])
                price = Decimal(row['price_rub'].strip().replace(',', '.')) * 100
                status = row.get('status', '').strip() or 'regular'
                source = urlparse(url)
                if (retailer not in STORES or not all((city, branch, ingredient, title)) or size < 1
                        or source.scheme != 'https' or not source.hostname
                        or date.fromisoformat(day).isoformat() != day or date.fromisoformat(day) > date.today()
                        or not price.is_finite() or not 0 < price <= 10**10 or price != int(price)
                        or status not in ('regular', 'promo')):
                    raise ValueError('Проверьте магазин, дату, название, фасовку, цену, статус и HTTPS-ссылку')
                product = db.execute('SELECT id FROM products WHERE name=?', (ingredient,)).fetchone()
                if not product:
                    raise ValueError(f'В каталоге нет ингредиента «{ingredient}»')
                key = (retailer, city, branch, day, ingredient, size)
                if key in seen:
                    raise ValueError('Повтор фасовки для одного ингредиента, магазина и даты')
                seen.add(key)
                db.execute('INSERT OR IGNORE INTO packages(product_id,size) VALUES(?,?)', (*product, size))
                package, = db.execute('SELECT id FROM packages WHERE product_id=? AND size=?', (*product, size)).fetchone()
                db.execute('''INSERT INTO offers VALUES(?,?,?,?,?,?,?,?)
                    ON CONFLICT(retailer,city,branch,package_id,checked_on) DO UPDATE SET
                    url=excluded.url, price_kopecks=excluded.price_kopecks, status=excluded.status
                ''', (package, retailer, city, branch, day, url, int(price), status))
                db.execute('''INSERT INTO store_products VALUES(?,?,?,?,?,?)
                    ON CONFLICT(retailer,city,branch,package_id,checked_on) DO UPDATE SET title=excluded.title
                ''', (package, retailer, city, branch, day, title))
            except (AttributeError, InvalidOperation, KeyError, TypeError, ValueError) as exc:
                raise ValueError(f'Строка {number}: {exc}') from exc
    return len(seen)


def main():
    parser = argparse.ArgumentParser(description='Импорт проверенных цен конкретного магазина')
    parser.add_argument('csv', type=Path)
    parser.add_argument('--db', type=Path, default=Path(__file__).resolve().parents[1] / 'catalog.sqlite3')
    args = parser.parse_args()
    try:
        with closing(connect(args.db)) as db, args.csv.open(encoding='utf-8-sig', newline='') as source:
            print(f'Загружено товаров: {import_offers(db, csv.DictReader(source, delimiter=";"))}')
    except (ValueError, OSError) as exc:
        parser.error(str(exc))


if __name__ == '__main__':
    main()
