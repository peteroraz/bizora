-- ADR-092: orders from Bizora Online storefronts, sent on WhatsApp and saved with a number, then made into sales.

CREATE TABLE IF NOT EXISTS online_orders (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  business_id uuid NOT NULL,
  -- Shown as W-1001: counted per business, so the customer and the staff can name the order on WhatsApp.
  number integer NOT NULL,
  name varchar(120) NOT NULL,
  phone_e164 varchar(20) NOT NULL,
  -- The items as the customer chose them: listing, product or saved item, name, unit, quantity, the price shown.
  lines jsonb NOT NULL,
  -- The total shown to the customer; empty when some items had no price shown.
  total_minor bigint,
  currency char(3) NOT NULL,
  via varchar(16),
  status varchar(16) NOT NULL DEFAULT 'open',
  sale_id uuid,
  handled_by uuid,
  handled_at timestamptz,
  consented_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT online_orders_business_fk FOREIGN KEY (tenant_id, business_id) REFERENCES businesses (tenant_id, id),
  CONSTRAINT online_orders_status_ck CHECK (status IN ('open', 'sold', 'closed')),
  CONSTRAINT online_orders_sold_ck CHECK (status <> 'sold' OR sale_id IS NOT NULL),
  CONSTRAINT online_orders_total_ck CHECK (total_minor IS NULL OR total_minor >= 0),
  CONSTRAINT online_orders_number_uq UNIQUE (tenant_id, business_id, number)
);
CREATE INDEX IF NOT EXISTS online_orders_list_idx ON online_orders (tenant_id, business_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS online_orders_phone_idx ON online_orders (tenant_id, business_id, phone_e164, created_at DESC);

-- A sale made from an online order, for the order's page and the sales report (Bizora Online).
ALTER TABLE sales ADD COLUMN IF NOT EXISTS online_order_id uuid;
CREATE INDEX IF NOT EXISTS sales_online_order_idx ON sales (tenant_id, business_id, online_order_id) WHERE online_order_id IS NOT NULL;
