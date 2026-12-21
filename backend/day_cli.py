"""Console demonstration for the daily and weekly planners."""
import argparse
from contextlib import closing
from datetime import date
from decimal import Decimal
import json
from pathlib import Path

from .catalog import connect
from .day import plan_day, plan_week
from .swap import propose_swap


def main():
    parser = argparse.ArgumentParser(description='RationOpt | Подбор меню')
    parser.add_argument('--week', action='store_true', help='Расчет на семь дней')
    parser.add_argument('--variety', action=argparse.BooleanOptionalAction, default=False,
                        help='Предпочитать разные группы продуктов на обед и ужин')
    parser.add_argument('--max-repeat', type=int, choices=range(1,8), help='Максимум появлений блюда за неделю')
    parser.add_argument('--budget', help='Бюджет на покупку упаковок, руб.')
    parser.add_argument('--targets', nargs=4, type=Decimal, default=(2200,120,80,250))
    parser.add_argument('--tolerance', nargs=4, type=Decimal, default=(5,5,5,5))
    parser.add_argument('--exclude', nargs='+', type=int, default=[])
    parser.add_argument('--date', type=date.fromisoformat, default=date.today())
    parser.add_argument('--json', action='store_true')
    parser.add_argument('--swap', nargs=2, metavar=('DAY','MEAL'), help='День 1–7 и breakfast, lunch или dinner')
    parser.add_argument('--accept', action='store_true', help='Вывести предложенный план вместо предпросмотра')
    parser.add_argument('--interactive', action='store_true', help='Запрашивать подтверждение замены')
    args = parser.parse_args()
    if (args.swap and not args.week) or ((args.accept or args.interactive) and not args.swap):
        parser.error('Для замены используйте --week --swap DAY MEAL')
    if args.interactive and (args.json or args.accept):
        parser.error('Интерактивный режим несовместим с --json и --accept')
    if not args.week and (args.max_repeat is not None or args.variety):
        parser.error('Для лимита повторов укажите --week')
    path = Path(__file__).resolve().parents[1] / 'catalog.sqlite3'
    with closing(connect(path)) as db:
        try:
            budget = args.budget or ('5000' if args.week else '1500')
            money = Decimal(budget.replace(',', '.')) * 100
            if not money.is_finite() or money != int(money):
                parser.error('Укажите бюджет с точностью до копейки')
            planner = plan_week if args.week else plan_day
            params = dict(max_repeat=args.max_repeat,variety=args.variety) if args.week else {}
            r = planner(db,int(money),args.targets,args.tolerance,
                        excluded=args.exclude,as_of=args.date,**params)
            preview = None
            if args.swap and 'days' in r:
                preview = propose_swap(db,r,int(args.swap[0]),args.swap[1])
        except (ValueError, ArithmeticError) as exc:
            parser.error(str(exc))
    if args.json:
        output = r if preview is None else preview
        if args.accept and preview and 'proposed' in preview:
            output = preview['proposed']
        print(json.dumps(output,ensure_ascii=False,indent=2))
        return
    labels = dict(breakfast='Завтрак', lunch='Обед', dinner='Ужин')
    units = dict(g='г', ml='мл', pc='шт.')
    if preview and 'proposed' in preview:
        print('Предложение замены. Дополнительных изменений:',len(preview['changes'])-1)
        if preview['status']=='feasible':
            print('Поиск ограничен по времени. Минимум изменений не доказан.')
        for change in preview['changes']:
            old,new = change['before'],change['after']
            print(f"День {change['day']}, {labels[change['meal']]}: "
                  f"{old['name']} × {old['portions']:g} -> {new['name']} × {new['portions']:g}")
        print(f"Чек за неделю: {preview['old_kopecks']/100:.2f} -> {preview['new_kopecks']/100:.2f} руб. "
              f"Разница {preview['delta_kopecks']/100:+.2f} руб.")
        if not preview['package_changes']:
            print('Состав покупки не изменился.')
        for item in preview['package_changes']:
            print(f"{item['delta']:+d} уп. {item['name']} по {item['size']} {units[item['unit']]}")
        accept = args.accept
        if args.interactive:
            accept = input('Принять замену? 1 = да, Enter = оставить исходное меню: ').strip()=='1'
        if accept:
            r = preview['proposed']
            print('Меню после замены')
        elif args.interactive:
            print('Замена отменена. Исходное меню')
        else:
            print('Замена не применена. Для подтверждения повторите команду с --accept.')
            return
    elif preview:
        print('Замена не применена. Исходный план сохранен.')
        r = preview
    print('RationOpt | Оценочные цены на',r['as_of'])
    if args.week:
        print('7 дней | Бюджет',budget,'руб. | Максимум появлений каждого блюда:',args.max_repeat or 7)
    if r['missing_prices']:
        print('Исключены блюда без цен на продукты:', ', '.join(r['missing_prices']))
    status = r['status']
    if status == 'over_budget':
        print(f"Минимальный чек среди доступных блюд {r['minimum_kopecks']/100:.2f} руб. "
              f"Не хватает {r['shortage_kopecks']/100:.2f} руб.")
        return
    print(dict(optimal='Найден оптимальный вариант', feasible='Найден допустимый вариант',
               timeout='Поиск не завершен', budget_diagnosis_timeout='Нет плана в бюджете. Поиск причины не завершен.',
               no_recipes='Нет подходящих рецептов', missing_prices='Недостаточно данных о ценах',
               repeat_limit='Не удается собрать неделю с заданным лимитом повторов',
               no_swap='Подходящей замены при заданных ограничениях нет',
               nutrition_infeasible='Нет сочетания блюд в заданных диапазонах КБЖУ')[status])
    for key in r.get('meals_missing',[]):
        print(labels[key])
    if 'basket' not in r:
        return
    if args.week:
        print('Разных блюд:',r['unique_recipes'])
        print('Дней с общей группой продуктов на обед и ужин:',len(r['overlaps']))
        for overlap in r['overlaps']:
            print(f"День {overlap['day']}: {', '.join(overlap['groups'])}")
    for i,day in enumerate(r.get('days',[r]),1):
        if args.week:
            print(f'\nДень {i}')
        for m in day['meals']:
            print(f"{labels[m['meal']]}: {m['name']} × {m['portions']:g}")
        print('КБЖУ: {:.1f} ккал, {:.1f} г, {:.1f} г, {:.1f} г'.format(*day['nutrients']))
    print('Покупки с нуля')
    for item in r['basket']:
        unit = units[item['unit']]
        packs = ' + '.join(f"{p['count']} × {p['size']} {unit}" for p in item['packs'])
        print(f"{item['name']}: {packs}, {item['cost_kopecks']/100:.2f} руб. "
              f"(останется {item['leftover']:g} {unit})")
    print(f"Итого {r['total_kopecks']/100:.2f} руб. Остаток бюджета {r['remaining_kopecks']/100:.2f} руб.")


if __name__ == '__main__':
    main()
