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
