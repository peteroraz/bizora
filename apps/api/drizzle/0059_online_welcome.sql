-- ADR-079: Bizora Online welcome page, prices switch.

-- Owners choose whether prices show at all; items keep their own choice for when they do.
ALTER TABLE online_settings ADD COLUMN IF NOT EXISTS show_prices boolean NOT NULL DEFAULT true;

-- Up to 6 photos for the storefront's welcome page, in the order the owner chose. Kept in the database like product
-- photos (ADR-078); resized for phones by the web server's image optimiser.
CREATE TABLE IF NOT EXISTS online_home_photos (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  business_id uuid NOT NULL,
  position smallint NOT NULL,
  content_type varchar(20) NOT NULL,
  data bytea NOT NULL,
  byte_size integer NOT NULL,
  width integer NOT NULL,
  height integer NOT NULL,
  sha256 char(64) NOT NULL,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT online_home_photos_business_fk FOREIGN KEY (tenant_id, business_id) REFERENCES businesses (tenant_id, id),
  CONSTRAINT online_home_photos_type_ck CHECK (content_type IN ('image/jpeg', 'image/png')),
  CONSTRAINT online_home_photos_position_ck CHECK (position BETWEEN 0 AND 5)
);
CREATE INDEX IF NOT EXISTS online_home_photos_business_idx ON online_home_photos (tenant_id, business_id, position);
