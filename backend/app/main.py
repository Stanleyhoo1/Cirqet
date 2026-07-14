import logging
import os
from contextlib import asynccontextmanager

from dotenv import load_dotenv
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from starlette.middleware.sessions import SessionMiddleware

from app.config import FRONTEND_ORIGIN
from app.routes import (
    admin,
    admin_stats,
    auth,
    build,
    builds,
    chat,
    codes,
    contact,
    datasheets,
    schematic,
    search,
    vectors,
    waitlist,
)
from ingestion import db as ingestion_db

load_dotenv()

# Show INFO-level app logs (timing, OpenAI durations, build_kickoff stages).
# `force=True` because uvicorn configures the root logger first; without
# this the app's loggers stay at WARNING.
logging.basicConfig(
    level=os.getenv("LOG_LEVEL", "INFO").upper(),
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    force=True,
)


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.pool = await ingestion_db.get_pool()
    # Idempotent: every CREATE in schema.sql is `IF NOT EXISTS`, so this is
    # safe to run on every boot. Picks up new tables (e.g. builds_log) added
    # to the schema file without a separate migration step.
    try:
        await ingestion_db.apply_schema(app.state.pool)
    except Exception:  # noqa: BLE001
        logging.getLogger(__name__).exception("apply_schema at startup failed")
    yield
    await app.state.pool.close()


app = FastAPI(title="Cirqet API", version="0.1.0", lifespan=lifespan)


@app.get("/health", tags=["system"])
def health():
    return {"status": "ok"}


# Authlib stores OAuth state (nonce, code_verifier) in request.session,
# which is backed by SessionMiddleware. The secret signs that session cookie;
# a leaked / committed default would let any reader forge OAuth state, so
# require an explicit value in non-dev environments.
def _session_secret() -> str:
    secret = os.getenv("SESSION_SECRET", "").strip()
    if secret:
        return secret
    env = os.getenv("ENV", "development").lower()
    if env in ("production", "prod", "staging"):
        raise RuntimeError(
            "SESSION_SECRET environment variable is required in production. "
            "Generate one with `openssl rand -hex 32` and set it before starting the server."
        )
    return "dev-only-session-secret-do-not-deploy"


app.add_middleware(
    SessionMiddleware,
    secret_key=_session_secret(),
    same_site="lax",
    https_only=os.getenv("COOKIE_SECURE", "false").lower() == "true",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[FRONTEND_ORIGIN],
    allow_methods=["GET", "POST", "PATCH", "DELETE"],
    allow_headers=["Content-Type"],
    allow_credentials=True,
)

app.include_router(admin.router)
app.include_router(admin_stats.router)
app.include_router(auth.router)
app.include_router(build.router)
app.include_router(builds.router)
app.include_router(chat.router)
app.include_router(codes.router)
app.include_router(contact.router)
app.include_router(datasheets.router)
app.include_router(schematic.router)
app.include_router(search.router)
app.include_router(vectors.router)
app.include_router(waitlist.router)
