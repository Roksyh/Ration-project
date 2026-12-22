import unittest
from copy import deepcopy
from datetime import date

from backend import estimates, recipes
from backend.catalog import connect
from backend.day import plan_week
from backend.swap import propose_swap


class SwapTests(unittest.TestCase):
    def setUp(self):
        self.db = connect()
        self.addCleanup(self.db.close)
        self.db.executescript("""
            INSERT INTO products VALUES (1,'X','g',10000,500,200,1500,'test'),
                                        (2,'Y','g',10000,500,200,1500,'test');
            INSERT INTO packages VALUES (1,1,500),(2,2,500);
            INSERT INTO prices VALUES (1,'2020-01-01',10000,'test'),(2,'2020-01-01',25000,'test');
            INSERT INTO recipes VALUES (1,'A','a'),(2,'B','b'),(3,'C','c'),(4,'D','d');
            INSERT INTO recipe_meals VALUES (1,'breakfast'),(2,'lunch'),(3,'dinner'),(4,'dinner');
            INSERT INTO ingredients VALUES (1,1,100),(2,1,100),(3,1,100),(4,2,100);
        """)

    def plan(self,budget=70000,**kw):
        return plan_week(self.db,budget,(300,15,6,45),(0,)*4,**kw)

    def test_exact_change_and_cancel(self):
        original = self.plan()
        snapshot = deepcopy(original)
        result = propose_swap(self.db,original,4,'dinner')
        self.assertEqual(original,snapshot)
        self.assertEqual(len(result['changes']),1)
        self.assertEqual(result['proposed']['days'][3]['meals'][2]['recipe_id'],4)
        self.assertEqual(result['delta_kopecks'],15000)
        self.assertEqual({x['name']:x['delta'] for x in result['package_changes']},{'X':-1,'Y':1})
        self.assertEqual(propose_swap(self.db,result['proposed'],4,'dinner')['delta_kopecks'],-15000)

    def test_no_portion_only_or_excluded(self):
        plan = self.plan(excluded=[2])
        self.assertEqual(propose_swap(self.db,plan,1,'dinner')['status'],'no_swap')

    def test_budget(self):
        result = propose_swap(self.db,self.plan(64999),2,'dinner')
        self.assertEqual(result['status'],'over_budget')
        self.assertEqual(result['shortage_kopecks'],1)

    def test_invalid_and_timeout(self):
        plan = self.plan()
        for day,slot in [(0,'lunch'),(8,'lunch'),(3,'snack')]:
            with self.assertRaises(ValueError):
                propose_swap(self.db,plan,day,slot)
        self.assertEqual(propose_swap(self.db,plan,2,'dinner',seconds=1e-8)['status'],'timeout')

    def test_week_with_additional_changes(self):
        db = connect()
        self.addCleanup(db.close)
        estimates.load(db,date.today())
        recipes.load(db)
        plan = plan_week(db,500000,max_repeat=3,variety=True)
        result = propose_swap(db,plan,1,'dinner')
        self.assertEqual(result['status'],'optimal')
        self.assertGreater(len(result['changes']),1)
        self.assertNotEqual(plan['days'][0]['meals'][2]['recipe_id'],
                            result['proposed']['days'][0]['meals'][2]['recipe_id'])
        self.assertLessEqual(result['new_kopecks'],500000)
