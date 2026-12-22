"""Groceries already on hand and corrections to one catalog snapshot."""
from collections import Counter
from dataclasses import dataclass, field, replace


def _pack_key(name, pack):
    return name, pack['size'], pack.get('url')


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

    def offers(self, catalog, *, keep_alternatives=False):
        edits = {_pack_key(e['name'], e): e['price_kopecks'] for e in self.edits}
        offers = {}
        for name, packs in catalog.items():
            available = []
            for pack in packs:
                price = edits.get((name, pack.size, pack.url), edits.get((name, pack.size, None), pack.price))
                if price is not None:
                    available.append(replace(pack, price=price))
            if keep_alternatives:
                offers[name] = available
            else:
                cheapest_by_size = {}
                for pack in sorted(available, key=lambda pack: pack.price):
                    cheapest_by_size.setdefault(pack.size, pack)
                offers[name] = list(cheapest_by_size.values())
        return offers

    def revise(self, basket, checked, corrections):
        lines = {item['name']: item for item in basket if item['packs']}
        checked = dict.fromkeys(checked)
        if checked.keys() - lines.keys():
            raise ValueError('В списке уже нет одной из отмеченных покупок.')
        edits = {_pack_key(e['name'], e): e for e in self.edits}
        prices = {}
        for change in corrections:
            name, size, url = _pack_key(change['name'], change)
            if not any(p['size'] == size and (url is None or p.get('url') == url)
                       for p in lines.get(name, {}).get('packs', [])):
                raise ValueError('Можно изменить только товар из текущего списка покупок.')
            price = change['price_kopecks']
            if name in checked and price is None:
                raise ValueError('Отметьте товар как некупленный, если его нет в магазине.')
            prices[name, size, url] = price
            edits[name, size, url] = {k: v for k, v in change.items() if k != 'url' or v is not None}
        paid = list(self.purchased)
        for name in checked:
            item = lines[name]
            packs = [dict(pack, price_kopecks=prices.get(_pack_key(name, pack),
                          prices.get((name, pack['size'], None), pack['price_kopecks'])))
                     for pack in item['packs']]
            cost = sum(pack['price_kopecks'] * pack['count'] for pack in packs)
            paid.append(dict(item, packs=packs, cost_kopecks=cost))
        return Shopping(self.pantry, list(edits.values()), paid)
