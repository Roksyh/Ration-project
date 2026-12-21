import unittest
from basket import Pack, basket


class BasketTests(unittest.TestCase):
    def setUp(self):
        self.catalog = {"рис": [Pack(500, 10000)], "яйца": [Pack(10, 8990)]}

    def test_share_one_pack(self):
        line, = basket([("рис", n) for n in (150, 200, 150)], self.catalog)
        self.assertEqual((line.cost, line.leftover), (10000, 0))

    def test_one_extra_gram(self):
        line, = basket([("рис", 501)], self.catalog)
        self.assertEqual((line.cost, line.leftover), (20000, 499))

    def test_mixed_sizes(self):
        line, = basket([("рис", 750)], {"рис": [Pack(500, 10000), Pack(250, 6000)]})
        self.assertEqual((line.cost, line.leftover), (16000, 0))

    def test_less_waste_at_same_price(self):
        line, = basket([("рис", 550)], {"рис": [Pack(750, 10000), Pack(300, 5000)]})
        self.assertEqual(line.leftover, 50)

    def test_total(self):
        lines = basket([("рис", 400), ("яйца", 4), ("яйца", 7)], self.catalog)
        self.assertEqual(sum(line.cost for line in lines), 27980)

    def test_missing_price(self):
        with self.assertRaises(ValueError):
            basket([("сыр", 100)], self.catalog)

    def test_invalid_quantity(self):
        for n in (0, -1, 0.5):
            with self.assertRaises(ValueError):
                basket([("рис", n)], self.catalog)

    def test_invalid_pack(self):
        with self.assertRaises(ValueError):
            Pack(0, 100)
