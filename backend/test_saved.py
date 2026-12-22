import unittest
from contextlib import closing
from datetime import date
from pathlib import Path
from shutil import copyfile
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.api import app, plans, require_user
from backend.catalog import connect
from backend.retail import import_offers


class SavedMenus(unittest.TestCase):
    def test_roundtrip(self):
        client = TestClient(app)
        self.assertEqual(client.get('/api/saved').status_code, 401)
        self.addCleanup(app.dependency_overrides.pop, require_user, None)
        with TemporaryDirectory() as folder, patch('backend.saved.DATABASE', Path(folder) / 'test.db'), patch('backend.api.DATABASE', Path(folder) / 'catalog.sqlite3'):
            copyfile(Path(__file__).resolve().parents[1] / 'catalog.sqlite3', Path(folder) / 'catalog.sqlite3')
            app.dependency_overrides[require_user] = lambda: 'a'
            for period in (1, 7):
                result = client.post('/api/plan', json={'period': period, 'budget': 5000}).json()
                key = result['plan_id']
                self.assertTrue(key, result['plan']['status'])
                body = {'plan_id': key, 'title': 'Мой рацион'}
                for _ in range(2):
                    self.assertEqual(client.post('/api/saved', json=body).status_code, 200)
                path = '/api/saved/' + key
                app.dependency_overrides[require_user] = lambda: 'b'
                self.assertEqual(client.get('/api/saved').json(), [])
                self.assertEqual(client.get(path).status_code, 404)
                self.assertEqual(client.patch(path, json={'title': 'Чужой'}).status_code, 404)
                self.assertEqual(client.delete(path).status_code, 404)
                self.assertEqual(client.post('/api/saved', json=body).status_code, 404)
                app.dependency_overrides[require_user] = lambda: 'a'
                plans.clear()
                restored = client.get(path).json()
                self.assertEqual(restored['plan'], result['plan'])
                self.assertTrue(restored['plan_id'])
                self.assertEqual(client.patch(path, json={'title': '  '}).status_code, 422)
                self.assertEqual(client.patch(path, json={'title': 'Новое имя'}).status_code, 200)
                self.assertEqual(client.get('/api/saved').json()[0]['title'], 'Новое имя')
                swap = client.post('/api/swap', json={'plan_id': restored['plan_id'],
                                   'day': 1, 'meal': 'dinner'}).json()
                self.assertIn('proposed', swap, swap.get('status'))
                self.assertEqual(client.get(path).json()['plan'], result['plan'])
                self.assertEqual(client.patch(path, json={'plan_id': swap['plan_id']}).status_code, 200)
                self.assertEqual(client.get(path).json()['plan'], swap['proposed'])
                self.assertEqual(client.get('/api/saved').json()[0]['title'], 'Новое имя')
            self.assertEqual(len(client.get('/api/saved').json()), 2)
            self.assertEqual(client.delete(path).status_code, 200)
            self.assertEqual(client.get(path).status_code, 404)
            self.assertEqual(len(client.get('/api/saved').json()), 1)

    def test_store_products_survive_save_and_restore(self):
        client = TestClient(app)
        self.addCleanup(app.dependency_overrides.pop, require_user, None)
        app.dependency_overrides[require_user] = lambda: 'store-test'
        with TemporaryDirectory() as folder:
            catalog = Path(folder) / 'catalog.sqlite3'
            copyfile(Path(__file__).resolve().parents[1] / 'catalog.sqlite3', catalog)
            store = {'retailer': 'magnit', 'city': 'Тестовый город', 'branch': 'Тестовый филиал'}
            with closing(connect(catalog)) as db:
                rows = db.execute('''SELECT p.name, k.size, v.price_kopecks FROM packages k
                    JOIN products p ON p.id=k.product_id JOIN prices v ON v.package_id=k.id
                    WHERE v.observed_on=(SELECT max(observed_on) FROM prices)
                ''').fetchall()
                import_offers(db, (dict(store, checked_on=date.today().isoformat(), ingredient=name,
                                        size=size, title='Тестовый SKU: ' + name,
                                        url='https://magnit.ru/catalog', price_rub=str(cost / 100))
                                   for name, size, cost in rows))
            with patch('backend.api.DATABASE', catalog), patch('backend.saved.DATABASE', Path(folder) / 'test.db'):
                result = client.post('/api/plan', json={'budget': 6000, 'store': store}).json()
                self.assertEqual(result['plan']['inputs']['store'], store)
                key = result['plan_id']
                self.assertTrue(key, result['plan']['status'])
                self.assertEqual(client.post('/api/saved', json={'plan_id': key, 'title': 'Покупки'}).status_code, 200)
                restored = client.get('/api/saved/' + key).json()['plan']
                self.assertEqual(restored, result['plan'])
                self.assertTrue(all(pack['title'].startswith('Тестовый SKU:')
                                    for line in restored['basket'] for pack in line['packs']))

                original = result['plan']
                bought, edited = original['basket'][:2]
                pack = edited['packs'][0]
                paid_pack = bought['packs'][0]
                actual_paid = bought['cost_kopecks'] + 100 * paid_pack['count']
                request = {'plan_id': key, 'checked': [bought['name']], 'edits': [
                    {'name': edited['name'], 'size': pack['size'], 'price_kopecks': pack['price_kopecks'] + 100},
                    {'name': bought['name'], 'size': paid_pack['size'], 'price_kopecks': paid_pack['price_kopecks'] + 100}]}
                preview = client.post('/api/shopping', json=request)
                self.assertEqual(preview.status_code, 200)
                proposed = preview.json()['proposed']
                purchased, = proposed['shopping']['purchased']
                self.assertEqual(purchased['name'], bought['name'])
                self.assertEqual(purchased['packs'][0]['price_kopecks'], paid_pack['price_kopecks'] + 100)
                self.assertEqual(proposed['paid_kopecks'], actual_paid)
                self.assertEqual(proposed['total_kopecks'],
                                 actual_paid + sum(row['cost_kopecks'] for row in proposed['basket']))
                self.assertEqual(client.get('/api/saved/' + key).json()['plan'], original)

                comparison = client.post('/api/compare', json={'plan_id': preview.json()['plan_id']})
                self.assertEqual(comparison.status_code, 200)
                cheaper = comparison.json()['proposed']
                self.assertLess(cheaper['total_kopecks'], proposed['total_kopecks'])
                self.assertEqual(cheaper['shopping'], proposed['shopping'])
                self.assertEqual(cheaper['inputs'], dict(proposed['inputs'], mode='economy'))
                self.assertEqual(cheaper['as_of'], original['as_of'])
                self.assertEqual(client.get('/api/saved/' + key).json()['plan'], original)

                request['edits'][0]['price_kopecks'] = None
                unavailable = client.post('/api/shopping', json=request).json()
                self.assertIn('proposed', unavailable, unavailable)
                self.assertFalse(any(row['name'] == edited['name'] and p['size'] == pack['size']
                                     for row in unavailable['proposed']['basket'] for p in row['packs']))
                request['edits'][1]['price_kopecks'] = None
                self.assertEqual(client.post('/api/shopping', json=request).status_code, 422)

                leftovers = {row['name']: row['leftover'] for row in proposed['basket'] if row['leftover'] > 0}
                following = client.post('/api/plan', json={'budget': 5000, 'store': store, 'pantry': leftovers,
                                                          'mode': 'quick', 'max_cook_minutes': 50, 'max_repeat': 4}).json()['plan']
                self.assertIn('days', following, following)
                self.assertTrue(all(meal['cook_minutes'] <= 50 for day in following['days'] for meal in day['meals']))
                self.assertTrue(any(row['from_home'] > 0 for row in following['basket']))
                for row in following['basket']:
                    supplied = leftovers.get(row['name'], 0) + sum(p['size'] * p['count'] for p in row['packs'])
                    self.assertEqual(row['leftover'], supplied - row['required'])
