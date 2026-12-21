import unittest
from contextlib import closing
from datetime import date
from pathlib import Path
from shutil import copyfile
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.api import app, plan_owner, plans, require_user
from backend.catalog import connect
from backend.retail import import_offers


class SavedMenus(unittest.TestCase):
    def test_roundtrip(self):
        client = TestClient(app)
        self.assertEqual(client.get('/api/saved').status_code, 401)
        self.addCleanup(app.dependency_overrides.pop, require_user, None)
        self.addCleanup(app.dependency_overrides.pop, plan_owner, None)
        app.dependency_overrides[plan_owner] = lambda: app.dependency_overrides[require_user]()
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
        self.addCleanup(app.dependency_overrides.pop, plan_owner, None)
        app.dependency_overrides[require_user] = lambda: 'store-test'
        app.dependency_overrides[plan_owner] = lambda: 'store-test'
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
                result = client.post('/api/plan', json={'budget': 5000, 'store': store}).json()
                self.assertEqual(result['plan']['inputs']['store'], store)
                key = result['plan_id']
                self.assertTrue(key, result['plan']['status'])
                self.assertEqual(client.post('/api/saved', json={'plan_id': key, 'title': 'Покупки'}).status_code, 200)
                restored = client.get('/api/saved/' + key).json()['plan']
                self.assertEqual(restored, result['plan'])
                self.assertTrue(all(pack['title'].startswith('Тестовый SKU:')
                                    for line in restored['basket'] for pack in line['packs']))
