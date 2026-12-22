import unittest
from datetime import date
from itertools import product

from backend import estimates, recipes
from backend.basket import Pack, basket
from backend.catalog import connect, load_packs
from backend.check_design import variants, TARGET, SCALE
from backend.day import plan_day


class DayTests(unittest.TestCase):
    def setUp(self):
        self.db = connect()
        self.addCleanup(self.db.close)
        estimates.load(self.db, date.today())
        recipes.load(self.db)

    def test_exact_oracle(self):
        prices = {n:[Pack(2*p.size,p.price) for p in ps]
                  for n,ps in load_packs(self.db,date.today()).items()}
        scores = []
        for choices in product(*variants(self.db)):
            totals = tuple(map(sum,zip(*(v[3] for v in choices))))
            score = self.score(totals)
            if max(score) <= 500:
                bill = sum(line.cost for line in basket(
                    [item for v in choices for item in v[2]],prices))
                scores.append((sum(score),bill))
        self.assertEqual(len(scores),27)
        cheapest = min(b for _,b in scores)
        for budget in (cheapest,500000):
            r = plan_day(self.db,budget)
            self.assertEqual(r['status'],'optimal')
            self.assertEqual((sum(self.score([round(x*SCALE) for x in r['nutrients']])),
                              r['total_kopecks']),min(s for s in scores if s[1]<=budget))
        r = plan_day(self.db,cheapest-1)
        self.assertEqual(r['status'],'over_budget')
        self.assertEqual(r['shortage_kopecks'],1)
        economy = plan_day(self.db, 500000, mode='economy')
        self.assertEqual(economy['total_kopecks'], cheapest)

    @staticmethod
    def score(values):
        return [(abs(v-t*SCALE)*10000+t*SCALE-1)//(t*SCALE)
                for v,t in zip(values,TARGET)]

    def test_exclude(self):
        pid = self.db.execute("SELECT id FROM products WHERE name='Яйцо С1'").fetchone()[0]
        r = plan_day(self.db,500000,excluded=[pid])
        self.assertEqual(r['status'],'optimal')
        self.assertFalse(any(l['name']=='Яйцо С1' for l in r['basket']))
        ids = [row[0] for row in self.db.execute('SELECT id FROM products')]
        self.assertEqual(plan_day(self.db,500000,excluded=ids)['status'],'no_recipes')

    def test_failures(self):
        self.assertEqual(plan_day(self.db,500000,tolerance=(0,)*4)['status'],'nutrition_infeasible')
        self.assertEqual(plan_day(self.db,500000,seconds=1e-8)['status'],'timeout')
        self.assertEqual(plan_day(self.db,500000,store=('spar','Нижний Новгород','A'))['status'],
                         'missing_prices')
        with self.assertRaises(ValueError):
            plan_day(self.db,0)
        with self.assertRaises(ValueError):
            plan_day(self.db,500000,excluded=[9999])
