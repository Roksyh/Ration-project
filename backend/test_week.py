import unittest
from collections import Counter
from datetime import date

from backend import estimates, recipes
from backend.catalog import connect
from backend.day import plan_week


class WeekTests(unittest.TestCase):
    def setUp(self):
        self.db = connect()
        self.addCleanup(self.db.close)
        estimates.load(self.db, date.today())
        recipes.load(self.db)

    def test_week(self):
        r = plan_week(self.db,500000,max_repeat=3)
        self.assertEqual(r['status'],'optimal')
        self.assertEqual(len(r['days']),7)
        demand, counts = Counter(), Counter()
        for day in r['days']:
            self.assertEqual([m['meal'] for m in day['meals']],['breakfast','lunch','dinner'])
            for value,target in zip(day['nutrients'],(2200,120,80,250)):
                self.assertLessEqual(abs(value-target),target*0.05)
            for meal in day['meals']:
                counts[meal['recipe_id']] += 1
                demand.update(meal['ingredients'])
        self.assertLessEqual(max(counts.values()),3)
        self.assertEqual(len(counts),r['unique_recipes'])
        self.assertEqual(len(demand),len(r['basket']))
        bill = 0
        for line in r['basket']:
            self.assertEqual(demand[line['name']],line['required'])
            supply = sum(p['count']*p['size'] for p in line['packs'])
            self.assertEqual(supply,line['required']+line['leftover'])
            bill += sum(p['count']*p['price_kopecks'] for p in line['packs'])
        self.assertEqual(bill,r['total_kopecks'])
        self.assertEqual(bill+r['remaining_kopecks'],500000)
        self.assertLessEqual(bill,500000)

    def test_shared_packs_and_budget(self):
        # A controlled catalog: each of the 21 meals uses 100 g of the same product.
        self.db.execute('DELETE FROM recipes')
        self.db.execute("INSERT INTO products VALUES(101,'X','g',10000,500,200,1500,'test')")
        self.db.execute("INSERT INTO packages VALUES(101,101,500)")
        self.db.execute("INSERT INTO prices VALUES(101,'2020-01-01',10000,'test')")
        for rid,meal in enumerate(('breakfast','lunch','dinner'),1):
            self.db.execute("INSERT INTO recipes VALUES(?,?,'test')",(rid,meal))
            self.db.execute('INSERT INTO recipe_meals VALUES(?,?)',(rid,meal))
            self.db.execute('INSERT INTO ingredients VALUES(?,101,100)',(rid,))
        def run(budget, **args):
            return plan_week(self.db,budget,(300,15,6,45),(0,)*4,**args)
        r = run(50000)
        self.assertEqual(r['basket'][0]['packs'][0]['count'],5)
        self.assertEqual(r['basket'][0]['leftover'],400)
        self.assertEqual(run(49999)['shortage_kopecks'],1)
        self.assertEqual(run(50000,max_repeat=6)['status'],'repeat_limit')
        self.assertEqual(run(50000,excluded=[101])['status'],'no_recipes')

    def test_variety_prefers_distinct_groups(self):
        baseline = plan_week(self.db,600000,max_repeat=3)
        varied = plan_week(self.db,600000,max_repeat=3,variety=True)
        self.assertTrue(baseline['overlaps'])
        self.assertEqual(varied['overlaps'],[])
        self.assertLessEqual(varied['total_kopecks'],600000)
        self.assertEqual(len(varied['days']),7)

    def test_variety_is_soft(self):
        # With the original recipe set, one overlap is unavoidable at this budget.
        self.db.execute('DELETE FROM recipes WHERE id > 30')
        r = plan_week(self.db,500000,max_repeat=3,variety=True)
        self.assertEqual(r['status'],'optimal')
        self.assertEqual(len(r['overlaps']),1)
        self.assertEqual(r['total_kopecks'],492500)
        for day in r['days']:
            for value,target in zip(day['nutrients'],(2200,120,80,250)):
                self.assertLessEqual(abs(value-target),target*0.05)

    def test_diagnostics(self):
        self.assertEqual(plan_week(self.db,500000,tolerance=(0,)*4)['status'],'nutrition_infeasible')
        self.assertEqual(plan_week(self.db,500000,seconds=1e-8)['status'],'timeout')
        self.assertEqual(plan_week(self.db,500000,store=('spar','Нижний Новгород','A'))['status'],
                         'missing_prices')
        with self.assertRaises(ValueError):
            plan_week(self.db,500000,max_repeat=0)
