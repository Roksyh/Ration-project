import unittest
from collections import Counter
from copy import deepcopy
from pathlib import Path
from shutil import copyfile
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.api import app, plans, remember, require_user


class WeekCycleTests(unittest.TestCase):
    def test_completed_week_supplies_the_next_week(self):
        client = TestClient(app)
        self.assertEqual(client.get('/api/week').status_code, 401)
        self.assertEqual(client.get('/api/week/history').status_code, 401)
        self.assertEqual(client.put('/api/week/meal', json={'revision': 'unknown', 'day': 1, 'meal': 'breakfast', 'eaten': True}).status_code, 401)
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
                alternative = client.post('/api/plan', json={
                    'budget': 5000, 'period': 7, 'previous_plan_id': original['plan_id'],
                }).json()
                self.assertTrue(alternative.get('plan_id'), alternative)
                self.assertNotEqual(
                    Counter(meal['recipe_id'] for day in original['plan']['days'] for meal in day['meals']),
                    Counter(meal['recipe_id'] for day in alternative['plan']['days'] for meal in day['meals']),
                )
                self.assertLessEqual(alternative['plan']['total_kopecks'], 500000)
                self.assertEqual(alternative['plan']['inputs'], original['plan']['inputs'])
                started = client.put('/api/week', json={'plan_id': original['plan_id']})
                self.assertEqual(started.status_code, 200)
                revision = started.json()['revision']
                self.assertEqual(client.put('/api/week', json={'plan_id': original['plan_id']}).status_code, 409)

                mark = {'revision': revision, 'day': 1, 'meal': 'breakfast', 'eaten': True}
                marked = client.put('/api/week/meal', json=mark)
                self.assertEqual(marked.status_code, 200)
                breakfast = dict(original['plan']['days'][0]['meals'][0], day=1)
                self.assertEqual(marked.json()['completed_meals'], [breakfast])
                self.assertEqual(client.put('/api/week/meal', json=mark).status_code, 409)
                revision = marked.json()['revision']
                marked_again = client.put('/api/week/meal', json=dict(mark, revision=revision)).json()
                self.assertEqual(marked_again['completed_meals'], [breakfast])
                lunch = client.put('/api/week/meal', json=dict(mark, revision=marked_again['revision'], meal='lunch')).json()
                self.assertEqual(len(lunch['completed_meals']), 2)
                undone = client.put('/api/week/meal', json=dict(mark, revision=lunch['revision'], meal='lunch', eaten=False)).json()
                self.assertEqual(undone['completed_meals'], [breakfast])
                revision = undone['revision']

                revised = deepcopy(original['plan'])
                revised['days'][0]['meals'][0]['portions'] += 1
                changed_id = remember(revised, 'week-owner')
                self.assertEqual(client.put('/api/week', json={'revision': revision, 'plan_id': changed_id}).status_code, 409)
                restored = client.put('/api/week', json={'revision': revision, 'plan_id': original['plan_id']}).json()
                self.assertEqual(restored['completed_meals'], [breakfast])
                revision = restored['revision']

                plans.clear()
                reopened = client.get('/api/week/plan').json()
                self.assertEqual(reopened['plan'], original['plan'])
                self.assertEqual(reopened['week']['revision'], revision)
                self.assertEqual(reopened['week']['completed_meals'], [breakfast])
                swap_request = {'plan_id': reopened['plan_id'], 'week_revision': revision, 'day': 1, 'meal': 'breakfast'}
                self.assertEqual(client.post('/api/swap', json=swap_request).status_code, 409)
                preview = client.post('/api/swap', json=dict(swap_request, day=2, meal='dinner'))
                self.assertEqual(preview.status_code, 200)
                self.assertIn('proposed', preview.json(), preview.json())
                self.assertEqual(dict(preview.json()['proposed']['days'][0]['meals'][0], day=1), breakfast)
                app.dependency_overrides[require_user] = lambda: 'week-stranger'
                self.assertIsNone(client.get('/api/week').json())
                self.assertEqual(client.get('/api/week/plan').status_code, 404)
                self.assertEqual(client.put('/api/week/meal', json=dict(mark, revision=revision)).status_code, 409)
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
                self.assertEqual(entry['tracked_meals'], 1)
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
                self.assertEqual(next_started['completed_meals'], [])

                self.assertEqual(client.post('/api/week/finish', json={'revision': next_started['revision']}).status_code, 200)
                estimated, confirmed = client.get('/api/week/history').json()
                self.assertIsNone(estimated['receipt_kopecks'])
                self.assertEqual(estimated['planned_kopecks'], following['plan']['total_kopecks'])
                self.assertEqual(confirmed, entry)
                app.dependency_overrides[require_user] = lambda: 'week-stranger'
                self.assertEqual(client.get('/api/week/history').json(), [])
