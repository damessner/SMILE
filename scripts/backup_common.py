"""
Shared helpers for SMILE backup and restore scripts.

Provides canonical implementations of:
  - First-found-wins environment loading and setting resolution
  - PostgreSQL URI credential splitting (stripping passwords into PGPASSWORD)
  - Secret redaction for logs and error output
  - Timestamped logging and fatal exit helpers with optional component prefix
"""

from collections.abc import Callable, Iterable, Mapping
import datetime
import os
import re
import sys
from typing import Any, NoReturn
import urllib.parse

ENV_FILE_CANDIDATES = ("/etc/smile/backup.env",)
CONNECTION_URL_RE = re.compile(r"postgres(?:ql)?://[^\s'\"]*", re.IGNORECASE)


def format_log_message(msg: str, prefix: str | None = None) -> str:
    """Format a timestamped log line with an optional component prefix."""
    timestamp = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    if prefix:
        return f"[{timestamp}] [{prefix}] {msg}"
    return f"[{timestamp}] {msg}"


def log_message(msg: str, prefix: str | None = None) -> None:
    """Print a flushed timestamped log line with an optional component prefix."""
    print(format_log_message(msg, prefix=prefix), flush=True)


def fail_with_log(msg: str, log_fn: Callable[[str], None] = log_message) -> NoReturn:
    """Log a critical error via log_fn and exit with status 1."""
    log_fn(f"CRITICAL ERROR: {msg}")
    sys.exit(1)


def warn_with_log(msg: str, log_fn: Callable[[str], None] = log_message) -> None:
    """Log a warning via log_fn."""
    log_fn(f"WARNING: {msg}")


def load_env(candidates: Iterable[str] | None = None) -> dict[str, str]:
    """Read the first env file that exists. First file wins.

    Deliberately first-found-wins rather than last-writer-wins: precedence that
    depends on how many files happen to exist on the box is precedence nobody
    can reason about. Only a real absolute path is honoured — a relative path
    such as "scripts/backup.env" would silently depend on the working directory
    and could shadow the production file.
    """
    paths = ENV_FILE_CANDIDATES if candidates is None else candidates
    for path in paths:
        if os.path.exists(path):
            values: dict[str, str] = {}
            with open(path, encoding="utf-8") as f:
                for line in f:
                    line = line.strip()
                    if line and not line.startswith("#") and "=" in line:
                        k, v = line.split("=", 1)
                        v = v.strip().strip('"').strip("'")
                        if v:
                            values[k.strip()] = v
            return values
    return {}


def resolve_setting(loaded: Mapping[str, str], key: str, default: str = "") -> str:
    """Resolve a setting. The live environment always wins over the env file.

    systemd EnvironmentFile= already injects the file into the environment, so on
    a production run this usually returns straight from os.environ. The file is
    only consulted for manual runs.
    """
    value = os.environ.get(key)
    if value:
        return value
    return loaded.get(key, default)


def redact_secrets(text: str, secrets: Iterable[str] = ()) -> str:
    """Mask PostgreSQL connection URLs and explicit secret strings in output."""
    if not text:
        return ""
    out = CONNECTION_URL_RE.sub("postgresql://<redacted>", text)
    for secret in secrets:
        if secret:
            out = out.replace(secret, "<redacted>")
    return out


def pg_connection(db_url: str, dbname: str | None = None) -> dict[str, Any]:
    """Split a DATABASE_URL into a password-free URI (for argv) and PGPASSWORD (for env)."""
    parsed = urllib.parse.urlsplit(db_url)
    if parsed.scheme.lower() not in ("postgres", "postgresql"):
        # Do not echo db_url: it may contain credentials.
        raise ValueError("DATABASE_URL is not a valid PostgreSQL connection URI.")

    userinfo, sep, hostport = parsed.netloc.rpartition("@")
    password = ""
    raw_password = ""
    if sep:
        raw_user, colon, raw_password = userinfo.partition(":")
        if colon:
            password = urllib.parse.unquote(raw_password)
            sanitized_netloc = f"{raw_user}@{hostport}" if raw_user else hostport
        else:
            sanitized_netloc = parsed.netloc
    else:
        sanitized_netloc = parsed.netloc

    path = f"/{dbname}" if dbname is not None else parsed.path
    safe_url = urllib.parse.urlunsplit((
        parsed.scheme,
        sanitized_netloc,
        path,
        parsed.query,
        parsed.fragment,
    ))

    secrets: list[str] = []
    for candidate in (password, raw_password, urllib.parse.quote(password, safe="") if password else ""):
        if candidate and candidate not in secrets:
            secrets.append(candidate)

    return {
        "url": safe_url,
        "env": {"PGPASSWORD": password} if password else {},
        "secrets": secrets,
    }
