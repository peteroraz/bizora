-- Bizora Online, release 1 (ADR-078): a business's public storefront at its link name.
-- One settings row per business, and one listing per item shown. Listings point at the product or remembered item;
-- nothing is copied, and nothing here holds a cost, a stock count, a supplier or a customer.
CREATE TABLE IF NOT EXISTS online_settings (
  tenant_id uuid NOT NULL,
  business_id uuid NOT NULL,
  published boolean NOT NULL DEFAULT false,
  headline varchar(160),
  whatsapp_e164 varchar(20),
  hours_text varchar(280),
  show_phone boolean NOT NULL DEFAULT true,
  show_on_google boolean NOT NULL DEFAULT false,
  published_at timestamptz,
  taken_down_at timestamptz,
  taken_down_reason varchar(500),
  taken_down_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  PRIMARY KEY (tenant_id, business_id),
  CONSTRAINT online_settings_business_fk FOREIGN KEY (tenant_id, business_id) REFERENCES businesses (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS online_listings (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  business_id uuid NOT NULL,
  product_id uuid,
  saved_item_id uuid,
  slug varchar(80) NOT NULL,
  category varchar(60),
  description varchar(1000),
  price_mode varchar(8) NOT NULL DEFAULT 'price',
  availability_mode varchar(8) NOT NULL DEFAULT 'stock',
  featured boolean NOT NULL DEFAULT false,
  new_until date,
  promo_text varchar(80),
  promo_from date,
  promo_to date,
  position integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  CONSTRAINT online_listings_one_item_ck CHECK ((product_id IS NULL) <> (saved_item_id IS NULL)),
  CONSTRAINT online_listings_price_mode_ck CHECK (price_mode IN ('price', 'request', 'hidden')),
  CONSTRAINT online_listings_availability_mode_ck CHECK (availability_mode IN ('stock', 'contact')),
  CONSTRAINT online_listings_slug_ck CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  CONSTRAINT online_listings_promo_ck CHECK (promo_from IS NULL OR promo_to IS NULL OR promo_from <= promo_to),
  CONSTRAINT online_listings_business_fk FOREIGN KEY (tenant_id, business_id) REFERENCES businesses (tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS online_listings_slug_uq ON online_listings (tenant_id, business_id, slug);
CREATE UNIQUE INDEX IF NOT EXISTS online_listings_product_uq ON online_listings (tenant_id, product_id) WHERE product_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS online_listings_saved_item_uq ON online_listings (tenant_id, saved_item_id) WHERE saved_item_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS online_listings_business_idx ON online_listings (tenant_id, business_id, position);

-- Turning the storefront on and choosing what shows: owners and administrators.
INSERT INTO permissions (id, code, description) VALUES
  ('11111111-1111-4111-8111-111111111156'::uuid, 'online.manage', 'Turn the Bizora Online storefront on or off and choose what it shows')
ON CONFLICT DO NOTHING;
INSERT INTO role_permissions (role, permission_id)
SELECT grants.role, permissions.id FROM (VALUES
  ('OWNER', 'online.manage'),
  ('ADMINISTRATOR', 'online.manage')
) AS grants (role, code) JOIN permissions ON permissions.code = grants.code
WHERE NOT EXISTS (SELECT 1 FROM role_permissions existing WHERE existing.role = grants.role AND existing.permission_id = permissions.id);
