# CLAUDE.md

Guidance for working in the **Cirqet** repository.

## What Cirqet is

Cirqet is an AI-powered electronics component sourcing platform. A user describes a
project in natural language; the system uses LLMs to generate a Bill of Materials (BOM)
and a circuit schematic/netlist, sources each part across 10+ distributor APIs, and lets
the user refine the selection through a chat assistant before adding parts to a cart and
checking out.

Core flow: **describe project → generate BOM + schematic → source parts from suppliers →
refine via chat → cart/checkout.**

## Tech stack

| Layer    | Technology |
|----------|------------|
| Frontend | React 18.3, TypeScript 5.4, Vite 5.2, React Router 6 |
| Backend  | Python 3.11+, FastAPI 0.111, Uvicorn (async) |
| Database | PostgreSQL 16 + pgvector, SQLAlchemy 2.0, Alembic migrations |
| LLMs     | Anthropic Claude (`claude-sonnet-4-6`) for domain reasoning; OpenAI (`gpt-5.4`) for interactive chat/tool-calling; OpenAI `text-embedding-3-small` for embeddings |
| Auth     | JWT (python-jose), Authlib OAuth (Google + GitHub), argon2/passlib |
| Other    | Playwright (browser automation for some supplier/datasheet flows) |

## Repository layout

```
backend/        FastAPI application
  app/
    main.py     Entry point: router registration, lifespan, CORS + session middleware
    config.py   Tunables (vector cache TTLs, similarity thresholds, etc.)
    models.py   SQLAlchemy ORM models
    database/   Engine, session, Base
    auth/       JWT, OAuth, rate limiting
    routes/     API endpoints (see below)
    services/   Business logic (LLMs, suppliers, embeddings, caching)
    schemas/    Pydantic request/response models (auth, chat, codes; PartOption in __init__)
    scripts/    Utility scripts (e.g. build_components_list.py)
    data/       Static/seed data
  alembic/      Database migrations (9 versions)
  tests/        pytest suite (schematic-focused)
frontend/       React + TypeScript SPA (Vite) — the active frontend
  src/
    pages/      Landing, Builder, Explore, Cart, Checkout, admin/*
    chat/       Chat UI with SSE streaming
    auth/       Auth context + OAuth flow
    cart/       Cart context
    explore/    Component search/filter UI
    components/ Reusable UI + parts display
    layouts/    AppLayout wrapper
    lib/        Frontend utilities
frontend_legacy/  Previous frontend, kept for reference — not the active app
ingestion/      Standalone component-catalog ingestion pipeline (run locally, not in Docker)
  sources/      Per-supplier catalog scrapers/clients (see below)
  jobs/         Ingestion jobs (e.g. bulk_ingest.py)
  embed.py      Batch embedding generation (200/batch, 35s batch sleep)
  normalize.py  dedupe.py  query_expand.py  search.py  config.py  db.py  schema.sql
docker-compose.yml
requirements.txt   Single shared Python deps file (backend + ingestion)
```

## Key backend services (`backend/app/services/`)

- **`claude.py`** — Anthropic Claude calls: schematic/netlist generation, BOM generation
  from project descriptions, supplier keyword extraction, build optimization (best part
  selection), part recommendation/ranking, and final-BOM compatibility checking
  (voltage/protocol/power mismatches). Uses `claude-sonnet-4-6`.
- **`llm.py`** — OpenAI chat engine. `StreamRunner` drives stateful chat turns with
  tool-calling. Tools: `search_components` (local DB), `build_bom`, `finalize_build`.
  Also auto-titles chat sessions. Model via `OPENAI_MODEL` (default `gpt-5.4`).
- **`bom_agent.py`** — Multi-stage agentic sourcing loop (plan → source → validate →
  resolve). Streams SSE progress events to the frontend. Gated behind
  `VITE_USE_BOM_AGENT_V2`.
- **`vectors.py`** — pgvector cosine-distance search over cached `part_embeddings` with
  TTL + similarity threshold, plus deterministic hash fallback and ILIKE keyword fallback.
- **`cache.py`, `chat_tools.py`, `datasheet.py`, `schematic_completions.py`** — caching
  layer, chat tool implementations, datasheet enrichment, and schematic netlist
  parsing/completion helpers.
- **`suppliers/`** — Live (request-time) distributor clients used for sourcing:
  **DigiKey, Mouser, Element14/Farnell, Adafruit, RS Components (via Nexar/Octopart
  GraphQL), LCSC, TME**. Each maps results into a unified `PartOption` schema
  (`backend/app/schemas/__init__.py`).

Note: Pololu, Seeed, and SparkFun are **not** live backend clients — they exist only as
catalog scrapers under `ingestion/sources/`. The full ingestion source set is: adafruit,
digikey, element14, lcsc, mouser, pololu, seeed, sparkfun, tme.

## API routes (`backend/app/routes/`)

- `auth.py` — OAuth/login (Google, GitHub)
- `build.py` — `/build-components`, `/find-parts`, `/find-parts-v2` (BOM gen + sourcing)
- `chat.py` — `/sessions`, `/messages` (persistent chat)
- `schematic.py` — `/schematic` (Claude-powered netlist generation)
- `search.py` — `/search/database`, `/search/suppliers`, product search
- `vectors.py` — vector cache management
- `datasheets.py` — datasheet enrichment + caching
- `admin.py`, `admin_stats.py` — admin dashboard + stats (promo codes, users)
- `codes.py` — promo code redemption
- `waitlist.py` — email waitlist

## Data model (`backend/app/models.py`)

`users`, `oauth_identities`, `chat_sessions` / `chat_messages`, `part_embeddings`
(1536-dim cached vectors), `promo_codes` / `code_redemptions`, `waitlist`.

## Build / run / dev

### Docker (recommended)
docker-compose reads three env files — copy all three before bringing it up:
```bash
cp .env.example .env                     # db (DB_USER/PASSWORD/NAME) + ANTHROPIC_API_KEY for interpolation
cp backend/.env.example backend/.env     # backend container (env_file: ./backend/.env)
cp frontend/.env.example frontend/.env   # frontend container (env_file: ./frontend/.env)
docker compose up --build
# Services: db -> localhost:5433, backend -> localhost:8001, frontend -> localhost:3001
```

### Local development
```bash
# Python (use the project venv — system python lacks deps)
./env/bin/python -m pip install -r requirements.txt

# Backend (port 8000)
cd backend && PYTHONPATH=..:. ../env/bin/python -m uvicorn app.main:app --reload

# Frontend (port 3000)
cd frontend && npm install && npm run dev

# Migrations
cd backend && alembic upgrade head

# Production frontend build
cd frontend && npm run build   # outputs to dist/
```

### Tests

Every layer has a suite. Backend + ingestion run under the backend venv
(`backend/.venv`); the frontend runs under Node via Vitest.

```bash
# Backend (pytest.ini sets pythonpath so app.* and ingestion.* both import)
cd backend && .venv/bin/python -m pytest
# Add real-DB integration tests (auth/codes/chat) — needs a disposable pgvector PG:
cd backend && RUN_DB_TESTS=1 DATABASE_URL=<disposable pgvector url> .venv/bin/python -m pytest

# Ingestion (env-stubbing conftest lets modules import without real creds)
cd ingestion && ../backend/.venv/bin/python -m pytest

# Frontend (Vitest + jsdom + Testing Library). Run inside the frontend
# container (node:20 — Node >=22 ships an experimental global localStorage
# that shadows jsdom's):
cd frontend && npm test        # in the compose frontend container, or:
docker run --rm -v "$PWD":/app -v cirqet_fe_test_nm:/app/node_modules \
  -w /app node:20-alpine sh -c "npm install && npx vitest run"

# End-to-end (Playwright, frontend/e2e/). Drives the real SPA in headless
# Chromium with every /api/** call mocked at the network layer — no backend,
# DB, or LLM/supplier keys needed. Config pins VITE_USE_BOM_AGENT_V2=true.
cd frontend && npx playwright install chromium   # one-time browser download
cd frontend && npm run test:e2e

# Lint + formatting (frontend only; both enforced in CI)
cd frontend && npm run lint          # ESLint — errors block CI, warnings don't
cd frontend && npm run format:check  # Prettier check (npm run format to fix)
```

Coverage by layer:
- **Backend** (`backend/tests/`): pure units for suppliers/PartOption mapping,
  datasheet parsing + SSRF guard, vectors, cache, auth (security/admin/ban/rate
  limit/oauth), schema validators, and the LLM/agent/chat-tool helpers; plus
  mocked-integration tests (Anthropic + OpenAI clients, supplier HTTP, DB pool
  all patched) for the claude service, search/build/datasheet/waitlist/vectors
  routes, the async llm/bom-agent seams, and the contact-form SMTP relay
  (client patched, no sockets). DB-backed auth/codes/admin/chat/builds tests —
  including opaque `public_id` ref resolution + ownership checks and
  `/codes/my-access` — are gated behind `RUN_DB_TESTS`. External LLM/HTTP/DB
  clients are always patched at the route/service import site — no test makes
  a real network call.
- **Ingestion** (`ingestion/tests/`): normalization, resistor-value query
  expansion, embedding-text assembly, db text-search helpers, every
  `sources/*.normalize`, and mocked-OpenAI embedding calls.
- **Frontend** (`frontend/src/**/*.test.ts[x]`): `safeUrl`, `titleForPath`,
  theme settings, the `SchematicSymbols` pure helpers + `computeLayout`
  invariants (driven by `scripts/*.json` fixtures), the per-user `CartContext`,
  and the `codes` fetch client.
- **E2E** (`frontend/e2e/*.spec.ts`): per-feature browser specs (landing, auth,
  explore search, builder v2 agent SSE, chat/my-projects SSE, cart, checkout
  exports, redeem, saved builds, contact) plus two multi-page user journeys.
  Fixtures + the `mockApi` route helper live in `frontend/e2e/support/mocks.ts`;
  spec-specific `page.route()` handlers registered after `mockApi` override its
  catch-all. Playwright specs live outside `src/` so Vitest never picks them up.

CI (`.github/workflows/ci.yml`) runs all of the above on every PR to `main` —
jobs: `backend` (with pgvector Postgres service, `RUN_DB_TESTS=1`),
`ingestion`, `frontend` (vitest + tsc/vite build), `lint` (ESLint + Prettier
check over `frontend/`; config in `frontend/eslint.config.js` +
`.prettierrc.json` — no semicolons, single quotes, 100-col), `e2e`
(Playwright), and an `all-checks` aggregate gate meant to be the required
branch-protection check.

## Environment variables

Names below reflect what the code actually reads / what the `.env.example` files define.

**Root** (`.env`, used by docker-compose): `DB_USER`, `DB_PASSWORD`, `DB_NAME`,
`ANTHROPIC_API_KEY`.

**Backend** (`backend/.env`):
- Core: `DATABASE_URL` (required), `FRONTEND_ORIGIN`, `ENV`
  (development/staging/production — gates secret enforcement; read in
  `app/main.py` and `app/auth/security.py`).
- LLM: `ANTHROPIC_API_KEY` (Claude — read directly in `services/claude.py`),
  `OPENAI_API_KEY`, `OPENAI_MODEL` (default `gpt-5.4`).
- Chat abuse guards (`services/llm.py`, `routes/chat.py`): `CHAT_TOPIC_GUARD`
  (default true — pre-flight topic classifier on chat messages),
  `CHAT_GUARD_MODEL` (defaults to `OPENAI_MODEL`), `CHAT_MAX_COMPLETION_TOKENS`
  (default 1500), `CHAT_DAILY_MESSAGE_LIMIT` (default 300 turns/account/day).
- Auth/admin: `JWT_SECRET`, `SESSION_SECRET`, `COOKIE_SECURE` (defaults true
  when `ENV=production`), `ADMIN_PASSWORD` (the only admin credential — gates
  the 2-hour admin cookie), `TRUST_PROXY` (honor `X-Forwarded-For` only when
  behind a trusted proxy; default false).
- OAuth: `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`,
  `GITHUB_CLIENT_ID`/`GITHUB_CLIENT_SECRET`, `OAUTH_CALLBACK_BASE`,
  `OAUTH_SUCCESS_REDIRECT`.
- Supplier creds (read at request time by the live clients): `DIGIKEY_*`
  (`CLIENT_ID`, `CLIENT_SECRET`, `TOKEN_URL`, `PRODUCT_SEARCH_URL`, `SITE`,
  `LANGUAGE`, `CURRENCY`), `ELEMENT14_API_KEY`/`ELEMENT14_STORE_ID`/`ELEMENT14_PRODUCTS_URL`,
  `MOUSER_SEARCH_API_KEY`, `NEXAR_*` (`CLIENT_ID`, `CLIENT_SECRET`, `TOKEN_URL`,
  `GRAPHQL_URL`, `SCOPE`) for RS Components, `TME_TOKEN`/`TME_APP_SECRET`,
  `ADAFRUIT_PRODUCTS_URL`.

**Frontend** (`frontend/.env`): `API_TARGET` (backend proxy target),
`VITE_ADMIN_PATH` (URL-obscurity slug for the admin panel — not a secret; real
admin auth is the backend `ADMIN_PASSWORD` login), `VITE_USE_BOM_AGENT_V2`
(enable agentic BOM v2, default false). Never put real secrets in `VITE_*`
vars — they are baked into the public JS bundle at build time.

**Ingestion** (`ingestion/.env`): `DATABASE_URL`, `OPENAI_API_KEY`,
`DIGIKEY_CLIENT_ID`/`DIGIKEY_CLIENT_SECRET`, `MOUSER_API_KEY`,
`ELEMENT14_API_KEY`/`ELEMENT14_STORE_ID`, `TME_TOKEN`/`TME_APP_SECRET`.

## Conventions & notes

- **Python venv:** use `./env/bin/python`; the system Python does not have the deps.
- **Two LLM providers, different jobs:** Claude handles domain reasoning (schematics,
  BOM, compatibility); OpenAI handles the interactive chat/tool-calling and embeddings.
  When changing Claude-related code, prefer the latest capable Claude model and verify
  model IDs rather than assuming.
- **Vector search** degrades gracefully: pgvector → deterministic hash → ILIKE keyword.
- **Supplier data quirks** exist (some suppliers lack real MPNs, inconsistent stock
  semantics, manufacturer-field junk) — normalize through the `PartOption` schema.
- **Admin panel** is reachable only via the secret `VITE_ADMIN_PATH` slug and is
  password-protected.
- Single shared `requirements.txt` covers both backend and ingestion.
