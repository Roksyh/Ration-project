import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.api import app, plans, require_user


class SavedMenus(unittest.TestCase):
    def test_roundtrip(self):
        client = TestClient(app)
        self.assertEqual(client.get('/api/saved').status_code, 401)
        self.addCleanup(app.dependency_overrides.pop, require_user, None)
        with TemporaryDirectory() as folder, patch('backend.saved.DATABASE', Path(folder) / 'test.db'):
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
