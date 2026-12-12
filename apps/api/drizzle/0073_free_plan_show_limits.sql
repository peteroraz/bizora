-- ADR-103: on the Free plan, 2 photos a product, 2 photos on the online welcome page, and 5 items on the online page
-- at a time. Nothing is deleted: photos and items over these stay saved, only the first ones show, and they all show
-- again on a paid plan. Paid plans keep the most there is (5 photos a product, 6 welcome photos, no item limit).
--
-- ADR-100 fix: the owner chose Free to have the profit and loss report only, and the other reports to be paid. The
-- reports check the plan feature advanced_reports, which the Free plan still had switched on. Switch it off.
UPDATE plans
SET limits = jsonb_set(
      limits || '{"max_photos_per_product": 2, "max_home_photos": 2, "max_online_items": 5}'::jsonb,
      '{features,advanced_reports}', 'false'::jsonb, true
    ),
    updated_at = now()
WHERE code = 'free';
