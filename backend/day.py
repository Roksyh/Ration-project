"""Day and week optimization. Quantities in the model are half-units."""
from collections import Counter, defaultdict
from itertools import product
from datetime import date
from dataclasses import replace
from decimal import Decimal
from math import isfinite
from random import Random
from time import monotonic

from ortools.sat.python import cp_model as cp

from .basket import basket, vary_purchases
from .catalog import load_packs
from .cook_times import COOK_MINUTES
from .shopping import Shopping

MEALS = ('breakfast', 'lunch', 'dinner')
SCALE = 20000


def _number(value, multiplier, limit):
    if type(value) not in (int, float, Decimal):
        raise ValueError('Ожидалось число')
    n = Decimal(str(value))
    if not n.is_finite() or not 0 <= n <= limit or n*multiplier != int(n*multiplier):
        raise ValueError(f'Некорректное значение: {value}')
    return int(n*multiplier)


def _variants(db, excluded, packs, stock, max_cook_minutes):
    foods = defaultdict(list)
    units = {}
    ids = set()
    for pid, name, unit in db.execute('SELECT id,name,unit FROM products'):
        ids.add(pid)
        units[name] = unit
    if any(type(x) is not int or x not in ids for x in excluded):
        raise ValueError('Неизвестный ID исключенного продукта')
    if stock.keys() - units.keys():
        raise ValueError('В запасах есть продукт, которого нет в каталоге.')
    for rid, pid, name, qty, basis, *values in db.execute("""
        SELECT recipe_id,product_id,name,quantity,basis,kcal_x100,protein_x100,fat_x100,carbs_x100
        FROM ingredients JOIN products ON product_id=id ORDER BY recipe_id,product_id
    """):
        foods[rid].append((pid,name,qty,basis,values))
    groups = {meal: [] for meal in MEALS}
    missing = set()
    for rid, title, meal in db.execute("""
        SELECT id,name,meal FROM recipes JOIN recipe_meals ON recipe_id=id ORDER BY id
    """):
        items = foods[rid]
        if (not items or any(p in excluded for p,*_ in items)
                or (max_cook_minutes is not None
                    and COOK_MINUTES.get(title, max_cook_minutes + 1) > max_cook_minutes)):
            continue
        absent = {n for _,n,*_ in items if not packs.get(n) and not stock.get(n)}
        if absent:
            missing.update(absent)
            continue
        for half in (1,2,3):
            amounts = {n:q*half for _,n,q,_,_ in items}
            if any(units[n]=='pc' and q%2 for n,q in amounts.items()):
                continue
            nutrients = tuple(sum(q*half*(100//basis)*v[i] for _,_,q,basis,v in items)
                              for i in range(4))
            groups[meal].append((rid,title,half,amounts,nutrients))
    return groups, units, sorted(missing)


def plan_day(db, budget_kopecks, targets=(2200,120,80,250), tolerance=(5,5,5,5),
             *, excluded=(), as_of=None, store=None, seconds=10,
             mode='fitness', max_cook_minutes=50, shopping=None, previous=None):
    """Targets are kcal, protein, fat, carbs. Tolerances are percentages."""
    return _plan(db,budget_kopecks,targets,tolerance,excluded,as_of,store,seconds,1,None,
                 mode=mode,max_cook_minutes=max_cook_minutes,shopping=shopping,previous=previous)


def plan_week(db, budget_kopecks, targets=(2200,120,80,250), tolerance=(5,5,5,5),
              *, excluded=(), as_of=None, store=None, seconds=10, max_repeat=None, variety=False,
              mode='fitness', max_cook_minutes=50, shopping=None, fixed=None, previous=None):
    """One budget for seven days. Optional cap applies per recipe across all portions."""
    if max_repeat is not None and (type(max_repeat) is not int or not 1<=max_repeat<=7):
        raise ValueError('Лимит повторов должен быть от 1 до 7')
    if type(variety) is not bool:
        raise ValueError('Параметр variety должен быть логическим')
    return _plan(db,budget_kopecks,targets,tolerance,excluded,as_of,store,seconds,7,max_repeat,variety,
                 mode=mode,max_cook_minutes=max_cook_minutes,shopping=shopping,fixed=fixed,previous=previous)


def _plan(db,budget_kopecks,targets,tolerance,excluded,as_of,store,seconds,period,max_repeat,
          variety=False,swap=None,*,mode='fitness',max_cook_minutes=50,shopping=None,fixed=None,previous=None):
    if type(budget_kopecks) is not int or not 0 < budget_kopecks <= 10**10:
        raise ValueError('Нужен положительный бюджет в копейках')
    if len(targets)!=4 or len(tolerance)!=4 or not isfinite(seconds) or seconds<=0:
        raise ValueError('Проверьте четыре цели, допуски и время поиска')
    goal = [_number(x,100,100000)*200 for x in targets]
    tol = [_number(x,100,100) for x in tolerance]
    if not goal[0]:
        raise ValueError('Калорийность должна быть положительной')
    bounds = [(g-g*t//10000,g+g*t//10000) for g,t in zip(goal,tol)]
    as_of = as_of or date.today()
    shopping = shopping or Shopping()
    packs = shopping.offers(load_packs(db, as_of, store), keep_alternatives=bool(store and mode == 'fitness'))
    stock = Counter(shopping.pantry) + shopping.bought
    excluded = set(excluded)
    groups, units, missing = _variants(db, excluded, packs, stock,
                                      max_cook_minutes if mode == 'quick' else None)
    if any(units.get(name) == 'pc' and amount % 2 for name, amount in shopping.pantry.items()):
        raise ValueError('Штучные продукты нужно указывать целыми числами.')
    info = dict(as_of=as_of.isoformat(), missing_prices=missing, store=store, mode=mode)
    empty = [m for m in groups if not groups[m]]
    if empty:
        return dict(info, status='missing_prices' if missing else 'no_recipes', meals_missing=empty)

    weights = {}
    if previous and mode == 'fitness':
        rng = Random()
        weights = {rid: rng.randint(1, 100) for rid in sorted({v[0] for group in groups.values() for v in group})}
    model = cp.CpModel()
    deadline = monotonic()+seconds
    if period == 7:
        info['settings'] = dict(budget_kopecks=budget_kopecks, targets=[g/SCALE for g in goal],
                                tolerance=[t/100 for t in tol], excluded=sorted(excluded))
        return _week(groups, goal, bounds, packs, units, info, budget_kopecks, deadline,
                     max_repeat,variety,swap,shopping,stock,fixed or {},previous,weights)
    if swap:
        original, _, slot = swap
        meal = MEALS[slot]
        groups[meal] = [v for v in groups[meal] if v[0] != original[0][slot][0]]
        if not groups[meal]:
            return dict(info, status='no_swap')
    choices = []
    for meal, variants in groups.items():
        flags = [model.new_bool_var(f'{meal}_{v[0]}_{v[2]}') for v in variants]
        model.add_exactly_one(flags)
        choices.extend(zip(flags,variants))
    penalties = []
    for i, (low,high) in enumerate(bounds):
        total = sum(flag*v[4][i] for flag,v in choices)
        model.add_linear_constraint(total,low,high)
        if goal[i]:
            # Minimize ceil(abs(total - goal) * 10000 / goal).
            penalty = model.new_int_var(0,tol[i],f'error_{i}')
            delta = (total-goal[i])*10000
            model.add(penalty*goal[i] >= delta)
            model.add(penalty*goal[i] >= -delta)
            penalties.append(penalty)

    costs = []
    used = sorted({n for _,v in choices for n in v[3]})
    for name in used:
        demand = sum(flag*v[3][name] for flag,v in choices if name in v[3])
        maximum = sum(max(v[3].get(name,0) for v in group) for group in groups.values())
        supply = []
        for index, pack in enumerate(packs.get(name, ())):
            size = 2*pack.size
            count = model.new_int_var(0,(maximum+size-1)//size,f'{name}_{size}_{index}')
            supply.append(size*count)
            costs.append(pack.price*count)
        model.add(sum(supply)+stock[name]>=demand)
    cost = sum(costs) + shopping.paid
    appearances = defaultdict(list)
    for flag, variant in choices:
        appearances[variant[0]].append(flag)
    overlap = _menu_overlap(model, appearances, previous, 1)
    penalty = sum(penalties)
    if weights:
        random_penalty = sum(flag * weights[v[0]] for flag, v in choices)
        penalty = overlap * (len(MEALS) * max(weights.values()) + 1) + random_penalty
    if mode == 'quick' and not swap:
        penalty = sum(flag*COOK_MINUTES[v[1]] for flag,v in choices)
    result = _solve(model,cost,penalty,budget_kopecks,deadline,info,
                    prefer_cost=mode == 'economy' and not swap, alternative=bool(previous))
    if isinstance(result,dict):
        return result
    solver,status = result
    selected = [v for flag,v in choices if solver.value(flag)]
    return _report([selected], packs, units, bounds, budget_kopecks, info, status, solver.value(cost), shopping, stock)


# Product names match estimates.csv. Ignore shared seasonings, oils and sauces.
MAIN_GROUPS = {
    'курица': {'Куриная грудка', 'Филе куриного бедра'},
    'индейка': {'Филе индейки'},
    'свинина': {'Свиная вырезка'},
    'говядина': {'Говяжий фарш'},
    'рыба': {'Филе минтая', 'Филе горбуши', 'Тунец в собственном соку без жидкости'},
    'бобовые': {'Чечевица красная сухая', 'Фасоль красная консервированная без жидкости'},
}


def _overlap(meals):
    lunch, dinner = meals[1][3], meals[2][3]
    return [key for key, names in MAIN_GROUPS.items()
            if names.intersection(lunch) and names.intersection(dinner)]


def _menu_overlap(model, appearances, previous, period):
    if not previous:
        return 0
    shared = []
    for rid, count in previous.items():
        terms = appearances.get(rid)
        if not terms:
            continue
        occurrences = model.new_int_var(0, period, f'recipe_count_{rid}')
        model.add(occurrences == sum(terms))
        reused = model.new_int_var(0, count, f'shared_recipe_{rid}')
        model.add_min_equality(reused, [occurrences, count])
        shared.append(reused)
    overlap = sum(shared)
    model.add(overlap < sum(previous.values()))
    return overlap


def _week(groups, goal, bounds, packs, units, info, budget, deadline, cap,variety,swap,shopping,stock,fixed,previous,weights):
    # Daily constraints are identical. Count occurrences of each valid triple
    # instead of searching permutations of the same seven days.
    model = cp.CpModel()
    options, counts, errors, conflicts = [], [], [], []
    demand = defaultdict(list)
    appearances = defaultdict(list)
    for i, meals in enumerate(product(*groups.values())):
        if i % 256 == 0 and monotonic() >= deadline:
            return dict(info,status='timeout')
        totals = tuple(map(sum,zip(*(v[4] for v in meals))))
        if any(not lo<=n<=hi for n,(lo,hi) in zip(totals,bounds)):
            continue
        score = sum((abs(n-g)*10000+g-1)//g for n,g in zip(totals,goal) if g)
        times = model.new_int_var(0,cap or 7,f'day_{i}')
        counts.append(times)
        options.append(meals)
        errors.append(score*times)
        if variety and _overlap(meals):
            conflicts.append(times)
        amounts = Counter()
        for rid,_,_,items,_ in meals:
            amounts.update(items)
            if cap or previous:
                appearances[rid].append(times)
        for name,qty in amounts.items():
            demand[name].append((qty,times))
    if not options:
        return dict(info,status='missing_prices' if info['missing_prices'] else 'nutrition_infeasible')
    model.add(sum(counts)==7)
    if cap:
        for occurrences in appearances.values():
            model.add(sum(occurrences)<=cap)
    overlap = _menu_overlap(model, appearances, previous, 7)
    costs = []
    for name,terms in demand.items():
        limit = 7*max(q for q,_ in terms)
        supply = []
        for index, p in enumerate(packs.get(name, ())):
            size = 2*p.size
            num = model.new_int_var(0,(limit+size-1)//size,f'{name}_{size}_{index}')
            supply.append(size*num)
            costs.append(p.price*num)
        model.add(sum(supply)+stock[name]>=sum(q*t for q,t in terms))
    cost = sum(costs) + shopping.paid
    # At most 10000 basis points per nutrient per day. One fewer conflict
    # outranks all possible nutrition differences inside the user's ranges.
    error = model.new_int_var(0,7*4*10000,'weekly_error')
    model.add(error==sum(errors))
    penalty = error
    if conflicts:
        repeated = model.new_int_var(0,7,'same_group_days')
        model.add(repeated==sum(conflicts))
        penalty = repeated*(7*4*10000+1)+error
    if weights:
        random_penalty = sum(count * sum(weights[v[0]] for v in meals) for count, meals in zip(counts, options))
        slots = 7 * len(MEALS)
        random_range = slots * max(weights.values()) + 1
        variety_range = random_range
        penalty = random_penalty
        if variety:
            used_recipes = []
            for rid, occurrences in appearances.items():
                used = model.new_bool_var(f'used_{rid}')
                model.add(sum(occurrences) >= used)
                used_recipes.append(used)
            penalty += (slots - sum(used_recipes)) * random_range
            variety_range *= slots + 1
        if conflicts:
            penalty += repeated * variety_range
        penalty += overlap * (8 * variety_range)
    if info['mode'] == 'quick' and not swap:
        penalty = sum(times*sum(COOK_MINUTES[meal[1]] for meal in meals)
                      for times,meals in zip(counts,options))
    assignments = None
    if swap or fixed:
        original,day,slot = swap if swap else (None,None,None)
        assignments,changes = [],[]
        for d in range(7):
            required = {pos: variant for (index,pos),variant in fixed.items() if index==d}
            row = []
            for i,meals in enumerate(options):
                if any((meals[pos][0],meals[pos][2])!=variant for pos,variant in required.items()):
                    row.append(0)
                    continue
                if swap and d==day and meals[slot][0]==original[d][slot][0]:
                    row.append(0)
                    continue
                flag = model.new_bool_var(f'pick_{d}_{i}')
                row.append(flag)
                if swap:
                    diff = sum((v[0],v[2])!=prev for v,prev in zip(meals,original[d]))
                    changes.append(diff*flag)
            model.add_exactly_one(row)
            assignments.append(row)
        for i,count in enumerate(counts):
            model.add(count==sum(row[i] for row in assignments))
        if swap:
            # A single changed slot dominates every possible weekly penalty.
            changed = model.new_int_var(1,21,'changed_slots')
            model.add(changed==sum(changes))
            penalty = changed*(8*280001)+penalty
    result = _solve(model,cost,penalty,budget,deadline,info,'no_swap' if swap else 'repeat_limit',
                    prefer_cost=info['mode'] == 'economy' and not swap, alternative=bool(previous))
    if isinstance(result,dict):
        return result
    solver,status = result
    if assignments is not None:
        days = [next(options[i] for i,x in enumerate(row) if solver.value(x))
                for row in assignments]
        if swap and days[day][slot][0]==original[day][slot][0]:
            raise RuntimeError('Рецепт не изменился')
        return _week_report(days,packs,units,bounds,budget,info,status,solver.value(cost),cap,variety,shopping,stock)
    # Arrange the chosen multiset to minimize adjacent recipe repetitions.
    remaining = {i:solver.value(x) for i,x in enumerate(counts) if solver.value(x)}
    recipes = {i:{m[0] for m in options[i]} for i in remaining}
    def order(previous, left):
        if not left:
            return 0, ()
        best = None
        for i,k in left.items():
            tail = left.copy()
            if k==1:
                del tail[i]
            else:
                tail[i] -= 1
            score,seq = order(recipes[i],tail)
            candidate = (score+len(previous & recipes[i]), (i,)+seq)
            if best is None or candidate<best:
                best = candidate
            if best[0]==0:
                break
        return best
    _, sequence = order(set(),remaining)
    days = [options[i] for i in sequence]
    return _week_report(days,packs,units,bounds,budget,info,status,solver.value(cost),cap,variety,shopping,stock)


def _week_report(days,packs,units,bounds,budget,info,status,bill,cap,variety,shopping,stock):
    actual = Counter(v[0] for day in days for v in day)
    if len(days)!=7 or (cap and max(actual.values())>cap):
        raise RuntimeError('Ошибка проверки недельного меню')
    overlaps = [{'day':i,'groups':_overlap(day)} for i,day in enumerate(days,1) if _overlap(day)]
    return _report(days,packs,units,bounds,budget,
                   dict(info,unique_recipes=len(actual),max_repeat=cap,variety=variety,
                        overlaps=overlaps),status,bill,shopping,stock)


def _solve(model,cost,penalty,budget_kopecks,deadline,info,impossible='nutrition_infeasible',*,prefer_cost=False,alternative=False):

    within_budget = model.new_bool_var('budget')
    model.add(cost<=budget_kopecks).only_enforce_if(within_budget)
    model.add_assumption(within_budget)
    # One point of nutritional error outweighs any difference in feasible costs.
    model.minimize(cost if prefer_cost else penalty*(budget_kopecks+1)+cost)
    solver = cp.CpSolver()
    solver.parameters.num_search_workers = 1


    def solve():
        remaining = deadline-monotonic()
        if remaining <= 0:
            return cp.UNKNOWN
        solver.parameters.max_time_in_seconds = remaining
        status = solver.solve(model)
        if status == cp.MODEL_INVALID:
            raise RuntimeError(model.validate())
        return status

    status = solve()
    if status == cp.INFEASIBLE:
        if alternative:
            return dict(info, status='no_alternative')
        model.clear_assumptions()
        model.add(within_budget==0)
        model.minimize(cost)
        diagnostic = solve()
        if diagnostic == cp.OPTIMAL:
            minimum = solver.value(cost)
            return dict(info,status='over_budget', minimum_kopecks=minimum,
                        shortage_kopecks=minimum-budget_kopecks)
        if diagnostic == cp.INFEASIBLE:
            return dict(info,status='missing_prices' if info['missing_prices'] else impossible)
        return dict(info,status='budget_diagnosis_timeout')
    if status == cp.UNKNOWN:
        return dict(info,status='timeout')

    return solver,status


def _describe(selected,bounds):
    totals = tuple(map(sum, zip(*(v[4] for v in selected))))
    if len(selected)!=3 or any(not lo<=x<=hi for x,(lo,hi) in zip(totals,bounds)):
        raise RuntimeError('Ошибка проверки дневных КБЖУ')
    return dict(
                nutrients=[x/SCALE for x in totals],
                meals=[dict(meal=m,recipe_id=rid,name=name,portions=h/2,cook_minutes=COOK_MINUTES.get(name),
                            nutrients=[x/SCALE for x in values],
                            ingredients={n:q/2 for n,q in amounts.items()})
                       for m,(rid,name,h,amounts,values) in zip(MEALS,selected)])


def _report(days,packs,units,bounds,budget_kopecks,info,status,model_bill,shopping,stock):
    demand = Counter()
    for day in days:
        for variant in day:
            demand.update(variant[3])
    needs = {name: qty-stock[name] for name,qty in demand.items() if qty>stock[name]}
    catalog = {name: [replace(p, size=p.size * 2) for p in packs[name]] for name in needs}
    lines = basket(needs.items(), catalog)
    bill = shopping.paid + sum(line.cost for line in lines)
    if bill>budget_kopecks or (status==cp.OPTIMAL and bill!=model_bill):
        raise RuntimeError('Ошибка проверки корзины')
    if info['store'] and info['mode'] == 'fitness':
        lines = vary_purchases(lines, catalog, budget_kopecks - bill, {edit['name'] for edit in shopping.edits})
        bill = shopping.paid + sum(line.cost for line in lines)
    purchases = {line.product: line for line in lines}
    details = [_describe(day,bounds) for day in days]
    info = dict(info, **(details[0] if len(days)==1 else {'days':details}))
    rows = []
    for name in dict.fromkeys([*demand, *stock]):
        qty = demand[name]
        line = purchases.get(name)
        home = min(qty, shopping.pantry.get(name, 0))
        rows.append(dict(name=name,unit=units[name],required=qty/2,from_home=home/2,
                         from_purchased=(min(qty,stock[name])-home)/2,
                         leftover=(max(0,stock[name]-qty)+(line.leftover if line else 0))/2,
                         cost_kopecks=line.cost if line else 0,
                         packs=[dict(size=p.size//2, count=k, price_kopecks=p.price,
                                     **({'title': p.title, 'url': p.url} if p.title else {}))
                                for p,k in (line.packs if line else ())]))
    return dict(info,status='optimal' if status==cp.OPTIMAL else 'feasible',
                total_kopecks=bill, remaining_kopecks=budget_kopecks-bill,
                shopping=dict(pantry=shopping.pantry,edits=shopping.edits,purchased=shopping.purchased),
                paid_kopecks=shopping.paid,basket=rows)
