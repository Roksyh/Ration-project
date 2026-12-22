"""Read public structured offers from a catalog configured for a store location."""
import json
import subprocess
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal, InvalidOperation
from datetime import date
from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit

from .retail import import_offers

DOMAINS = {'5ka': '5ka.ru', 'magnit': 'magnit.ru', 'chizhik': 'chizhik.club', 'perekrestok': 'perekrestok.ru'}


def official_url(url, retailer):
    info = urlsplit(url)
    host = info.hostname or ''
    domain = DOMAINS[retailer]
    return info.scheme == 'https' and (host == domain or host.endswith('.' + domain))


class JsonLd(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=False)
        self.parts = None
        self.documents = []
        self.nuxt = []
        self.script = None

    def handle_starttag(self, tag, attrs):
        attributes = dict(attrs)
        if tag == 'script' and (attributes.get('type') == 'application/ld+json' or attributes.get('id') == '__NUXT_DATA__'):
            self.script = attributes.get('id')
            self.parts = []

    def handle_data(self, data):
        if self.parts is not None:
            self.parts.append(data)

    def handle_endtag(self, tag):
        if tag == 'script' and self.parts is not None:
            try:
                data = json.loads(''.join(self.parts))
                if self.script == '__NUXT_DATA__':
                    self.nuxt = data if isinstance(data, list) else []
                else:
                    self.documents.append(data)
            except json.JSONDecodeError:
                pass
            self.parts = None


def offers(node, product=None):
    if isinstance(node, list):
        for entry in node:
            yield from offers(entry, product)
    if isinstance(node, dict):
        kinds = node.get('@type', [])
        if 'Offer' in ([kinds] if isinstance(kinds, str) else kinds):
            yield node, product or {}
        if 'Product' in ([kinds] if isinstance(kinds, str) else kinds):
            product = node
        for key in ('@graph', 'itemListElement', 'item', 'offers'):
            if key in node:
                yield from offers(node[key], product)


def extract(store, page_url, html, mappings, checked_on):
    """Use explicit SKU-to-ingredient mappings. A similar name can be a different food."""
    parser = JsonLd()
    parser.feed(html)
    by_url = {mapping['url']: mapping for mapping in mappings}
    # Magnit's weight offers show a price for the displayed order quantity.
    # Ignore them if the quantity for that SKU changed since it was matched.
    def dereference(value):
        return parser.nuxt[value] if type(value) is int and 0 <= value < len(parser.nuxt) else None

    units = {}
    for value in parser.nuxt:
        if isinstance(value, dict) and {'link', 'unit', 'price'} <= value.keys():
            link = dereference(value['link'])
            if isinstance(link, str):
                units[urljoin(page_url, link)] = dereference(value['unit']), dereference(value['price'])
    for offer, product in offers(parser.documents):
        url = urljoin(page_url, offer.get('url') or product.get('url') or '')
        mapping = by_url.get(url)
        title = offer.get('name') or product.get('name')
        if (not mapping or not title or offer.get('price') is None or offer.get('priceCurrency') != 'RUB'
                or str(offer.get('availability', '')).rstrip('/').rsplit('/', 1)[-1] != 'InStock'
                or offer.get('validForMemberTier')
                or (mapping.get('title') and title != mapping['title'])
                or ('unit' in mapping and units.get(url) != (mapping['unit'], str(offer['price'])))):
            continue
        yield dict(store, checked_on=checked_on, ingredient=mapping['ingredient'], size=mapping['size'],
                   title=title, url=url, price_rub=str(offer['price']))


def read_page(page, store, day):
    url = page['url']
    if not official_url(url, store['retailer']):
        raise ValueError('Укажите HTTPS-страницу официального сайта выбранной сети.')
    command = ['curl', '--fail', '--silent', '--show-error', '--location', '--max-redirs', '3',
               '--proto', '=https', '--proto-redir', '=https', '--compressed', '--max-time', '8',
               '--max-filesize', '4000000', '--write-out', '\n%{url_effective}', url]
    response = subprocess.run(command, capture_output=True)
    if response.returncode in (5, 6, 7, 18, 28, 52, 55, 56, 92):
        response = subprocess.run(command, capture_output=True)
    if response.returncode:
        raise ValueError(f'Каталог не ответил: {url}')
    html, resolved = response.stdout.rsplit(b'\n', 1)
    resolved = resolved.decode('utf-8')
    if not official_url(resolved, store['retailer']):
        raise ValueError('Каталог перенаправил запрос за пределы сайта сети.')
    return list(extract(store, resolved, html.decode('utf-8'), page['products'], day))


def refresh(db, feed):
    """Read a coherent set of public catalog pages before replacing today's prices."""
    store = {key: feed[key] for key in ('retailer', 'city', 'branch')}
    day = date.today().isoformat()
    rows = {}
    with ThreadPoolExecutor(max_workers=4) as pool:
        catalogs = list(pool.map(lambda page: read_page(page, store, day), feed['pages']))
        if store['retailer'] == 'magnit':
            seen = {row['url'] for catalog in catalogs for row in catalog}
            page_urls = {page['url'] for page in feed['pages']}
            # A fixed-size SKU may move to another page of the catalog.
            missing = {item['url']: item for page in feed['pages'] for item in page['products']
                       if item['url'] not in seen and item['url'] not in page_urls and 'unit' not in item}
            product_pages = [pool.submit(read_page, {'url': url, 'products': [item]}, store, day)
                             for url, item in missing.items()]
            for page in product_pages:
                try:
                    catalogs.append(page.result())
                except (OSError, ValueError):
                    continue
    for catalog in catalogs:
        for row in catalog:
            if not official_url(row['url'], store['retailer']):
                continue
            try:
                price = Decimal(row['price_rub'])
                if not price.is_finite() or price <= 0 or price * 100 != (price * 100).to_integral_value():
                    continue
            except InvalidOperation:
                continue
            key = row['ingredient'], row['size'], row['url']
            if key not in rows or price < Decimal(rows[key]['price_rub']):
                rows[key] = row
    if not rows:
        raise ValueError('Каталог не вернул доступных товаров с проверяемой ценой.')
    with db:
        db.execute('DELETE FROM offers WHERE retailer=? AND city=? AND branch=? AND checked_on=?',
                   (*store.values(), day))
        return import_offers(db, rows.values())
