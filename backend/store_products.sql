BEGIN;
INSERT OR IGNORE INTO retailers VALUES
    ('chizhik','Чижик','chizhik.club'),
    ('perekrestok','Перекрёсток','perekrestok.ru');

CREATE TABLE IF NOT EXISTS store_products (
    package_id INTEGER NOT NULL,
    retailer TEXT NOT NULL,
    city TEXT NOT NULL,
    branch TEXT NOT NULL,
    checked_on TEXT NOT NULL,
    title TEXT NOT NULL CHECK(trim(title) <> ''),
    PRIMARY KEY (retailer, city, branch, package_id, checked_on),
    FOREIGN KEY (retailer, city, branch, package_id, checked_on)
        REFERENCES offers(retailer, city, branch, package_id, checked_on)
        ON DELETE CASCADE
) STRICT;
PRAGMA user_version=4;
COMMIT;
