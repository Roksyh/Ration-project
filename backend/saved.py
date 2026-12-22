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
        yield db


def week(owner):
    with week_database() as db:
        row = db.execute('SELECT revision,started_on,snapshot,next_inputs FROM weeks WHERE owner=?',
                         (owner,)).fetchone()
    if row is None:
        return None
    data = dict(row)
    for field in ('snapshot', 'next_inputs'):
        if data[field] is not None:
            data[field] = json.loads(data[field])
    return data


def start_week(owner, expected, revision, started_on, plan):
    snapshot = json.dumps(plan, ensure_ascii=False)
    with week_database() as db:
        if expected is None:
            row = db.execute("""INSERT INTO weeks(owner,revision,started_on,snapshot)
                                VALUES(?,?,?,?) ON CONFLICT(owner) DO NOTHING RETURNING started_on""",
                             (owner, revision, started_on, snapshot)).fetchone()
        else:
            row = db.execute("""UPDATE weeks
                                SET revision=?,started_on=coalesce(started_on,?),snapshot=?,next_inputs=NULL
                                WHERE owner=? AND revision=? RETURNING started_on""",
                             (revision, started_on, snapshot, owner, expected)).fetchone()
        return row['started_on'] if row else None


def week_history(owner):
    with week_database() as db:
        return [dict(row) for row in db.execute("""SELECT id,started_on,finished_on,budget_kopecks,
            planned_kopecks,receipt_kopecks FROM week_history WHERE owner=?
            ORDER BY finished_on DESC, rowid DESC""", (owner,))]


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
        return True
