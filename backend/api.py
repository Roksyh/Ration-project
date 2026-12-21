"""Local web API for RationOpt's existing console optimizer."""
from collections import OrderedDict
from contextlib import closing
from datetime import date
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
from .day import plan_day, plan_week
from .swap import propose_swap
from . import saved

ROOT = Path(__file__).resolve().parents[1]
DATABASE = ROOT / 'catalog.sqlite3'
app = FastAPI(title='RationOpt')
app.include_router(router)
plans = OrderedDict()
plans_lock = Lock()


class PlanRequest(BaseModel, validate_default=True):
    period: Literal[1, 7] = 7
    budget: Decimal = Field(gt=0, le=100_000_000, decimal_places=2)
    targets: tuple[Decimal, Decimal, Decimal, Decimal] = (2200, 120, 80, 250)
    tolerance: tuple[Decimal, Decimal, Decimal, Decimal] = (5, 5, 5, 5)
    excluded: list[int] = Field(default_factory=list)
    max_repeat: int = Field(default=3, ge=1, le=7)
    variety: bool = True


class SwapRequest(BaseModel):
    plan_id: str
    day: int = Field(ge=1, le=7)
    meal: Literal['breakfast', 'lunch', 'dinner']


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
def catalog(owner: str = Depends(require_user)):
    with closing(connect(DATABASE)) as db:
        products = [dict(id=pid, name=name, unit=unit) for pid, name, unit in
                    db.execute('SELECT id,name,unit FROM products ORDER BY name')]
        recipes = [dict(id=rid, name=name, instructions=instructions) for rid, name, instructions in
                   db.execute('SELECT id,name,instructions FROM recipes ORDER BY id')]
        return dict(products=products, recipes=recipes, as_of=snapshot_date(db).isoformat())


@app.post('/api/plan')
def calculate(request: PlanRequest, owner: str = Depends(require_user)):
    with closing(connect(DATABASE)) as db:
        try:
            planner = plan_week if request.period == 7 else plan_day
            weekly = dict(max_repeat=request.max_repeat, variety=request.variety) if request.period == 7 else {}
            result = planner(db, int(request.budget * 100), request.targets, request.tolerance,
                             excluded=request.excluded, as_of=snapshot_date(db), **weekly)
        except (ValueError, ArithmeticError) as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
    result['inputs'] = request.model_dump(mode='json')
    return dict(plan=result, plan_id=remember(result, owner))


@app.post('/api/swap')
def change_meal(request: SwapRequest, owner: str = Depends(require_user)):
    with plans_lock:
        plan = plans.get((owner, request.plan_id))
        if plan is not None:
            plans.move_to_end((owner, request.plan_id))
    if plan is None:
        raise HTTPException(status_code=404, detail='Срок действия плана истёк. Рассчитайте меню заново.')
    with closing(connect(DATABASE)) as db:
        try:
            result = propose_swap(db, plan, request.day, request.meal)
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
    with plans_lock:
        plan = plans.get((owner, request.plan_id))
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
    @app.get('/account')
    def account():
        return FileResponse(DIST / 'index.html')

    app.mount('/', StaticFiles(directory=DIST, html=True), name='web')
