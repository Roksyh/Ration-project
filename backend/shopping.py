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
        if set(checked) - lines.keys():
            raise ValueError('В списке уже нет одной из отмеченных покупок.')
        edits = {(e['name'], e['size']): e for e in self.edits}
        for change in corrections:
            name, size = change['name'], change['size']
            if name in checked or not any(p['size'] == size for p in lines.get(name, {}).get('packs', [])):
                raise ValueError('Можно изменить только товар из списка предстоящих покупок.')
            edits[name, size] = change
        paid = [*self.purchased, *(lines[name] for name in dict.fromkeys(checked))]
        return Shopping(self.pantry, list(edits.values()), paid)
