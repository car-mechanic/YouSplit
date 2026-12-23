"""Allowed CORS origins, configurable via ``CORS_ORIGINS``.

Only needed when frontend and API live on different origins. The add-on and the
production Compose setup serve both from one origin and set the variable to an
empty string, which allows no foreign origin at all.
"""

import re
from collections.abc import Mapping

DEFAULT_ORIGINS = "http://localhost:5173"

# An origin is scheme + host + optional port. Browsers send exactly this form, so
# an entry with a path would silently never match. "*" is refused as well: the
# API allows credentials, and Starlette would then accept every website.
_ORIGIN = re.compile(r"https?://[^/\s*?#@]+")


def allowed_origins(env: Mapping[str, str]) -> list[str]:
    """Read the comma-separated origins; an invalid entry stops the startup."""
    origins: list[str] = []
    for raw in env.get("CORS_ORIGINS", DEFAULT_ORIGINS).split(","):
        # Browsers send scheme and host in lower case and without trailing slash.
        origin = raw.strip().rstrip("/").lower()
        if not origin:
            continue
        if not _ORIGIN.fullmatch(origin):
            raise ValueError(
                f"CORS_ORIGINS: '{raw.strip()}' is not an origin "
                "(expected e.g. https://split.example.com)"
            )
        origins.append(origin)
    return origins
