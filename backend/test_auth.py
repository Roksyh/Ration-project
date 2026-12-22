import unittest
from pathlib import Path
from shutil import copyfile
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.api import app, remember


@patch('backend.auth.client_id', return_value='test.apps.googleusercontent.com')
class AuthTests(unittest.TestCase):
    def test_account(self, client_id):
        with TemporaryDirectory() as folder:
            catalog = Path(folder) / 'catalog.sqlite3'
            copyfile(Path(__file__).resolve().parents[1] / 'catalog.sqlite3', catalog)
            with patch('backend.api.DATABASE', catalog), patch('backend.saved.DATABASE', Path(folder) / 'saved.db'):
                self.check_account(client_id)

    def check_account(self, client_id):
        client = TestClient(app, headers={'Origin': 'http://testserver'})
        self.assertEqual(client.get('/api/catalog').status_code, 200)
        params = {'budget': 1500, 'period': 1}
        self.assertEqual(client.post('/api/plan', json=params).status_code, 401)
        self.assertEqual(client.post('/api/swap', json={'plan_id': 'test', 'day': 1, 'meal': 'dinner'}).status_code, 401)
        self.assertEqual(client.post('/api/compare', json={'plan_id': 'test'}).status_code, 401)
        self.assertEqual(client.post('/api/shopping', json={'plan_id': 'test', 'edits': [
            {'name': 'Молоко', 'size': 900, 'price_kopecks': 10000}
        ]}).status_code, 401)
        nonce = client.get('/api/auth/session').json()['nonce']
        claims = {'sub': 'one', 'name': 'Test', 'nonce': 'wrong'}
        with patch('backend.auth.verify_oauth2_token', return_value=claims) as verify:
            data = {'credential': 'test'}
            self.assertEqual(client.post('/api/auth/google', json=data).status_code, 401)
            claims['nonce'] = nonce
            self.assertEqual(client.post('/api/auth/google', json=data).status_code, 200)
            self.assertEqual(verify.call_args.args[2], client_id.return_value)
        self.assertEqual(client.post('/api/plan', json=params, headers={'Origin': 'https://example.org'}).status_code, 403)
        plan = client.post('/api/plan', json=params).json()
        save = {'plan_id': plan['plan_id'], 'title': 'Тестовый рацион'}
        self.assertTrue(save['plan_id'])
        self.assertEqual(client.post('/api/saved', json=save, headers={'Origin': 'https://example.org'}).status_code, 403)
        self.assertEqual(client.post('/api/saved', json=save).status_code, 200)
        self.assertEqual(client.get('/api/saved/' + save['plan_id']).json()['plan'], plan['plan'])
        foreign = remember({'days': []}, 'two')
        swap = {'plan_id': foreign, 'day': 1, 'meal': 'lunch'}
        self.assertEqual(client.post('/api/swap', json=swap).status_code, 404)
        self.assertEqual(client.post('/api/compare', json={'plan_id': foreign}).status_code, 404)
        self.assertEqual(client.post('/api/auth/logout', headers={'Origin': 'https://example.org'}).status_code, 403)
        self.assertEqual(client.post('/api/auth/logout').status_code, 200)
        self.assertEqual(client.get('/api/saved').status_code, 401)
        self.assertEqual(client.post('/api/plan', json=params).status_code, 401)
