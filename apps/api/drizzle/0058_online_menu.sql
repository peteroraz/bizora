-- ADR-078 addendum: Bizora Online in the side menu.
-- Each business keeps the menu items it shows (Settings › Setup). Bizora Online was not in that list, so no business
-- showed it. Add it to every business; owners can still hide it. Only people with online.manage see it either way.
UPDATE businesses SET visible_modules = array_append(visible_modules, 'online')
  WHERE NOT ('online' = ANY (visible_modules));

ALTER TABLE businesses
  ALTER COLUMN visible_modules SET DEFAULT ARRAY['home','sales','stock','customers','debtors','money','staff','online','reports','settings'];
