"""Load approximate MVP data separately from retail offers."""
import csv
from contextlib import closing
from datetime import date
from decimal import Decimal
from pathlib import Path

from .catalog import connect

ROOT = Path(__file__).resolve().parents[1]
LABEL = "Оценка для MVP, без привязки к магазину"


def hundredths(value):
    scaled = Decimal(value) * 100
    if scaled != int(scaled):
        raise ValueError(value)
    return int(scaled)


def load(db, day):
    with db, (ROOT / "estimates.csv").open(encoding="utf-8-sig", newline="") as src:
        rows = csv.reader(src, delimiter=";")
        next(rows)
        for name, unit, size, price, kcal, protein, fat, carbs in rows:
            db.execute("""INSERT INTO products
                (name,unit,kcal_x100,protein_x100,fat_x100,carbs_x100,nutrition_source)
                VALUES(?,?,?,?,?,?,?) ON CONFLICT(name) DO NOTHING""",
                (name, unit, *map(hundredths, (kcal,protein,fat,carbs)), LABEL))
            pid, existing = db.execute("SELECT id,unit FROM products WHERE name=?", (name,)).fetchone()
            if existing != unit:
                raise ValueError(name)
            db.execute("""INSERT INTO packages(product_id,size) VALUES(?,?)
                          ON CONFLICT(product_id,size) DO NOTHING""", (pid,size))
            db.execute("""INSERT INTO prices
                SELECT id,?,?,? FROM packages WHERE product_id=? AND size=?
                ON CONFLICT(package_id,observed_on) DO UPDATE SET price_kopecks=excluded.price_kopecks
                WHERE prices.source=excluded.source""",
                (day.isoformat(),hundredths(price),LABEL,pid,size))


if __name__ == "__main__":
    with closing(connect(ROOT / "catalog.sqlite3")) as db:
        load(db, date.today())
