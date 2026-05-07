# Cirqet

AI-powered electronics component sourcing. Describe your project — get a ready-to-order parts list.

> **Heads up — best viewed on a laptop or desktop.** The UI (Builder, Explore, admin panel) is laid out for wider screens; mobile layouts are still rough. Phone access works in a pinch but expect cramped tables and tight spacing.

## Stack

| Layer | Tech |
|-------|------|
| Frontend | Node.js + TypeScript (Vite) |
| Backend | Python + FastAPI |
| Database | PostgreSQL |

## Project Structure

```
Cirqet/
├── frontend/          # Vite + TypeScript landing page
│   ├── src/
│   │   ├── main.ts    # Form logic & API calls
│   │   └── style.css  # All styles
│   ├── index.html     # Single-page landing
│   ├── vite.config.ts
│   ├── Dockerfile
│   └── .env.example
├── backend/           # FastAPI app
│   ├── app/
│   │   ├── main.py    # Routes & CORS
│   │   ├── models.py  # SQLAlchemy ORM models
│   │   ├── schemas.py # Pydantic request/response schemas
│   │   └── database.py
│   ├── alembic/       # DB migrations
│   │   └── versions/
│   │       └── 0001_create_waitlist.py
│   ├── alembic.ini
│   ├── Dockerfile
│   └── .env.example
├── ingestion/        # Component ingestion pipeline (shared with backend)
├── requirements.txt  # Single source of Python deps
├── docker-compose.yml
└── .gitignore
```

---

## Quick Start — Docker Compose (recommended)

The fastest way to run everything. Requires [Docker Desktop](https://www.docker.com/products/docker-desktop/).

**1. Copy the env files**

```bash
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
```

**2. Edit `backend/.env`** — set the database connection to match the Compose config:

```env
DATABASE_URL=postgresql://stanleyhoo1:your_password@db:5432/cirqet
FRONTEND_ORIGIN=http://localhost:3000
DIGIKEY_CLIENT_ID=your_client_id
DIGIKEY_CLIENT_SECRET=your_client_secret
DIGIKEY_TOKEN_URL=https://api.digikey.com/v1/oauth2/token
DIGIKEY_PRODUCT_SEARCH_URL=https://api.digikey.com/products/v4/search/keyword
DIGIKEY_SITE=US
DIGIKEY_LANGUAGE=en
DIGIKEY_CURRENCY=USD
```

> Note: the hostname is `db` (the Compose service name), not `localhost`.

**3. Start all services**

```bash
docker compose up --build
```

This starts Postgres, runs Alembic migrations, then starts the backend and frontend.

| Service | URL |
|---------|-----|
| Landing page | http://localhost:3000 |
| API | http://localhost:8000 |
| API docs (Swagger) | http://localhost:8000/docs |

**To stop:**
```bash
docker compose down
```

**To wipe the database volume and start fresh:**
```bash
docker compose down -v
```

---

## Quick Start — Local (no Docker)

### Prerequisites

- Node.js 20+
- Python 3.11+
- PostgreSQL 14+ running locally

### 1. Configure environment

```bash
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
```

Edit `backend/.env`:
```env
DATABASE_URL=postgresql://<user>:<password>@localhost:5432/cirqet
FRONTEND_ORIGIN=http://localhost:3000
DIGIKEY_CLIENT_ID=your_client_id
DIGIKEY_CLIENT_SECRET=your_client_secret
DIGIKEY_TOKEN_URL=https://api.digikey.com/v1/oauth2/token
DIGIKEY_PRODUCT_SEARCH_URL=https://api.digikey.com/products/v4/search/keyword
DIGIKEY_SITE=US
DIGIKEY_LANGUAGE=en
DIGIKEY_CURRENCY=USD
```

`frontend/.env` can stay as-is for local dev (it defaults to `http://localhost:8000`).

### 2. Create the database

First open psql:
```
sudo -u postgres psql
```

Then in psql enter these commands if you haven't set up a user: 
```sql
CREATE ROLE USERNAME WITH LOGIN PASSWORD 'yourpassword';
ALTER ROLE USERNAME CREATEDB;
```

Then run this to create the database:
```sql
CREATE DATABASE cirqet OWNER USERNAME;
```

### 3. Set up and run the backend

```bash
# From the project root — create and activate a virtual environment
python -m venv .venv
source .venv/bin/activate       # Windows: .venv\Scripts\activate

# Install dependencies (single requirements.txt at the project root)
pip install -r requirements.txt

# Run database migrations
cd backend
alembic upgrade head

# Start the API server (with hot reload).
# PYTHONPATH includes the project root so the `ingestion` package is importable.
PYTHONPATH=..:. uvicorn app.main:app --reload
```

Backend available at `http://localhost:8000`  
Swagger UI at `http://localhost:8000/docs`

### 4. Run the frontend

In a separate terminal:

```bash
cd frontend
npm install
npm run dev
```

Frontend available at `http://localhost:3000`

---

## Production environment

In production the backend refuses to start unless `JWT_SECRET` and `SESSION_SECRET` are set, and the admin panel won't accept any login until `ADMIN_PASSWORD` is set. There are four `.env` files in play.

### Generate the secrets

```bash
openssl rand -hex 32   # → JWT_SECRET
openssl rand -hex 32   # → SESSION_SECRET
openssl rand -hex 16   # → ADMIN_PASSWORD       (32-char hex; what you type to sign in)
openssl rand -hex 16   # → VITE_ADMIN_PATH      (URL slug for the admin panel)
openssl rand -hex 24   # → DB_PASSWORD
```

Use a different value for each — never reuse one secret across multiple variables.

### `.env` (project root, used by `docker-compose`)

```bash
DB_USER=cirqet
DB_PASSWORD=<openssl rand -hex 24>
DB_NAME=cirqet
```

### `backend/.env`

```bash
# ---- Database ----
DATABASE_URL=postgresql://cirqet:<DB_PASSWORD>@db:5432/cirqet

# ---- Environment flag (drives the JWT/SESSION require-or-die check) ----
ENV=production

# ---- Auth secrets (REQUIRED in prod; server refuses to boot without them) ----
JWT_SECRET=<openssl rand -hex 32>
SESSION_SECRET=<openssl rand -hex 32>
ADMIN_PASSWORD=<openssl rand -hex 16>

# ---- Cookies / CORS ----
COOKIE_SECURE=true
FRONTEND_ORIGIN=https://cirqetai.com

# ---- LLM providers ----
OPENAI_API_KEY=sk-...
ANTHROPIC_API_KEY=sk-ant-...
# OPENAI_MODEL=gpt-5.4                   # optional override

# ---- Supplier APIs ----
DIGIKEY_CLIENT_ID=...
DIGIKEY_CLIENT_SECRET=...
ELEMENT14_API_KEY=...
# ELEMENT14_STORE_ID=uk.farnell.com      # optional override
MOUSER_SEARCH_API_KEY=...                # or set MOUSER_API_KEY
POLOLU_API_KEY=...
# TME_TOKEN=...                          # optional, only if using TME
# TME_APP_SECRET=...
# NEXAR_CLIENT_ID=...                    # optional, only if using Nexar
# NEXAR_CLIENT_SECRET=...

# ---- OAuth providers (register only what you actually use) ----
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
GITHUB_CLIENT_ID=...
GITHUB_CLIENT_SECRET=...
OAUTH_CALLBACK_BASE=https://cirqetai.com/api/auth/oauth
OAUTH_SUCCESS_REDIRECT=https://cirqetai.com/app/explore

# ---- Logging ----
# LOG_LEVEL=INFO                         # optional
```

### `frontend/.env`

`VITE_*` values are baked into the JS bundle at build time, so set this **before** `npm run build`.

```bash
# Long random URL slug for the admin panel. Anyone hitting any other path
# gets the regular app. Real security comes from ADMIN_PASSWORD — the slug
# just keeps the panel out of casual recon.
VITE_ADMIN_PATH=<openssl rand -hex 16>
```

### `ingestion/.env` (local-only, not deployed)

The ingestion package runs as a separate batch job, not part of the prod web stack. Keep a local file when you're running ingestion by hand:

```bash
DATABASE_URL=postgresql://cirqet:<password>@localhost:5433/cirqet

# Supplier creds — ingestion is what actually pulls catalog data
DIGIKEY_CLIENT_ID=...
DIGIKEY_CLIENT_SECRET=...
ELEMENT14_API_KEY=...
MOUSER_SEARCH_API_KEY=...
POLOLU_API_KEY=...
# TME_TOKEN=...
# TME_APP_SECRET=...

OPENAI_API_KEY=sk-...                    # for embedding generation
```

### Admin panel sign-in

After deploy, visit `https://cirqetai.com/<VITE_ADMIN_PATH>`. You'll see a password form; enter the value of `ADMIN_PASSWORD`. The session is a 2-hour httpOnly cookie (`cirqet_admin`); the **Sign out** button in the sidebar footer clears it immediately. Login is rate-limited to 5 attempts per IP per 5 minutes.

### Dead variables (delete if you still have them)

These no longer do anything — safe to remove from any old `.env`:

- `ADMIN_API_KEY`
- `ADMIN_DASHBOARD_TOKEN`
- `ADMIN_SECRET_KEY`
- `VITE_ADMIN_SECRET_KEY`

---

## API Reference

### `GET /health`
Health check.

**Response:**
```json
{ "status": "ok" }
```

### `POST /waitlist`
Add an email to the waitlist.

**Request body:**
```json
{ "email": "user@example.com" }
```

**Responses:**

| Status | Meaning |
|--------|---------|
| `201` | Email added successfully |
| `409` | Email already on waitlist |
| `422` | Invalid email format |

### `POST /search/products`
Search DigiKey products by keyword.

**Request body:**
```json
{
  "keywords": "buck converter",
  "limit": 10
}
```

**Response body:**
```json
{
  "count": 2,
  "results": [
    {
      "manufacturer_part_number": "LM2596S-5.0/NOPB",
      "digikey_part_number": "LM2596S-5.0/NOPB-ND",
      "description": "SIMPLE SWITCHER Buck Regulator",
      "unit_price": 2.34,
      "in_stock_quantity": 1200,
      "product_url": "https://www.digikey.com/en/products/detail/..."
    }
  ]
}
```

**Responses:**

| Status | Meaning |
|--------|---------|
| `200` | Search completed (may contain zero results) |
| `422` | Invalid request (`keywords` too short or `limit` out of range) |
| `502` | DigiKey auth/search upstream error |

---

## Development Notes

- The Vite dev server proxies `/api/*` to `http://localhost:8000` (see `vite.config.ts`)
- Emails are normalised to lowercase before storing
- Product search uses server-to-server DigiKey API credentials from `backend/.env`
- Alembic migrations live in `backend/alembic/versions/`
- To generate a new migration after changing models:
  ```bash
  alembic revision --autogenerate -m "describe change"
  ```
- `.env` files are git-ignored — never commit secrets
