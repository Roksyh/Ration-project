import unittest
from datetime import date
from decimal import Decimal, ROUND_HALF_UP
from backend import estimates, recipes
from backend.catalog import connect, shopping_list


class RecipeTests(unittest.TestCase):
    def setUp(self):
        self.db = connect()
        self.addCleanup(self.db.close)
        estimates.load(self.db, date.today())
        recipes.load(self.db)

    def test_import_twice(self):
        recipes.load(self.db)
        counts = dict(self.db.execute("SELECT meal,count(*) FROM recipe_meals GROUP BY meal"))
        self.assertEqual(counts, dict.fromkeys(recipes.MEALS, 20))
        self.assertFalse(self.db.execute("SELECT * FROM incomplete_recipes").fetchall())
        ids = [row[0] for row in self.db.execute("SELECT id FROM recipes")]
        self.assertEqual(len(shopping_list(self.db, ids, date.today())), 50)

    def test_portions(self):
        rows = self.db.execute("SELECT * FROM recipe_nutrition").fetchall()
        self.assertEqual(len(rows), 60)
        for rid, *values in rows:
            with self.subTest(recipe=rid):
                totals = [Decimal(0)] * 4
                for qty, basis, *nums in self.db.execute("""
                    SELECT quantity,basis,kcal_x100,protein_x100,fat_x100,carbs_x100
                    FROM ingredients i JOIN products p ON p.id=i.product_id
                    WHERE recipe_id=?""", (rid,)):
                    totals = [t + Decimal(qty*n)/(100*basis) for t,n in zip(totals,nums)]
                expected = [float(t.quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)) for t in totals]
                self.assertEqual(expected, values)
                self.assertTrue(shopping_list(self.db, [rid], date.today()))
