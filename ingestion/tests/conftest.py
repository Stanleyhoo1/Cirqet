"""Shared test setup for the ingestion suite.

`ingestion/config.py` reads a batch of credentials from `os.environ` at import
time and raises KeyError if any are missing. Several modules under test
(`embed`, `db`, and the `sources/*` that import config) transitively import it,
so we must populate placeholder env vars *before* those modules are imported —
i.e. at conftest module-import time, which runs before test collection. These
are inert placeholders; no test makes a real network / DB call."""
import os

_PLACEHOLDER_ENV = {
    "DATABASE_URL": "postgresql://test:test@localhost:5432/test",
    "DIGIKEY_CLIENT_ID": "test-id",
    "DIGIKEY_CLIENT_SECRET": "test-secret",
    "MOUSER_API_KEY": "test-mouser",
    "MOUSER_SEARCH_API_KEY": "test-mouser",
    "ELEMENT14_API_KEY": "test-e14",
    "ELEMENT14_STORE_ID": "uk.farnell.com",
    "POLOLU_API_KEY": "test-pololu",
    "OPENAI_API_KEY": "test-openai",
    "TME_TOKEN": "test-tme",
    "TME_APP_SECRET": "test-tme-secret",
}

for _key, _val in _PLACEHOLDER_ENV.items():
    os.environ.setdefault(_key, _val)
