BEGIN;
DROP VIEW recipe_nutrition;
-- Round nonnegative sums in integer units before converting to display values.
CREATE VIEW recipe_nutrition AS
SELECT i.recipe_id,
       (sum(i.quantity*p.kcal_x100*(100/p.basis))+50)/100/100.0 AS kcal,
       (sum(i.quantity*p.protein_x100*(100/p.basis))+50)/100/100.0 AS protein_g,
       (sum(i.quantity*p.fat_x100*(100/p.basis))+50)/100/100.0 AS fat_g,
       (sum(i.quantity*p.carbs_x100*(100/p.basis))+50)/100/100.0 AS carbs_g
FROM ingredients i JOIN products p ON p.id=i.product_id
GROUP BY i.recipe_id;
PRAGMA user_version=3;
COMMIT;
