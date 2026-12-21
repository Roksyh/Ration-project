"""Local web API for RationOpt's existing console optimizer."""
from collections import OrderedDict
from contextlib import closing
from datetime import date
import json
import os
from decimal import Decimal
from pathlib import Path
from threading import Lock
from typing import Literal
from uuid import uuid4

from fastapi import FastAPI, HTTPException
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .catalog import connect
from .day import plan_day, plan_week
from .retail import STORES, attach_products, snapshots
from .store_feed import refresh
from .swap import propose_swap

ROOT = Path(__file__).resolve().parents[1]
DATABASE = Path(os.environ.get('RATIONOPT_CATALOG', ROOT / 'catalog.sqlite3'))
FEEDS = Path(os.environ.get('RATIONOPT_STORE_FEEDS', ROOT / 'store_feeds.json'))
MAGNIT_ONLINE = ('magnit', 'Онлайн-каталог', 'Без адреса')
app = FastAPI(title='RationOpt')
plans = OrderedDict()
plans_lock = Lock()


class StoreRequest(BaseModel):
    retailer: Literal['5ka', 'magnit', 'chizhik', 'perekrestok']
    city: str
    branch: str


class PlanRequest(BaseModel):
    period: Literal[1, 7] = 7
    budget: Decimal = Field(gt=0, le=100_000_000, decimal_places=2)
    targets: tuple[Decimal, Decimal, Decimal, Decimal] = (2200, 120, 80, 250)
    tolerance: tuple[Decimal, Decimal, Decimal, Decimal] = (5, 5, 5, 5)
    excluded: list[int] = Field(default_factory=list)
    max_repeat: int = Field(default=3, ge=1, le=7)
    variety: bool = True
    store: StoreRequest | None = None


class SwapRequest(BaseModel):
    plan_id: str
    day: int = Field(ge=1, le=7)
    meal: Literal['breakfast', 'lunch', 'dinner']


def remember(plan):
    if 'days' not in plan:
        return None
    plan_id = uuid4().hex
    with plans_lock:
        plans[plan_id] = plan
        if len(plans) > 128:
            plans.popitem(last=False)
    return plan_id


def snapshot_date(db):
    latest = db.execute('SELECT max(observed_on) FROM prices').fetchone()[0]
    return date.fromisoformat(latest) if latest else date.today()


@app.get('/api/catalog')
def catalog():
    with closing(connect(DATABASE)) as db:
        products = [dict(id=pid, name=name, unit=unit) for pid, name, unit in
                    db.execute('SELECT id,name,unit FROM products ORDER BY name')]
        recipes = [dict(id=rid, name=name, instructions=instructions) for rid, name, instructions in
                   db.execute('SELECT id,name,instructions FROM recipes ORDER BY id')]
        return dict(products=products, recipes=recipes, as_of=snapshot_date(db).isoformat())


def configured_feeds():
    default = json.loads(Path(__file__).with_name('magnit_online.json').read_text(encoding='utf-8'))
    custom = json.loads(FEEDS.read_text(encoding='utf-8')) if FEEDS.is_file() else []
    return [*custom, default]


@app.get('/api/stores')
def stores():
    with closing(connect(DATABASE)) as db:
        locations = {(row['retailer'], row['city'], row['branch']): row for row in snapshots(db)}
        for feed in configured_feeds():
            key = feed['retailer'], feed['city'], feed['branch']
            locations.setdefault(key, dict(zip(('retailer', 'city', 'branch'), key), checked_on=None))
        for key, row in locations.items():
            row['online'] = key == MAGNIT_ONLINE
        return dict(retailers=[dict(code=code, name=name) for code, name in STORES.items()], snapshots=list(locations.values()))


@app.post('/api/plan')
def calculate(request: PlanRequest):
    with closing(connect(DATABASE)) as db:
        try:
            planner = plan_week if request.period == 7 else plan_day
            weekly = dict(max_repeat=request.max_repeat, variety=request.variety) if request.period == 7 else {}
            store = None
            as_of = snapshot_date(db)
            if request.store:
                selected = request.store.model_dump()
                def same_store(row):
                    return all(row[k] == v for k, v in selected.items())

                match = next((row for row in snapshots(db) if same_store(row)), None)
                feed = next((row for row in configured_feeds() if same_store(row)), None)
                if feed and (not match or match['checked_on'] != date.today().isoformat()):
                    try:
                        refresh(db, feed)
                    except (OSError, ValueError) as exc:
                        raise HTTPException(status_code=502, detail='Не удалось обновить цены с сайта выбранного магазина.') from exc
                    match = next((row for row in snapshots(db) if same_store(row)), None)
                if not match:
                    raise HTTPException(status_code=422, detail='Для этого магазина пока нет подтверждённых цен с названиями товаров.')
                store = (match['retailer'], match['city'], match['branch'])
                as_of = date.fromisoformat(match['checked_on'])
            result = planner(db, int(request.budget * 100), request.targets, request.tolerance,
                             excluded=request.excluded, as_of=as_of, store=store, **weekly)
            attach_products(db, result)
        except (ValueError, ArithmeticError) as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
    return dict(plan=result, plan_id=remember(result))


@app.post('/api/swap')
def change_meal(request: SwapRequest):
    with plans_lock:
        plan = plans.get(request.plan_id)
        if plan is not None:
            plans.move_to_end(request.plan_id)
    if plan is None:
        raise HTTPException(status_code=404, detail='Срок действия плана истёк. Рассчитайте меню заново.')
    with closing(connect(DATABASE)) as db:
        try:
            result = propose_swap(db, plan, request.day, request.meal)
            if 'proposed' in result:
                attach_products(db, result['proposed'])
        except (ValueError, ArithmeticError) as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
    return dict(**result, plan_id=remember(result['proposed']) if 'proposed' in result else None)


# The production build and API share one origin for local/offline use.
DIST = ROOT / 'frontend' / 'dist'
if DIST.is_dir():
    app.mount('/', StaticFiles(directory=DIST, html=True), name='web')
