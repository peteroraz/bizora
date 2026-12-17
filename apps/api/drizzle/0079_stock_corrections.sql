-- ADR-110: resetting a product's stock to start afresh, correcting the value of stock on hand, and stock that came in
-- with no cost no longer pulling the average cost down.

INSERT INTO permissions (id, code, description) VALUES
  ('11111111-1111-4111-8111-111111111157'::uuid, 'stock.correct', 'Reset a product''s stock and numbers, or correct the value of stock on hand')
ON CONFLICT DO NOTHING;
INSERT INTO role_permissions (role, permission_id)
SELECT grants.role, permissions.id FROM (VALUES
  ('OWNER', 'stock.correct'),
  ('ADMINISTRATOR', 'stock.correct'),
  ('MANAGER', 'stock.correct')
) AS grants (role, code) JOIN permissions ON permissions.code = grants.code
WHERE NOT EXISTS (SELECT 1 FROM role_permissions existing WHERE existing.role = grants.role AND existing.permission_id = permissions.id);

-- Two new kinds of movement. A reset takes a shop's stock of one product to nothing; a revaluation changes only its value.
ALTER TABLE stock_movements DROP CONSTRAINT IF EXISTS stock_movements_type_ck;
ALTER TABLE stock_movements ADD CONSTRAINT stock_movements_type_ck
  CHECK (movement_type IN ('opening', 'received', 'sold', 'returned', 'adjusted', 'counted', 'transfer_out', 'transfer_in', 'supplier_return', 'job_use', 'job_return', 'reset', 'revalued'));
ALTER TABLE stock_movements DROP CONSTRAINT IF EXISTS stock_movements_quantity_ck;
ALTER TABLE stock_movements ADD CONSTRAINT stock_movements_quantity_ck CHECK (quantity <> 0 OR movement_type IN ('reset', 'revalued'));
ALTER TABLE stock_movements DROP CONSTRAINT IF EXISTS stock_movements_direction_ck;
ALTER TABLE stock_movements ADD CONSTRAINT stock_movements_direction_ck CHECK (
  (movement_type IN ('opening', 'received', 'returned', 'transfer_in', 'job_return') AND quantity > 0)
  OR (movement_type IN ('sold', 'transfer_out', 'supplier_return', 'job_use') AND quantity < 0)
  OR movement_type IN ('adjusted', 'counted', 'reset')
  OR (movement_type = 'revalued' AND quantity = 0)
);

-- How much of a shop's stock came in with no cost. It counts at nothing until a real cost arrives, then takes that cost.
ALTER TABLE stock_balances ADD COLUMN uncosted_quantity bigint NOT NULL DEFAULT 0;
ALTER TABLE stock_balances ADD CONSTRAINT stock_balances_uncosted_ck CHECK (uncosted_quantity >= 0);
-- Stock already on hand with no value at all came in with no cost.
UPDATE stock_balances SET uncosted_quantity = quantity WHERE quantity > 0 AND value_minor <= 0;

-- A serial number cleared by a reset is no longer in stock, and stays on record.
ALTER TABLE serial_numbers DROP CONSTRAINT IF EXISTS serial_numbers_status_ck;
ALTER TABLE serial_numbers ADD CONSTRAINT serial_numbers_status_ck CHECK (status IN ('in_stock', 'sold', 'returned', 'damaged', 'transferred', 'reserved', 'cleared'));
