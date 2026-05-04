CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

CREATE TABLE IF NOT EXISTS components (
    id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    mpn              TEXT NOT NULL,
    manufacturer     TEXT NOT NULL,
    description      TEXT,
    category         TEXT,
    datasheet_url    TEXT,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    embedding        VECTOR(1536),
    UNIQUE (mpn, manufacturer)
);

CREATE TABLE IF NOT EXISTS supplier_listings (
    id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    component_id     UUID NOT NULL REFERENCES components(id) ON DELETE CASCADE,
    supplier         TEXT NOT NULL,
    supplier_pn      TEXT NOT NULL,
    unit_price       NUMERIC,
    stock_qty        INTEGER,
    lead_time_days   INTEGER,
    min_order_qty    INTEGER,
    last_synced_at   TIMESTAMPTZ,
    UNIQUE (supplier, supplier_pn)
);

CREATE TABLE IF NOT EXISTS component_specs (
    component_id     UUID NOT NULL REFERENCES components(id) ON DELETE CASCADE,
    key              TEXT NOT NULL,
    value            TEXT NOT NULL,
    unit             TEXT,
    PRIMARY KEY (component_id, key)
);
