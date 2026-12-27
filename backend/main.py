import logging
import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from logging_setup import setup_logging

# Logging VOR allen anderen Projekt-Imports konfigurieren, damit auch deren
# Modul-Logger sofort das einheitliche Format nutzen.
setup_logging()

from body_limit import BodyLimitMiddleware  # noqa: E402
from cors_config import allowed_origins  # noqa: E402
from frontend_static import register_frontend  # noqa: E402
from migrate import run_migrations  # noqa: E402
from pdf_process import stop_worker_on_sigterm  # noqa: E402
from routers import lists, me, members  # noqa: E402

logger = logging.getLogger("yousplit.main")


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    # No try/except: with a failed migration the app must not start
    run_migrations()
    stop_worker_on_sigterm()
    logger.info("Backend gestartet.")
    yield


app = FastAPI(title="YouSplit Backend", lifespan=lifespan)

# Added before CORS, so it runs inside of it: the browser only shows a 413 to the
# frontend if the response carries the CORS headers.
app.add_middleware(
    BodyLimitMiddleware, max_statement_bytes=lists.MAX_STATEMENT_BYTES
)

# Default: the Vite dev server (port 5173) may call the API
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins(os.environ),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

@app.exception_handler(RequestValidationError)
async def log_request_validation_error(
    request: Request, exc: RequestValidationError
) -> JSONResponse:
    """422er ins Docker-Log schreiben, statt sie lautlos ans Frontend zu geben.

    Diese Fehler wirft FastAPI VOR unserem Endpoint-Code — in den Routern
    kann man sie deshalb nicht abfangen.
    """
    logger.warning(
        "422 Validation Error: %s %s -> %s",
        request.method,
        request.url.path,
        exc.errors(),
    )
    return await request_validation_exception_handler(request, exc)


app.include_router(lists.router, prefix="/api")
app.include_router(members.router, prefix="/api")
app.include_router(me.router, prefix="/api")


# Home-Assistant-Add-on: Das gebaute Frontend wird vom Backend mit ausgeliefert
# (STATIC_DIR, siehe Dockerfile.addon). In der Entwicklung ist es nicht gesetzt.
STATIC_DIR = os.getenv("STATIC_DIR")

if STATIC_DIR and os.path.isdir(STATIC_DIR):
    register_frontend(app, STATIC_DIR, os.getenv("PUBLIC_URL", ""))

else:

    @app.get("/")
    def read_root() -> dict[str, str]:
        return {"status": "YouSplit Backend läuft!"}
