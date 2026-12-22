import sqlite3
import unittest
from datetime import date

from catalog import connect, shopping_list
from backend.catalog import load_packs
from backend.day import plan_day
from backend.retail import import_offers
from backend.shopping import Shopping


class CatalogTests(unittest.TestCase):
    def setUp(self):
        self.db = connect()
        self.addCleanup(self.db.close)
        # Synthetic values for arithmetic tests only.
        self.db.executescript("""
            INSERT INTO products VALUES
              (1,'Хлопья','g',35000,1200,600,6200,'Тест'),
              (2,'Молоко','ml',5000,300,200,500,'Тест'),
              (3,'Яйцо','pc',7000,600,500,50,'Тест');
            INSERT INTO recipes VALUES (1,'Каша','Сварить'),(2,'Омлет','Смешать и запечь');
            INSERT INTO recipe_meals VALUES (1,'breakfast'),(2,'breakfast'),(2,'dinner');
            INSERT INTO ingredients VALUES (1,1,50),(1,2,200),(2,2,50),(2,3,2);
            INSERT INTO packages VALUES (1,1,500),(2,2,250),(3,2,1000),(4,3,10);
            INSERT INTO prices VALUES (1,'2026-01-01',10000,'Тест'),
              (2,'2026-01-01',3500,'Тест'), (2,'2026-02-01',4000,'Тест'),
              (3,'2026-01-01',9000,'Тест'), (4,'2026-01-01',11000,'Тест');
        """)

    def test_nutrition(self):
        def values(key):
            return self.db.execute("SELECT * FROM recipe_nutrition WHERE recipe_id=?",
                                   (key,)).fetchone()[1:]
        self.assertEqual(values(1), (275, 12, 7, 41))
        self.assertEqual(values(2), (165, 13.5, 11, 3.5))
        self.db.execute("UPDATE ingredients SET quantity=100 WHERE recipe_id=1 AND product_id=1")
        self.assertEqual(values(1), (450, 18, 10, 72))

    def test_shared_pack_and_prices(self):
        for day, expected in [(date(2026,1,31),24500),(date(2026,2,1),25000)]:
            lines = shopping_list(self.db, [1,2], day)
            self.assertEqual(sum(line.cost for line in lines), expected)
            milk = next(line for line in lines if line.product == "Молоко")
            self.assertEqual((milk.required, milk.leftover), (250, 0))

    def test_repeat_recipe(self):
        lines = shopping_list(self.db, [1]*4, date(2026,1,1))
        self.assertEqual(sum(line.cost for line in lines), 19000)

    def test_future_prices_ignored(self):
        with self.assertRaisesRegex(ValueError, "Нет данных"):
            shopping_list(self.db, [1], date(2025,12,31))

    def test_incomplete(self):
        self.db.execute("DELETE FROM recipe_meals WHERE recipe_id=2")
        self.assertEqual(self.db.execute("SELECT id FROM incomplete_recipes").fetchall(), [(2,)])
        for key in (2, 99):
            with self.assertRaises(ValueError):
                shopping_list(self.db, [key], date(2026,1,1))

    def test_store_scope(self):
        store = ("magnit", "Нижний Новгород", "A")
        for package, chain, branch, status in [
                (1, "magnit", "A", "regular"), (2, "spar", "A", "regular"),
                (2, "magnit", "B", "promo"), (2, "magnit", "A", "unverified"),
                (3, "magnit", "A", "card")]:
            self.db.execute("INSERT INTO offers VALUES(?,?,?,?,?,?,?,?)",
                            (package, chain, store[1], branch, "2026-01-01",
                             "https://example.org/item", 5000, status))
        with self.assertRaises(ValueError):
            shopping_list(self.db, [1], date(2026,1,1), store=store)
        self.db.execute("UPDATE offers SET status='promo' WHERE status='unverified'")
        lines = shopping_list(self.db, [1], date(2026,1,1), store=store)
        self.assertEqual(sum(line.cost for line in lines), 10000)
        with self.assertRaises(ValueError):
            shopping_list(self.db, [1], date(2026,1,2), store=store)

    def test_constraints(self):
        for sql in [
            "INSERT INTO ingredients VALUES (1,99,1)",
            "INSERT INTO ingredients VALUES (1,1,5)",
            "INSERT INTO ingredients VALUES (1,3,0)",
            "INSERT INTO packages VALUES (5,1,500)",
            "INSERT INTO prices VALUES (1,'2026-02-30',1,'Тест')",
            "INSERT INTO prices VALUES (1,'2026-01-01',1,'Тест')",
            "INSERT INTO prices VALUES (1,'2026-03-01',-1,'Тест')",
        ]:
            with self.subTest(sql=sql), self.assertRaises(sqlite3.IntegrityError):
                self.db.execute(sql)

    def test_store_keeps_alternate_brands_for_one_pack_size(self):
        store = ("magnit", "Нижний Новгород", "A")
        as_of = date(2026, 1, 1)
        offers = [
            dict(ingredient="Хлопья", size=500, price_rub="500", title="Марка А",
                 url="https://example.org/a"),
            dict(ingredient="Хлопья", size=500, price_rub="450", title="Марка Б",
                 url="https://example.org/b"),
            dict(ingredient="Молоко", size=250, price_rub="50", title="Молоко 250 мл",
                 url="https://example.org/milk"),
        ]
        import_offers(self.db, (dict(offer, retailer=store[0], city=store[1],
                                    branch=store[2], checked_on=as_of.isoformat()) for offer in offers))
        catalog = load_packs(self.db, as_of, store)
        self.assertEqual(len(catalog["Хлопья"]), 2)
        lines = shopping_list(self.db, [1], as_of, store=store)
        pack, _ = lines[0].packs[0]
        self.assertEqual((pack.title, pack.url, sum(line.cost for line in lines)),
                         ("Марка Б", offers[1]["url"], 50000))
        correction = dict(name="Хлопья", size=500, url=pack.url, price_kopecks=None)
        revised = Shopping().revise([dict(name="Хлопья", packs=[dict(size=500, url=pack.url)])],
                                    [], [correction])
        alternate, = revised.offers(catalog)["Хлопья"]
        self.assertEqual((alternate.title, alternate.price), ("Марка А", 50000))

        self.db.execute("DELETE FROM recipe_meals WHERE recipe_id=2")
        self.db.executemany("INSERT INTO recipe_meals VALUES(1,?)", [("lunch",), ("dinner",)])
        options = dict(as_of=as_of, store=store, targets=(825, 36, 21, 123), tolerance=(0, 0, 0, 0))
        for mode, budget, expected_price in [
                ("economy", 70000, 45000), ("fitness", 60000, 45000), ("fitness", 65000, 50000)]:
            with self.subTest(mode=mode, budget=budget):
                result = plan_day(self.db, budget, mode=mode, **options)
                self.assertIn("basket", result)
                line = next(row for row in result["basket"] if row["name"] == "Хлопья")
                self.assertEqual(line["packs"][0]["price_kopecks"], expected_price)
                self.assertEqual(line["required"], 150)
                self.assertLessEqual(result["total_kopecks"], budget)
