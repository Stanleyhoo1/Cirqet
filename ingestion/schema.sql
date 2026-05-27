CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE IF NOT EXISTS components (
    id                 UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    mpn                TEXT NOT NULL,
    manufacturer       TEXT NOT NULL,
    mpn_norm           TEXT,
    manufacturer_norm  TEXT,
    description        TEXT,
    category           TEXT,
    datasheet_url      TEXT,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    embedding          VECTOR(1536),
    UNIQUE (mpn, manufacturer)
);

ALTER TABLE components ADD COLUMN IF NOT EXISTS mpn_norm TEXT;
ALTER TABLE components ADD COLUMN IF NOT EXISTS manufacturer_norm TEXT;
CREATE INDEX IF NOT EXISTS components_norm_idx ON components (mpn_norm, manufacturer_norm);

CREATE INDEX IF NOT EXISTS components_mpn_trgm_idx
    ON components USING gin (mpn gin_trgm_ops);
CREATE INDEX IF NOT EXISTS components_description_trgm_idx
    ON components USING gin (description gin_trgm_ops);

CREATE TABLE IF NOT EXISTS supplier_listings (
    id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    component_id     UUID NOT NULL REFERENCES components(id) ON DELETE CASCADE,
    supplier         TEXT NOT NULL,
    supplier_pn      TEXT NOT NULL,
    unit_price       NUMERIC,
    stock_qty        INTEGER,
    lead_time_days   INTEGER,
    min_order_qty    INTEGER,
    image_url        TEXT,
    product_url      TEXT,
    last_synced_at   TIMESTAMPTZ,
    UNIQUE (supplier, supplier_pn)
);

ALTER TABLE supplier_listings ADD COLUMN IF NOT EXISTS image_url TEXT;
ALTER TABLE supplier_listings ADD COLUMN IF NOT EXISTS product_url TEXT;

CREATE TABLE IF NOT EXISTS component_specs (
    component_id     UUID NOT NULL REFERENCES components(id) ON DELETE CASCADE,
    key              TEXT NOT NULL,
    value            TEXT NOT NULL,
    unit             TEXT,
    PRIMARY KEY (component_id, key)
);

CREATE TABLE IF NOT EXISTS builds_log (
    id                 UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    build_id           UUID NOT NULL,
    event_type         TEXT NOT NULL,
    component_role     TEXT,
    decision           JSONB,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS builds_log_build_id_idx ON builds_log (build_id);
CREATE INDEX IF NOT EXISTS builds_log_created_at_idx ON builds_log (created_at DESC);
