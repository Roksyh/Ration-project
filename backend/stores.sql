BEGIN;
CREATE TABLE retailers (
    code TEXT PRIMARY KEY,
    title TEXT NOT NULL UNIQUE,
    domain TEXT NOT NULL UNIQUE
) STRICT;
INSERT INTO retailers VALUES
    ('spar','SPAR','myspar.ru'),
    ('5ka','Пятерочка','5ka.ru'),
    ('magnit','Магнит','magnit.ru');

CREATE TABLE offers (
    package_id INTEGER NOT NULL REFERENCES packages(id),
    retailer TEXT NOT NULL REFERENCES retailers(code),
    city TEXT NOT NULL CHECK(trim(city) <> ''),
    branch TEXT NOT NULL CHECK(trim(branch) <> ''),
    checked_on TEXT NOT NULL CHECK(date(checked_on,'+0 days') IS checked_on
                                  AND length(checked_on)=10),
    url TEXT NOT NULL CHECK(url LIKE 'https://%'),
    price_kopecks INTEGER CHECK(price_kopecks > 0),
    status TEXT NOT NULL CHECK(status IN ('regular','promo','card','unavailable','unverified')),
    CHECK((status='unavailable' AND price_kopecks IS NULL)
          OR status='unverified' OR (status!='unavailable' AND price_kopecks IS NOT NULL)),
    PRIMARY KEY (retailer, city, branch, package_id, checked_on)
) STRICT;
PRAGMA user_version=2;
COMMIT;
