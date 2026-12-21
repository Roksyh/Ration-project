"""Export real solver examples for the static GitHub Pages demonstration."""
from contextlib import closing
import json
from pathlib import Path

from .api import DATABASE, catalog, snapshot_date
from .catalog import connect
from .day import plan_day, plan_week
from .swap import propose_swap


def export_demo():
    with closing(connect(DATABASE)) as db:
        as_of = snapshot_date(db)
        day = plan_day(db, 150000, as_of=as_of)
        week = plan_week(db, 500000, as_of=as_of, max_repeat=3, variety=True)
        if 'basket' not in day or 'days' not in week:
            raise RuntimeError('Не удалось подготовить примеры меню для сайта')
        swaps = {}
        for number, daily in enumerate(week['days'], 1):
            for meal in daily['meals']:
                preview = propose_swap(db, week, number, meal['meal'])
                swaps[f"{number}-{meal['meal']}"] = dict(preview, plan_id='demo-replacement' if 'proposed' in preview else None)
    examples = {
        'catalog': catalog(),
        'plans': {'1': {'plan': day, 'plan_id': None}, '7': {'plan': week, 'plan_id': 'demo-week'}},
        'swaps': swaps,
    }
    path = Path(__file__).resolve().parents[1] / 'frontend' / 'public' / 'demo.json'
    path.write_text(json.dumps(examples, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')
    print(f'Примеры дня, недели и {len(swaps)} замен сохранены: {path}')


if __name__ == '__main__':
    export_demo()
