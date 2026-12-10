"""Shared helper for loading DATABASE_URL into PG_URI and PGPASSWORD in bash scripts.

Keeps PostgreSQL credentials out of process argv and /proc/<pid>/cmdline by
parsing the .env file directly inside python3 (no secrets passed on the
command line and no temporary credential files written to disk).
"""
import shlex

_PARSER_PY = r"""
import re
import shlex
import sys
import urllib.parse


def fail(msg):
    sys.stderr.write(msg + "\n")
    sys.exit(1)


if len(sys.argv) != 2:
    fail("Usage: pg_env_helper <env_file>")

env_path = sys.argv[1]
db_url = None
try:
    with open(env_path, "r", encoding="utf-8") as fh:
        for raw_line in fh:
            line = raw_line.strip()
            if not line or line.startswith("#"):
                continue
            if line.startswith("export "):
                line = line[7:].lstrip()
            if not line.startswith("DATABASE_URL"):
                continue
            key, sep, val = line.partition("=")
            if sep != "=" or key.strip() != "DATABASE_URL":
                continue
            val = val.strip()
            if len(val) >= 2 and val[0] == val[-1] and val[0] in ('"', "'"):
                val = val[1:-1]
            db_url = val
except OSError:
    fail("Failed to read .env file for DATABASE_URL.")

if not db_url:
    fail("DATABASE_URL is missing or empty in .env file.")

try:
    parsed = urllib.parse.urlsplit(db_url)
    if parsed.scheme.lower() not in ("postgres", "postgresql"):
        fail("DATABASE_URL must use a postgres:// or postgresql:// scheme.")
    # Validate port syntax (raises ValueError on invalid port).
    _ = parsed.port
except SystemExit:
    raise
except Exception:
    fail("DATABASE_URL is not a valid PostgreSQL connection URI.")

netloc = parsed.netloc
raw_pw = ""
if "@" in netloc:
    userinfo, hostport = netloc.rsplit("@", 1)
    if ":" in userinfo:
        raw_user, raw_pw = userinfo.split(":", 1)
    else:
        raw_user = userinfo
    clean_netloc = f"{raw_user}@{hostport}" if raw_user else hostport
else:
    clean_netloc = netloc

if raw_pw:
    if re.search(r"%(?![0-9A-Fa-f]{2})", raw_pw):
        fail("DATABASE_URL contains an invalid percent-encoded password.")
    try:
        password = urllib.parse.unquote(raw_pw, encoding="utf-8", errors="strict")
    except UnicodeDecodeError:
        fail("DATABASE_URL contains an invalid percent-encoded password.")
else:
    password = ""

pg_uri = urllib.parse.urlunsplit(
    (parsed.scheme, clean_netloc, parsed.path, parsed.query, parsed.fragment)
)
print(f"export PG_URI={shlex.quote(pg_uri)}")
if password:
    print(f"export PGPASSWORD={shlex.quote(password)}")
else:
    print("unset PGPASSWORD")
""".strip()


def pg_env_prelude(env_file: str) -> str:
    """Return a bash snippet that exports PG_URI (password-free) and PGPASSWORD.

    Reads DATABASE_URL directly from ``env_file`` via python3 so neither the
    URL nor the password ever appears in argv or /proc/<pid>/cmdline, and
    never echoes DATABASE_URL on failure.
    """
    quoted_path = shlex.quote(env_file)
    return (
        f"_smile_pg_exports=$(python3 - {quoted_path} <<'__SMILE_PG_ENV_PY__'\n"
        f"{_PARSER_PY}\n"
        "__SMILE_PG_ENV_PY__\n"
        ") || exit 1\n"
        'eval "$_smile_pg_exports"\n'
        "unset _smile_pg_exports\n"
    )
