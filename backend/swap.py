"""Non-mutating preview of a replacement in an existing weekly plan."""
from datetime import date
from decimal import Decimal
from .day import MEALS, _plan


def propose_swap(db, plan, day, meal, *, seconds=10):
    if type(day) is not int or not 1 <= day <= 7 or meal not in MEALS:
        raise ValueError('Укажите день от 1 до 7 и breakfast, lunch или dinner')
    single = 'meals' in plan and 'inputs' in plan
    if single and day != 1:
        raise ValueError('В дневном рационе только один день')
    if not single and (len(plan.get('days', [])) != 7 or 'settings' not in plan):
        raise ValueError('Нужен рассчитанный недельный план с параметрами')
    original = []
    days = [plan] if single else plan['days']
    for entry in days:
        if [m['meal'] for m in entry['meals']] != list(MEALS):
            raise ValueError('Проверьте порядок приемов пищи')
        original.append([(m['recipe_id'],m['portions']*2) for m in entry['meals']])
    if single:
        inputs = plan['inputs']
        settings = dict(budget_kopecks=int(Decimal(inputs['budget']) * 100),
                        targets=list(map(Decimal, inputs['targets'])),
                        tolerance=list(map(Decimal, inputs['tolerance'])), excluded=inputs['excluded'])
    else:
        settings = plan['settings']
    new = _plan(db, **settings, as_of=date.fromisoformat(plan['as_of']),
                store=plan['store'], seconds=seconds, period=len(days), max_repeat=plan.get('max_repeat'),
                variety=plan.get('variety', False), swap=(original, day-1, MEALS.index(meal)))
    if single and 'meals' not in new:
        return dict(status='no_swap') if new['status'] != 'timeout' else new
    if not single and 'days' not in new:
        return new
    changes = []
    for i,(before,after) in enumerate(zip(days, [new] if single else new['days']),1):
        for a,b in zip(before['meals'],after['meals']):
            if (a['recipe_id'],a['portions']) != (b['recipe_id'],b['portions']):
                changes.append(dict(day=i, meal=a['meal'], before=a.copy(), after=b.copy()))
    def packages(p):
        return {(line['name'],line['unit'],pack['size']):pack['count']
                for line in p['basket'] for pack in line['packs']}
    old_packs,new_packs = packages(plan),packages(new)
    diff = []
    for key in sorted(old_packs.keys() | new_packs.keys()):
        delta = new_packs.get(key,0)-old_packs.get(key,0)
        if delta:
            diff.append(dict(name=key[0],unit=key[1],size=key[2],delta=delta))
    return dict(status=new['status'], proposed=new, changes=changes, package_changes=diff,
                old_kopecks=plan['total_kopecks'], new_kopecks=new['total_kopecks'],
                delta_kopecks=new['total_kopecks']-plan['total_kopecks'])
