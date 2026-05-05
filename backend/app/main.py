import logging
from contextlib import asynccontextmanager

from dotenv import load_dotenv
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import FRONTEND_ORIGIN
from app.routes import admin, build, datasheets, search, vectors, waitlist
from ingestion import db as ingestion_db

load_dotenv()


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.pool = await ingestion_db.get_pool()
    yield
    await app.state.pool.close()


app = FastAPI(title="Cirqet API", version="0.1.0", lifespan=lifespan)


@app.get("/health", tags=["system"])
def health():
    return {"status": "ok"}

app.add_middleware(
    CORSMiddleware,
    allow_origins=[FRONTEND_ORIGIN],
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
)

app.include_router(admin.router)
app.include_router(admin.dashboard_router)
app.include_router(build.router)
app.include_router(datasheets.router)
app.include_router(search.router)
app.include_router(vectors.router)
app.include_router(waitlist.router)
