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
    chat,
    datasheets,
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
    yield
    await app.state.pool.close()


app = FastAPI(title="Cirqet API", version="0.1.0", lifespan=lifespan)


@app.get("/health", tags=["system"])
def health():
    return {"status": "ok"}


# Authlib stores OAuth state (nonce, code_verifier) in request.session,
# which is backed by SessionMiddleware.
app.add_middleware(
    SessionMiddleware,
    secret_key=os.getenv("SESSION_SECRET", "dev-only-session-secret-change-me"),
    same_site="lax",
    https_only=os.getenv("COOKIE_SECURE", "false").lower() == "true",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[FRONTEND_ORIGIN],
    allow_methods=["GET", "POST", "DELETE"],
    allow_headers=["Content-Type"],
    allow_credentials=True,
)

app.include_router(admin.router)
app.include_router(admin_stats.router)
app.include_router(auth.router)
app.include_router(build.router)
app.include_router(chat.router)
app.include_router(datasheets.router)
app.include_router(search.router)
app.include_router(vectors.router)
app.include_router(waitlist.router)
