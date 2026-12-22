"""Groceries already on hand and corrections to one catalog snapshot."""
from collections import Counter
from dataclasses import dataclass, field

from .basket import Pack


@dataclass
class Shopping:
    pantry: dict[str, int] = field(default_factory=dict)  # half-units
    edits: list[dict] = field(default_factory=list)
    purchased: list[dict] = field(default_factory=list)

    @classmethod
    def from_plan(cls, plan):
        data = plan.get('shopping', {})
        return cls(data.get('pantry', {}), data.get('edits', []), data.get('purchased', []))

    @property
    def bought(self):
        amounts = Counter()
        for item in self.purchased:
            amounts[item['name']] += 2 * sum(pack['size'] * pack['count'] for pack in item['packs'])
        return amounts

    @property
    def paid(self):
        return sum(item['cost_kopecks'] for item in self.purchased)

    def offers(self, catalog):
        edits = {(e['name'], e['size']): e['price_kopecks'] for e in self.edits}
        return {
            name: [Pack(pack.size, price) for pack in packs
                   if (price := edits.get((name, pack.size), pack.price)) is not None]
            for name, packs in catalog.items()
        }

    def revise(self, basket, checked, corrections):
        lines = {item['name']: item for item in basket if item['packs']}
        checked = dict.fromkeys(checked)
        if checked.keys() - lines.keys():
            raise ValueError('В списке уже нет одной из отмеченных покупок.')
        edits = {(e['name'], e['size']): e for e in self.edits}
        prices = {}
        for change in corrections:
            name, size = change['name'], change['size']
            if not any(p['size'] == size for p in lines.get(name, {}).get('packs', [])):
                raise ValueError('Можно изменить только товар из текущего списка покупок.')
            price = change['price_kopecks']
            if name in checked and price is None:
                raise ValueError('Отметьте товар как некупленный, если его нет в магазине.')
            prices[name, size] = price
            edits[name, size] = change
        paid = list(self.purchased)
        for name in checked:
            item = lines[name]
            packs = [dict(pack, price_kopecks=prices.get((name, pack['size']), pack['price_kopecks']))
                     for pack in item['packs']]
            cost = sum(pack['price_kopecks'] * pack['count'] for pack in packs)
            paid.append(dict(item, packs=packs, cost_kopecks=cost))
        return Shopping(self.pantry, list(edits.values()), paid)
