"""Local web API for RationOpt's existing console optimizer."""
from collections import Counter, OrderedDict
from contextlib import asynccontextmanager, closing
from datetime import date
import json
import os
from decimal import Decimal
from pathlib import Path
from threading import Lock
from typing import Literal
from uuid import uuid4

from fastapi import Depends, FastAPI, HTTPException
from fastapi.responses import FileResponse
from .auth import require_user, router
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .catalog import connect
from .day import MEALS, plan_day, plan_week
from .retail import STORES, snapshots
from .recipes import load as load_recipes, recipe_rows
from .shopping import Shopping
from .store_feed import refresh
from .swap import describe_change, propose_swap
from . import saved

ROOT = Path(__file__).resolve().parents[1]
DATABASE = Path(os.environ.get('RATIONOPT_CATALOG', ROOT / 'catalog.sqlite3'))
FEEDS = Path(os.environ.get('RATIONOPT_STORE_FEEDS', ROOT / 'store_feeds.json'))
MAGNIT_ONLINE = ('magnit', 'Онлайн-каталог', 'Без адреса')


@asynccontextmanager
async def lifespan(_app):
    with closing(connect(DATABASE)) as db:
        load_recipes(db, combinations=True)
    yield


app = FastAPI(title='RationOpt', lifespan=lifespan)
app.include_router(router)
plans = OrderedDict()
plans_lock = Lock()
recipe_sources = {r['name']: r['source_url'] for r in recipe_rows() if 'source_url' in r}


class StoreRequest(BaseModel):
    retailer: Literal['5ka', 'magnit', 'chizhik', 'perekrestok']
    city: str
    branch: str


class PlanRequest(BaseModel, validate_default=True):
    period: Literal[1, 7] = 7
    budget: Decimal = Field(gt=0, le=100_000_000, decimal_places=2)
    targets: tuple[Decimal, Decimal, Decimal, Decimal] = (2200, 120, 80, 250)
    tolerance: tuple[Decimal, Decimal, Decimal, Decimal] = (5, 5, 5, 5)
    excluded: list[int] = Field(default_factory=list)
    max_repeat: int = Field(default=3, ge=1, le=7)
    variety: bool = True
    store: StoreRequest | None = None
    mode: Literal['fitness', 'economy', 'quick'] = 'fitness'
    max_cook_minutes: int = Field(default=50, ge=10, le=120)
    pantry: dict[str, Decimal] = Field(default_factory=dict, max_length=200)
    previous_plan_id: str | None = Field(default=None, exclude=True)


class ShelfEdit(BaseModel):
    name: str
    size: int = Field(gt=0)
    price_kopecks: int | None = Field(gt=0, le=100_000_000)
    url: str | None = None


class BasketPlanRequest(BaseModel):
    plan_id: str
    checked: list[str] = Field(default_factory=list, max_length=200)
    week_revision: str | None = None


class ShoppingRequest(BasketPlanRequest):
    edits: list[ShelfEdit] = Field(default_factory=list, min_length=1, max_length=200)


class SwapRequest(BaseModel):
    plan_id: str
    day: int = Field(ge=1, le=7)
    meal: Literal['breakfast', 'lunch', 'dinner']
    week_revision: str | None = None


class ActiveWeekRequest(BaseModel):
    plan_id: str
    revision: str | None = None


class TrackMealRequest(BaseModel):
    revision: str
    day: int = Field(ge=1, le=7)
    meal: Literal['breakfast', 'lunch', 'dinner']
    eaten: bool


class FinishWeekRequest(BaseModel):
    revision: str
    pantry: dict[str, Decimal] = Field(default_factory=dict, max_length=200)
    receipt_total: Decimal | None = Field(default=None, ge=0, le=100_000_000, decimal_places=2)


def remember(plan, owner):
    if 'days' not in plan and 'meals' not in plan:
        return None
    plan_id = uuid4().hex
    with plans_lock:
        plans[owner, plan_id] = plan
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
        recipes = [dict(id=rid, name=name, instructions=instructions, source_url=recipe_sources.get(name)) for rid, name, instructions in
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


def cached_plan(owner, key):
    with plans_lock:
        lookup = (owner, key)
        if lookup in plans:
            plans.move_to_end(lookup)
            return plans[lookup]
        return None


@app.post('/api/plan')
def calculate(request: PlanRequest, owner: str = Depends(require_user)):
    previous = None
    if request.previous_plan_id:
        old = cached_plan(owner, request.previous_plan_id)
        if old is None:
            raise HTTPException(404, 'Предыдущий расчёт устарел. Открой параметры и собери рацион заново.')
        days = old.get('days', [old])
        if len(days) != request.period:
            raise HTTPException(422, 'Другой вариант можно подобрать только на тот же период.')
        previous = Counter(meal['recipe_id'] for day in days for meal in day['meals'])
    with closing(connect(DATABASE)) as db:
        try:
            store = None
            as_of = snapshot_date(db)
            prices_stale = False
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
                        if not match:
                            raise HTTPException(status_code=502, detail='Не удалось получить подтверждённые цены магазина.') from exc
                        prices_stale = True
                    else:
                        match = next((row for row in snapshots(db) if same_store(row)), None)
                if not match:
                    raise HTTPException(status_code=422, detail='Для этого магазина пока нет подтверждённых цен с названиями товаров.')
                store = (match['retailer'], match['city'], match['branch'])
                as_of = date.fromisoformat(match['checked_on'])
            pantry = {}
            for name, amount in request.pantry.items():
                half = amount * 2
                if not 0 <= amount <= 100_000 or half != int(half):
                    raise ValueError('Укажите запас от 0 до 100 000 с шагом 0,5.')
                if half:
                    pantry[name] = int(half)
            result = run_plan(db, request, as_of, store, Shopping(pantry=pantry), previous=previous)
            if prices_stale:
                result['prices_stale'] = True
        except (ValueError, ArithmeticError) as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
    result['inputs'] = request.model_dump(mode='json')
    return dict(plan=result, plan_id=remember(result, owner))


def run_plan(db, request, as_of, store, shopping, fixed=None, previous=None):
    planner = plan_week if request.period == 7 else plan_day
    weekly = dict(max_repeat=request.max_repeat, variety=request.variety, fixed=fixed) if request.period == 7 else {}
    db.execute('BEGIN')
    return planner(db, int(request.budget * 100), request.targets, request.tolerance,
                   excluded=request.excluded, as_of=as_of, store=store,
                   mode=request.mode, max_cook_minutes=request.max_cook_minutes, shopping=shopping,
                   previous=previous, **weekly)


def week_progress(week):
    return dict(revision=week['revision'], started_on=week['started_on'],
                active=week['snapshot'] is not None, next_inputs=week['next_inputs'],
                completed_meals=week['completed_meals']) if week else None


@app.get('/api/week')
def current_week(owner: str = Depends(require_user)):
    return week_progress(saved.week(owner))


@app.get('/api/week/history')
def week_history(owner: str = Depends(require_user)):
    return saved.week_history(owner)


@app.get('/api/week/plan')
def open_week(owner: str = Depends(require_user)):
    week = saved.week(owner)
    if not week or week['snapshot'] is None:
        raise HTTPException(404, 'Текущая неделя не найдена.')
    plan = week['snapshot']
    return dict(plan=plan, plan_id=remember(plan, owner), week=week_progress(week))


@app.put('/api/week')
def start_week(request: ActiveWeekRequest, owner: str = Depends(require_user)):
    plan = cached_plan(owner, request.plan_id)
    if plan is None:
        raise HTTPException(404, 'Срок действия плана истёк. Рассчитай меню заново.')
    if len(plan.get('days', [])) != 7:
        raise HTTPException(422, 'Выбери рассчитанный рацион на семь дней.')
    revision = uuid4().hex
    try:
        updated = saved.start_week(owner, request.revision, revision, date.today().isoformat(), plan)
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc
    if not updated:
        raise HTTPException(409, 'Текущая неделя уже изменилась. Открой её заново.')
    return week_progress(updated)


@app.put('/api/week/meal')
def track_meal(request: TrackMealRequest, owner: str = Depends(require_user)):
    try:
        updated = saved.track_meal(owner, request.revision, uuid4().hex, request.day, request.meal, request.eaten)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    if not updated:
        raise HTTPException(409, 'Текущая неделя уже изменилась. Открой её заново.')
    return week_progress(updated)


@app.post('/api/week/finish')
def finish_week(request: FinishWeekRequest, owner: str = Depends(require_user)):
    week = saved.week(owner)
    if not week or week['revision'] != request.revision or week['snapshot'] is None:
        raise HTTPException(409, 'Текущая неделя уже изменилась. Открой её заново.')
    plan = week['snapshot']
    units = {item['name']: item['unit'] for item in plan['basket']}
    pantry = {}
    for name, amount in request.pantry.items():
        if name not in units:
            raise HTTPException(422, 'В списке есть продукт, которого нет в корзине недели.')
        step = 1 if units[name] == 'pc' else 2
        if not 0 <= amount <= 100_000 or amount * step != int(amount * step):
            raise HTTPException(422, 'Проверь количество: шаг 0,5 для граммов и миллилитров, для штучных продуктов — 1.')
        if amount:
            pantry[name] = amount
    previous = PlanRequest.model_validate({**plan['inputs'], 'pantry': pantry})
    revision = uuid4().hex
    next_inputs = previous.model_dump(mode='json')
    receipt = int(request.receipt_total * 100) if request.receipt_total is not None else None
    if not saved.finish_week(owner, request.revision, revision, next_inputs, date.today().isoformat(),
                             int(previous.budget * 100), plan['total_kopecks'], receipt):
        raise HTTPException(409, 'Текущая неделя уже изменилась. Открой её заново.')
    return dict(revision=revision, started_on=None, active=False, next_inputs=next_inputs, completed_meals=[])


def fixed_week_meals(owner, plan, revision):
    if revision is None:
        return {}
    week = saved.week(owner)
    if (not week or week['revision'] != revision or week['snapshot'] is None
            or json.dumps(plan, sort_keys=True) != json.dumps(week['snapshot'], sort_keys=True)):
        raise HTTPException(409, 'Текущая неделя уже изменилась. Открой её заново.')
    return {(meal['day'] - 1, MEALS.index(meal['meal'])): (meal['recipe_id'], int(meal['portions'] * 2))
            for meal in week['completed_meals']}


@app.post('/api/shopping')
def replan_shopping(request: ShoppingRequest, owner: str = Depends(require_user)):
    plan = cached_plan(owner, request.plan_id)
    if plan is None:
        raise HTTPException(404, 'Срок действия плана истёк. Рассчитай меню заново.')
    if not plan.get('store'):
        raise HTTPException(422, 'Пересчёт покупок доступен для плана с выбранным магазином.')
    fixed = fixed_week_meals(owner, plan, request.week_revision)
    with closing(connect(DATABASE)) as db:
        try:
            shopping = Shopping.from_plan(plan).revise(plan['basket'], request.checked,
                                                       [edit.model_dump() for edit in request.edits])
            revised = run_plan(db, PlanRequest.model_validate(plan['inputs']),
                               date.fromisoformat(plan['as_of']), plan['store'], shopping, fixed)
        except (ValueError, ArithmeticError) as exc:
            raise HTTPException(422, str(exc)) from exc
    if 'basket' not in revised:
        return dict(revised, plan_id=None)
    revised['inputs'] = plan['inputs']
    return dict(**describe_change(plan, revised), plan_id=remember(revised, owner))


@app.post('/api/compare')
def compare_plan(request: BasketPlanRequest, owner: str = Depends(require_user)):
    plan = cached_plan(owner, request.plan_id)
    if plan is None:
        raise HTTPException(404, 'Срок действия плана истёк. Рассчитай меню заново.')
    if plan.get('mode', 'fitness') != 'fitness':
        raise HTTPException(422, 'Сравнение доступно для рациона в режиме «Фитнес».')
    fixed = fixed_week_meals(owner, plan, request.week_revision)
    with closing(connect(DATABASE)) as db:
        try:
            inputs = PlanRequest.model_validate({**plan['inputs'], 'mode': 'economy'})
            shopping = Shopping.from_plan(plan).revise(plan['basket'], request.checked, [])
            alternative = run_plan(db, inputs, date.fromisoformat(plan['as_of']), plan['store'], shopping, fixed)
        except (ValueError, ArithmeticError) as exc:
            raise HTTPException(422, str(exc)) from exc
    if 'basket' not in alternative:
        return dict(alternative, plan_id=None)
    if alternative['total_kopecks'] >= plan['total_kopecks']:
        return dict(status='no_cheaper_plan', plan_id=None)
    alternative['inputs'] = inputs.model_dump(mode='json')
    return dict(**describe_change(plan, alternative), plan_id=remember(alternative, owner))


@app.post('/api/swap')
def change_meal(request: SwapRequest, owner: str = Depends(require_user)):
    plan = cached_plan(owner, request.plan_id)
    if plan is None:
        raise HTTPException(status_code=404, detail='Срок действия плана истёк. Рассчитайте меню заново.')
    fixed = fixed_week_meals(owner, plan, request.week_revision)
    if (request.day - 1, MEALS.index(request.meal)) in fixed:
        raise HTTPException(409, 'Этот приём пищи уже отмечен. При необходимости уточни отметку в трекере.')
    with closing(connect(DATABASE)) as db:
        try:
            db.execute('BEGIN')
            result = propose_swap(db, plan, request.day, request.meal, fixed=fixed)
        except (ValueError, ArithmeticError) as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
    if 'proposed' in result:
        result['proposed']['inputs'] = plan['inputs']
    return dict(**result, plan_id=remember(result['proposed'], owner) if 'proposed' in result else None)


class SaveRequest(BaseModel):
    plan_id: str
    title: str = Field(min_length=1, max_length=80)


@app.post('/api/saved')
def save_menu(request: SaveRequest, owner: str = Depends(require_user)):
    plan = cached_plan(owner, request.plan_id)
    if not plan:
        raise HTTPException(404, 'Срок действия плана истёк. Рассчитай меню заново.')
    if not request.title.strip():
        raise HTTPException(422, 'Введи название рациона.')
    saved.store(owner, request.plan_id, request.title.strip(), plan)
    return {'id': request.plan_id}


@app.get('/api/saved')
def saved_menus(owner: str = Depends(require_user)):
    return saved.list_for(owner)


@app.get('/api/saved/{key}')
def saved_menu(key: str, owner: str = Depends(require_user)):
    plan = saved.load(owner, key)
    if not plan:
        raise HTTPException(404, 'Рацион не найден.')
    return dict(plan=plan, plan_id=remember(plan, owner))


class RenameMenu(BaseModel):
    title: str = Field(min_length=1, max_length=80)


class ReplaceMenu(BaseModel):
    plan_id: str


@app.patch('/api/saved/{key}')
def edit_menu(key: str, request: RenameMenu | ReplaceMenu, owner: str = Depends(require_user)):
    if isinstance(request, RenameMenu):
        title = request.title.strip()
        if not title:
            raise HTTPException(422, 'Введи название рациона.')
        changed = saved.rename(owner, key, title)
    else:
        with plans_lock:
            plan = plans.get((owner, request.plan_id))
        if not plan:
            raise HTTPException(404, 'Срок действия расчёта истёк. Рассчитай меню заново.')
        changed = saved.replace(owner, key, plan)
    if not changed:
        raise HTTPException(404, 'Рацион не найден.')
    return {'id': key}


@app.delete('/api/saved/{key}')
def delete_menu(key: str, owner: str = Depends(require_user)):
    if not saved.remove(owner, key):
        raise HTTPException(404, 'Рацион не найден.')
    return {'id': key}


# The production build and API share one origin for local/offline use.
DIST = ROOT / 'frontend' / 'dist'
if DIST.is_dir():
    @app.get('/account/')
    @app.get('/account')
    def account():
        return FileResponse(DIST / 'index.html')

    app.mount('/', StaticFiles(directory=DIST, html=True), name='web')
