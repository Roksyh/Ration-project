BEGIN;
CREATE TABLE IF NOT EXISTS sku_offers (
    retailer TEXT NOT NULL,
    city TEXT NOT NULL,
    branch TEXT NOT NULL,
    package_id INTEGER NOT NULL,
    checked_on TEXT NOT NULL,
    url TEXT NOT NULL CHECK(url LIKE 'https://%'),
    title TEXT NOT NULL CHECK(trim(title) <> ''),
    price_kopecks INTEGER NOT NULL CHECK(price_kopecks > 0),
    PRIMARY KEY (retailer, city, branch, package_id, checked_on, url),
    FOREIGN KEY (retailer, city, branch, package_id, checked_on)
        REFERENCES offers(retailer, city, branch, package_id, checked_on) ON DELETE CASCADE
) STRICT;

INSERT OR IGNORE INTO sku_offers
SELECT retailer, city, branch, package_id, checked_on, o.url, s.title, o.price_kopecks
FROM offers o JOIN store_products s USING (retailer, city, branch, package_id, checked_on)
WHERE o.status IN ('regular','promo');

PRAGMA user_version=5;
COMMIT;
