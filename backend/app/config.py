import os

from dotenv import load_dotenv

load_dotenv()

FRONTEND_ORIGIN = os.getenv("FRONTEND_ORIGIN", "http://localhost:3000")
ADMIN_API_KEY = os.getenv("ADMIN_API_KEY", "")
ADMIN_DASHBOARD_TOKEN = os.getenv(
    "ADMIN_DASHBOARD_TOKEN",
    "REMOVED",
)

# Vector DB cache tuning (Python-configurable).
# Edit these values directly to tune cache behavior without .env changes.
VECTOR_CACHE_DEFAULT_TTL_SECONDS: int = 60 * 60 * 24  # 24 hours
# Cosine distance threshold; lower is stricter.
# Hash-based embeddings produce high distances even for related parts because
# they only overlap on exact token hashes.  0.85 allows partial-token matches
# (e.g. "ATmega328P DIP-28" vs "ATmega328P-PU DIP-28 microcontroller") to hit.
VECTOR_CACHE_DEFAULT_SIMILARITY_THRESHOLD: float = 0.85

# Route-specific overrides (start with defaults, tune independently if needed).
VECTOR_CACHE_SEARCH_ALL_TTL_SECONDS: int = VECTOR_CACHE_DEFAULT_TTL_SECONDS
VECTOR_CACHE_SEARCH_ALL_SIMILARITY_THRESHOLD: float = VECTOR_CACHE_DEFAULT_SIMILARITY_THRESHOLD
VECTOR_CACHE_FIND_PARTS_TTL_SECONDS: int = VECTOR_CACHE_DEFAULT_TTL_SECONDS
VECTOR_CACHE_FIND_PARTS_SIMILARITY_THRESHOLD: float = VECTOR_CACHE_DEFAULT_SIMILARITY_THRESHOLD

# Backward-compatible aliases used by shared service defaults.
VECTOR_CACHE_TTL_SECONDS = VECTOR_CACHE_DEFAULT_TTL_SECONDS
VECTOR_CACHE_SIMILARITY_THRESHOLD = VECTOR_CACHE_DEFAULT_SIMILARITY_THRESHOLD

# Legacy alias kept so the in-memory datasheet cache import doesn't break
SEARCH_CACHE_TTL_SECONDS = VECTOR_CACHE_TTL_SECONDS
DATASHEET_CACHE_TTL_SECONDS = 60 * 60 * 24

DB_VIEWER_PAGE_SIZE = 50
SUPPLIER_SEARCH_MAX_WORKERS = 4
DATASHEET_ENRICH_MAX_WORKERS = 4
DATASHEET_ENRICH_MAX_ITEMS = 8
DATASHEET_HTTP_TIMEOUT_SECONDS = 8
