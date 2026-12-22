"""SQLite catalog and adapter for the basket calculator."""
import sqlite3
from collections import Counter
from datetime import date
from pathlib import Path

if __package__:
    from .basket import Pack, Purchase, basket
else:
    from basket import Pack, Purchase, basket


def connect(path: str | Path = ":memory:") -> sqlite3.Connection:
    db = sqlite3.connect(path)
    try:
        db.execute("PRAGMA foreign_keys=ON")
        version = db.execute("PRAGMA user_version").fetchone()[0]
        if version == 0:
            db.executescript(Path(__file__).with_name("schema.sql").read_text("utf-8"))
        if version in (0, 1):
            db.executescript(Path(__file__).with_name("stores.sql").read_text("utf-8"))
        if version in (0, 1, 2):
            db.executescript(Path(__file__).with_name("nutrients.sql").read_text("utf-8"))
        if version in (0, 1, 2, 3):
            db.executescript(Path(__file__).with_name("store_products.sql").read_text("utf-8"))
        if version in (0, 1, 2, 3, 4):
            db.executescript(Path(__file__).with_name("sku_offers.sql").read_text("utf-8"))
        elif version != 5:
            raise ValueError(f"Неизвестная версия каталога {version}")
        return db
    except Exception:
        db.close()
        raise


def shopping_list(db: sqlite3.Connection, recipe_ids: list[int],
                  as_of: date, *, store: tuple[str, str, str] | None = None) -> list[Purchase]:
    """Each occurrence represents one portion. Use the last known price by date."""
    ingredients = []
    for recipe_id, portions in Counter(recipe_ids).items():
        rows = db.execute("""
            SELECT p.name, i.quantity FROM ingredients i
            JOIN products p ON p.id=i.product_id
            WHERE i.recipe_id=? AND EXISTS
            (SELECT 1 FROM recipe_meals WHERE recipe_id=i.recipe_id)
            ORDER BY p.id
        """, (recipe_id,)).fetchall()
        if not rows:
            raise ValueError(f"Рецепт {recipe_id} отсутствует или не заполнен")
        ingredients.extend((name, qty * portions) for name, qty in rows)
    return basket(ingredients, load_packs(db, as_of, store))


def load_packs(db, as_of, store=None):
    """Fetch one snapshot for the basket and the optimizer."""
    packs = {}
    if store is not None:
        # A store snapshot is valid only on its observation date.
        rows = db.execute("""
            SELECT p.name, k.size, coalesce(sku.price_kopecks, o.price_kopecks),
                   coalesce(sku.title, legacy.title), coalesce(sku.url, o.url)
            FROM offers o JOIN packages k ON k.id=o.package_id
            JOIN products p ON p.id=k.product_id
            LEFT JOIN store_products legacy USING(retailer,city,branch,package_id,checked_on)
            LEFT JOIN sku_offers sku USING(retailer,city,branch,package_id,checked_on)
            WHERE o.retailer=? AND o.city=? AND o.branch=? AND o.checked_on=?
              AND o.status IN ('regular','promo')
            ORDER BY p.id,k.size,3,5
        """, (*store, as_of.isoformat()))
    else:
        rows = db.execute("""
        SELECT p.name, k.size, v.price_kopecks, NULL, NULL
        FROM packages k JOIN products p ON p.id=k.product_id
        JOIN prices v ON v.package_id=k.id
        WHERE v.observed_on=(SELECT max(observed_on) FROM prices
                             WHERE package_id=k.id AND observed_on<=?)
        ORDER BY p.id, k.size
        """, (as_of.isoformat(),))
    for name, size, price, title, url in rows:
        packs.setdefault(name, []).append(Pack(size, price, title, url))
    return packs
