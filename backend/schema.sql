PRAGMA foreign_keys = ON;
BEGIN;

CREATE TABLE products (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE CHECK(length(trim(name)) > 0),
    unit TEXT NOT NULL CHECK(unit IN ('g','ml','pc')),
    basis INTEGER GENERATED ALWAYS AS (CASE WHEN unit='pc' THEN 1 ELSE 100 END) STORED,
    kcal_x100 INTEGER NOT NULL CHECK(kcal_x100 >= 0),
    protein_x100 INTEGER NOT NULL CHECK(protein_x100 >= 0),
    fat_x100 INTEGER NOT NULL CHECK(fat_x100 >= 0),
    carbs_x100 INTEGER NOT NULL CHECK(carbs_x100 >= 0),
    nutrition_source TEXT NOT NULL CHECK(length(trim(nutrition_source)) > 0)
) STRICT;

CREATE TABLE packages (
    id INTEGER PRIMARY KEY,
    product_id INTEGER NOT NULL REFERENCES products(id),
    size INTEGER NOT NULL CHECK(size > 0),
    UNIQUE(product_id, size)
) STRICT;

CREATE TABLE prices (
    package_id INTEGER NOT NULL REFERENCES packages(id),
    observed_on TEXT NOT NULL CHECK(date(observed_on,'+0 days') IS observed_on
                                   AND length(observed_on)=10),
    price_kopecks INTEGER NOT NULL CHECK(price_kopecks > 0),
    source TEXT NOT NULL CHECK(length(trim(source)) > 0),
    PRIMARY KEY(package_id, observed_on)
) STRICT;

CREATE TABLE recipes (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE CHECK(length(trim(name)) > 0),
    instructions TEXT NOT NULL CHECK(length(trim(instructions)) > 0)
) STRICT;

CREATE TABLE recipe_meals (
    recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
    meal TEXT NOT NULL CHECK(meal IN ('breakfast','lunch','dinner')),
    PRIMARY KEY(recipe_id, meal)
) STRICT;

CREATE TABLE ingredients (
    recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
    product_id INTEGER NOT NULL REFERENCES products(id),
    quantity INTEGER NOT NULL CHECK(quantity > 0),
    PRIMARY KEY(recipe_id, product_id)
) STRICT;
CREATE INDEX ingredient_lookup ON ingredients(product_id);

-- Quantity per standard portion. Round only after summing all ingredients.
CREATE VIEW recipe_nutrition AS
SELECT i.recipe_id,
       round(sum(i.quantity*p.kcal_x100*(100/p.basis))/10000.0,2) AS kcal,
       round(sum(i.quantity*p.protein_x100*(100/p.basis))/10000.0,2) AS protein_g,
       round(sum(i.quantity*p.fat_x100*(100/p.basis))/10000.0,2) AS fat_g,
       round(sum(i.quantity*p.carbs_x100*(100/p.basis))/10000.0,2) AS carbs_g
FROM ingredients i JOIN products p ON p.id=i.product_id
GROUP BY i.recipe_id;

CREATE VIEW incomplete_recipes AS
SELECT id, name FROM recipes r
WHERE NOT EXISTS (SELECT 1 FROM ingredients WHERE recipe_id=r.id)
   OR NOT EXISTS (SELECT 1 FROM recipe_meals WHERE recipe_id=r.id);

PRAGMA user_version=1;
COMMIT;
