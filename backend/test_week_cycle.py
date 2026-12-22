import unittest
from pathlib import Path
from shutil import copyfile
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.api import app, plans, require_user


class WeekCycleTests(unittest.TestCase):
    def test_completed_week_supplies_the_next_week(self):
        client = TestClient(app)
        self.assertEqual(client.get('/api/week').status_code, 401)
        self.assertEqual(client.get('/api/week/history').status_code, 401)
        self.addCleanup(app.dependency_overrides.pop, require_user, None)
        app.dependency_overrides[require_user] = lambda: 'week-owner'

        with TemporaryDirectory() as folder:
            catalog = Path(folder) / 'catalog.sqlite3'
            copyfile(Path(__file__).resolve().parents[1] / 'catalog.sqlite3', catalog)
            with patch('backend.api.DATABASE', catalog), patch('backend.saved.DATABASE', Path(folder) / 'saved.db'):
                self.assertIsNone(client.get('/api/week').json())
                self.assertEqual(client.get('/api/week/history').json(), [])
                original = client.post('/api/plan', json={'budget': 5000, 'period': 7}).json()
                self.assertTrue(original['plan_id'])
                started = client.put('/api/week', json={'plan_id': original['plan_id']})
                self.assertEqual(started.status_code, 200)
                revision = started.json()['revision']
                self.assertEqual(client.put('/api/week', json={'plan_id': original['plan_id']}).status_code, 409)

                plans.clear()
                reopened = client.get('/api/week/plan').json()
                self.assertEqual(reopened['plan'], original['plan'])
                self.assertEqual(reopened['week']['revision'], revision)
                app.dependency_overrides[require_user] = lambda: 'week-stranger'
                self.assertIsNone(client.get('/api/week').json())
                self.assertEqual(client.get('/api/week/plan').status_code, 404)
                app.dependency_overrides[require_user] = lambda: 'week-owner'

                leftovers = {row['name']: row['leftover'] for row in original['plan']['basket']
                             if row['leftover'] > 0}
                corrected = next(row for row in original['plan']['basket']
                                 if row['leftover'] > 1 and row['unit'] != 'pc')
                leftovers[corrected['name']] -= 1
                finish = {'revision': revision, 'pantry': leftovers, 'receipt_total': '4500.23'}
                self.assertEqual(client.post('/api/week/finish', json=dict(finish, revision='stale')).status_code, 409)
                self.assertEqual(client.post('/api/week/finish', json=dict(finish, pantry={'Неизвестный продукт': 10})).status_code, 422)
                self.assertEqual(client.post('/api/week/finish', json=dict(finish, receipt_total='-5')).status_code, 422)
                self.assertEqual(client.get('/api/week/history').json(), [])
                completed = client.post('/api/week/finish', json=finish)
                self.assertEqual(completed.status_code, 200)
                self.assertEqual(client.post('/api/week/finish', json=finish).status_code, 409)
                self.assertEqual(client.get('/api/week').json(), completed.json())
                entry, = client.get('/api/week/history').json()
                self.assertEqual(entry['budget_kopecks'], 500000)
                self.assertEqual(entry['planned_kopecks'], original['plan']['total_kopecks'])
                self.assertEqual(entry['receipt_kopecks'], 450023)
                self.assertEqual(entry['started_on'], started.json()['started_on'])
                self.assertGreaterEqual(entry['finished_on'], entry['started_on'])
                next_inputs = completed.json()['next_inputs']
                self.assertEqual(next_inputs, dict(original['plan']['inputs'], pantry=next_inputs['pantry']))
                self.assertEqual({name: float(qty) for name, qty in next_inputs['pantry'].items()}, leftovers)

                following = client.post('/api/plan', json=next_inputs).json()
                self.assertTrue(any(row['from_home'] > 0 for row in following['plan']['basket']))
                next_started = client.put('/api/week', json={'plan_id': following['plan_id'],
                                                          'revision': completed.json()['revision']}).json()
                self.assertTrue(next_started['active'])
                self.assertIsNone(next_started['next_inputs'])

                self.assertEqual(client.post('/api/week/finish', json={'revision': next_started['revision']}).status_code, 200)
                estimated, confirmed = client.get('/api/week/history').json()
                self.assertIsNone(estimated['receipt_kopecks'])
                self.assertEqual(estimated['planned_kopecks'], following['plan']['total_kopecks'])
                self.assertEqual(confirmed, entry)
                app.dependency_overrides[require_user] = lambda: 'week-stranger'
                self.assertEqual(client.get('/api/week/history').json(), [])
