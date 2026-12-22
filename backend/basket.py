"""Quantities use one integer unit per product. All prices are in kopecks."""
from collections import Counter
from dataclasses import dataclass, replace
from typing import Iterable, Mapping, Sequence


@dataclass(frozen=True)
class Pack:
    size: int
    price: int
    title: str | None = None
    url: str | None = None

    def __post_init__(self):
        if any(type(x) is not int or x <= 0 for x in (self.size, self.price)):
            raise ValueError("Размер упаковки и цена должны быть положительными целыми числами")


@dataclass(frozen=True)
class Purchase:
    product: str
    required: int
    packs: tuple[tuple[Pack, int], ...]

    @property
    def cost(self) -> int:
        return sum(p.price * n for p, n in self.packs)

    @property
    def leftover(self) -> int:
        return sum(p.size * n for p, n in self.packs) - self.required


def _choose(required: int, options: Sequence[Pack]) -> tuple[tuple[Pack, int], ...]:
    if len(options) == 1:
        pack = options[0]
        return ((pack, (required + pack.size - 1) // pack.size),)
    # For each demand minimize cost, purchased quantity and finally pack count.
    scores = [(0, 0, 0)]
    choices = []
    for demand in range(1, required + 1):
        candidates = []
        for index, pack in enumerate(options):
            cost, amount, count = scores[max(0, demand - pack.size)]
            candidates.append(((cost + pack.price, amount + pack.size, count + 1), index))
        score, index = min(candidates)
        scores.append(score)
        choices.append(index)
    counts = Counter()
    while required > 0:
        pack = options[choices[required - 1]]
        counts[pack] += 1
        required -= pack.size
    return tuple(counts.items())


def basket(ingredients: Iterable[tuple[str, int]],
           catalog: Mapping[str, Sequence[Pack]]) -> list[Purchase]:
    totals = Counter()
    for product, amount in ingredients:
        if type(amount) is not int or amount <= 0:
            raise ValueError(f"Недопустимое количество для продукта {product}")
        if not catalog.get(product):
            raise ValueError(f"Нет данных о фасовке и цене для продукта {product}")
        totals[product] += amount
    return [Purchase(key, qty, _choose(qty, catalog[key])) for key, qty in totals.items()]


def vary_purchases(purchases: list[Purchase], catalog: Mapping[str, Sequence[Pack]],
                   spare: int, corrected: set[str]) -> list[Purchase]:
    """Offer one affordable substitute per ingredient, keeping quantities unchanged."""
    candidates = []
    for line_index, line in enumerate(purchases):
        if line.product in corrected:
            continue
        replacements = []
        for pack_index, (pack, count) in enumerate(line.packs):
            for other in catalog[line.product]:
                if (other.size == pack.size and other.url and pack.url
                        and other.url != pack.url and other.title != pack.title
                        and other.price >= pack.price):
                    replacements.append(((other.price - pack.price) * count, pack_index, other))
        if replacements:
            extra, pack_index, alternative = min(replacements, key=lambda row: (row[0], row[1]))
            candidates.append((extra, line_index, pack_index, alternative))

    updated = list(purchases)
    for extra, line_index, pack_index, alternative in sorted(candidates, key=lambda row: row[0]):
        if extra > spare:
            break
        line = updated[line_index]
        packs = list(line.packs)
        packs[pack_index] = alternative, packs[pack_index][1]
        updated[line_index] = replace(line, packs=tuple(packs))
        spare -= extra
    return updated
