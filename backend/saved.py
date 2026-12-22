"""Account-specific menu snapshots, independent of the product catalog."""
import json
import sqlite3
from contextlib import closing, contextmanager
from pathlib import Path

DATABASE = Path(__file__).resolve().parents[1] / 'saved-plans.sqlite3'


@contextmanager
def database():
    with closing(sqlite3.connect(DATABASE)) as db, db:
        db.row_factory = sqlite3.Row
        db.execute("""CREATE TABLE IF NOT EXISTS menus (
            owner TEXT NOT NULL, id TEXT NOT NULL, title TEXT NOT NULL,
            created TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
            period INTEGER NOT NULL, total INTEGER NOT NULL, snapshot TEXT NOT NULL,
            PRIMARY KEY(owner, id))""")
        yield db


def store(owner, key, title, plan):
    with database() as db:
        db.execute("""INSERT INTO menus(owner,id,title,period,total,snapshot)
                      VALUES(?,?,?,?,?,?) ON CONFLICT(owner,id) DO NOTHING""",
                   (owner, key, title, plan['inputs']['period'], plan['total_kopecks'],
                    json.dumps(plan, ensure_ascii=False)))


def list_for(owner):
    with database() as db:
        return [dict(row) for row in db.execute(
            'SELECT id,title,created,period,total FROM menus WHERE owner=? ORDER BY created DESC, rowid DESC',
            (owner,))]


def load(owner, key):
    with database() as db:
        row = db.execute('SELECT snapshot FROM menus WHERE owner=? AND id=?', (owner, key)).fetchone()
        return json.loads(row[0]) if row else None


def rename(owner, key, title):
    with database() as db:
        return db.execute('UPDATE menus SET title=? WHERE owner=? AND id=?',
                          (title, owner, key)).rowcount


def replace(owner, key, plan):
    with database() as db:
        return db.execute('UPDATE menus SET period=?,total=?,snapshot=? WHERE owner=? AND id=?',
                          (plan['inputs']['period'], plan['total_kopecks'],
                           json.dumps(plan, ensure_ascii=False), owner, key)).rowcount


def remove(owner, key):
    with database() as db:
        return db.execute('DELETE FROM menus WHERE owner=? AND id=?', (owner, key)).rowcount


@contextmanager
def week_database():
    with database() as db:
        db.execute("""CREATE TABLE IF NOT EXISTS weeks (
            owner TEXT PRIMARY KEY, revision TEXT NOT NULL, started_on TEXT,
            snapshot TEXT, next_inputs TEXT)""")
        db.execute("""CREATE TABLE IF NOT EXISTS week_history (
            owner TEXT NOT NULL, id TEXT NOT NULL, started_on TEXT NOT NULL,
            finished_on TEXT NOT NULL, budget_kopecks INTEGER NOT NULL,
            planned_kopecks INTEGER NOT NULL, receipt_kopecks INTEGER,
            PRIMARY KEY(owner, id))""")
        db.execute("""CREATE TABLE IF NOT EXISTS week_tracking (
            owner TEXT NOT NULL, week_id TEXT NOT NULL, meals TEXT NOT NULL,
            PRIMARY KEY(owner, week_id))""")
        yield db


def load_week(db, owner):
    row = db.execute("""SELECT w.revision,w.started_on,w.snapshot,w.next_inputs,t.meals FROM weeks w
                         LEFT JOIN week_tracking t ON w.owner=t.owner AND t.week_id='active'
                         WHERE w.owner=?""", (owner,)).fetchone()
    if row is None:
        return None
    data = dict(row)
    for field in ('snapshot', 'next_inputs'):
        if data[field] is not None:
            data[field] = json.loads(data[field])
    data['completed_meals'] = json.loads(data.pop('meals') or '[]')
    return data


def week(owner):
    with week_database() as db:
        return load_week(db, owner)


def meal_at(plan, day, meal_type):
    return next((dict(meal, day=day) for meal in plan['days'][day - 1]['meals']
                 if meal['meal'] == meal_type), None)


def start_week(owner, expected, revision, started_on, plan):
    snapshot = json.dumps(plan, ensure_ascii=False)
    with week_database() as db:
        db.execute('BEGIN IMMEDIATE')
        current = load_week(db, owner)
        if (current['revision'] if current else None) != expected:
            return None
        completed = current['completed_meals'] if current else []
        if any(meal_at(plan, meal['day'], meal['meal']) != meal for meal in completed):
            raise ValueError('Новый рацион изменяет уже отмеченные приёмы пищи. Сохрани их в меню или уточни отметки в трекере.')
        if expected is None:
            row = db.execute("""INSERT INTO weeks(owner,revision,started_on,snapshot)
                                VALUES(?,?,?,?) ON CONFLICT(owner) DO NOTHING RETURNING started_on""",
                             (owner, revision, started_on, snapshot)).fetchone()
        else:
            row = db.execute("""UPDATE weeks
                                SET revision=?,started_on=coalesce(started_on,?),snapshot=?,next_inputs=NULL
                                WHERE owner=? AND revision=? RETURNING started_on""",
                             (revision, started_on, snapshot, owner, expected)).fetchone()
        return load_week(db, owner) if row else None


def track_meal(owner, expected, revision, day, meal_type, eaten):
    with week_database() as db:
        db.execute('BEGIN IMMEDIATE')
        current = load_week(db, owner)
        if not current or current['revision'] != expected or current['snapshot'] is None:
            return None
        meal = meal_at(current['snapshot'], day, meal_type)
        if meal is None:
            raise ValueError('Приём пищи не найден в текущей неделе.')
        meals = [entry for entry in current['completed_meals']
                 if (entry['day'], entry['meal']) != (day, meal_type)]
        if eaten:
            meals.append(meal)
        db.execute("""INSERT INTO week_tracking(owner,week_id,meals) VALUES(?,'active',?)
                      ON CONFLICT(owner,week_id) DO UPDATE SET meals=excluded.meals""",
                   (owner, json.dumps(meals, ensure_ascii=False)))
        db.execute('UPDATE weeks SET revision=? WHERE owner=?', (revision, owner))
        return load_week(db, owner)


def week_history(owner):
    with week_database() as db:
        rows = [dict(row) for row in db.execute("""SELECT h.id,h.started_on,h.finished_on,h.budget_kopecks,
            h.planned_kopecks,h.receipt_kopecks,t.meals FROM week_history h
            LEFT JOIN week_tracking t ON h.owner=t.owner AND h.id=t.week_id
            WHERE h.owner=? ORDER BY h.finished_on DESC, h.rowid DESC""", (owner,))]
        for row in rows:
            log = row.pop('meals')
            row['tracked_meals'] = len(json.loads(log)) if log is not None else None
        return rows


def finish_week(owner, expected, revision, next_inputs, finished_on, budget, planned, receipt):
    with week_database() as db:
        row = db.execute("SELECT started_on FROM weeks WHERE owner=? AND revision=? AND snapshot IS NOT NULL",
                         (owner, expected)).fetchone()
        if row is None:
            return False
        updated = db.execute("""UPDATE weeks SET revision=?,started_on=NULL,snapshot=NULL,next_inputs=?
                                WHERE owner=? AND revision=? AND snapshot IS NOT NULL""",
                             (revision, json.dumps(next_inputs, ensure_ascii=False), owner, expected))
        if not updated.rowcount:
            return False
        db.execute("""INSERT INTO week_history(owner,id,started_on,finished_on,budget_kopecks,planned_kopecks,receipt_kopecks)
                      VALUES(?,?,?,?,?,?,?)""", (owner, revision, row['started_on'], finished_on, budget, planned, receipt))
        db.execute("UPDATE week_tracking SET week_id=? WHERE owner=? AND week_id='active'", (revision, owner))
        return True
