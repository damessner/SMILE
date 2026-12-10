#!/usr/bin/env python3
"""
restore_drill.py — Automated proof that backups can actually be restored.

Properties:
  - Tests the real restore pipeline into an isolated scratch database (smile_restore_drill).
  - Never touches or modifies the live database (smile_db).
  - Decrypts encrypted archives (.enc) to verify that the encryption key is valid.
  - Verifies table counts and ensures at least 100 pupils are restored (partial restore detection).
  - Drops the isolated scratch database in a finally block to ensure zero leftover state.
  - Writes a JSON verification receipt to /var/backups/smile/restore_drill_status.json.
  - Exits 0 on success, 1 on failure (systemd alert).
"""
import datetime
import glob
import json
import os
import re
import shlex
import subprocess
import sys
import tempfile
import time
import urllib.parse

ENV_FILE_CANDIDATES = ("/etc/smile/backup.env",)
PG_IDENTIFIER_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
SAFE_BACKUP_FILENAME_RE = re.compile(r"^smile_db_[A-Za-z0-9._-]+\.dump(?:\.enc)?$")
CONNECTION_URL_RE = re.compile(r"postgres(?:ql)?://[^\s'\"]*", re.IGNORECASE)

def log(msg: str):
    print(f"[{datetime.datetime.now().strftime('%Y-%m-%d %H:%M:%S')}] [restore-drill] {msg}", flush=True)

def fail(msg: str):
    log(f"CRITICAL ERROR: {msg}")
    sys.exit(1)

def load_env():
    values = {}
    for path in ENV_FILE_CANDIDATES:
        if os.path.exists(path):
            with open(path, encoding="utf-8") as f:
                for line in f:
                    line = line.strip()
                    if line and not line.startswith("#") and "=" in line:
                        k, v = line.split("=", 1)
                        v = v.strip().strip('"').strip("'")
                        if v:
                            values[k.strip()] = v
            break
    return values

def resolve_setting(loaded, key, default=""):
    return os.environ.get(key) or loaded.get(key, default)

def validate_pg_identifier(name: str, label: str) -> str:
    if not name or not PG_IDENTIFIER_RE.match(name):
        raise ValueError(f"Invalid PostgreSQL identifier for {label}: {name!r}")
    return name

def is_safe_backup_filename(path: str) -> bool:
    basename = os.path.basename(path)
    return ".." not in basename and bool(SAFE_BACKUP_FILENAME_RE.match(basename))

def redact_secrets(text: str, secrets=()) -> str:
    if not text:
        return ""
    out = CONNECTION_URL_RE.sub("postgresql://<redacted>", text)
    for secret in secrets:
        if secret:
            out = out.replace(secret, "<redacted>")
    return out

def pg_connection(db_url: str, dbname: str | None = None) -> dict:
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

    secrets = []
    for candidate in (password, raw_password, urllib.parse.quote(password, safe="") if password else ""):
        if candidate and candidate not in secrets:
            secrets.append(candidate)

    return {
        "url": safe_url,
        "env": {"PGPASSWORD": password} if password else {},
        "secrets": secrets,
    }

def run_cmd(cmd, check=True, capture=True, env=None, secrets=()):
    active_secrets = [s for s in secrets if s]
    executable = cmd[0] if cmd else "<unknown>"
    for arg in cmd:
        if any(secret in arg for secret in active_secrets):
            raise RuntimeError(f"{executable}: refused to pass secret in command-line arguments")

    run_env = {**os.environ, **env} if env else None
    res = subprocess.run(cmd, capture_output=capture, text=True, env=run_env, check=False)
    if check and res.returncode != 0:
        raw_err = (res.stderr or "").strip() or (res.stdout or "").strip()
        err = redact_secrets(raw_err, active_secrets)
        raise RuntimeError(f"Command failed ({res.returncode}): {executable}\n{err}")
    return res

def main():
    log("Starting automated restore drill...")
    loaded = load_env()
    backup_dir = resolve_setting(loaded, "BACKUP_DIR", "/var/backups/smile")
    passphrase = resolve_setting(loaded, "BACKUP_ENCRYPTION_PASSPHRASE", "")
    try:
        live_db = validate_pg_identifier(resolve_setting(loaded, "DB_NAME", "smile_db"), "DB_NAME")
        drill_db = validate_pg_identifier(resolve_setting(loaded, "DRILL_DB", "smile_restore_drill"), "DRILL_DB")
    except ValueError as e:
        fail(str(e))

    if drill_db == live_db:
        fail(f"Safety check failed: DRILL_DB ('{drill_db}') must not be the live database name!")

    # Find candidate dumps in backup_dir
    dump_candidates = glob.glob(os.path.join(backup_dir, "smile_db_*.dump"))
    enc_candidates = glob.glob(os.path.join(backup_dir, "smile_db_*.dump.enc"))

    raw_dumps = dump_candidates + enc_candidates
    all_dumps = []
    for candidate in raw_dumps:
        if is_safe_backup_filename(candidate):
            all_dumps.append(candidate)
        else:
            log(f"Warning: Ignoring backup file with unsafe filename: {os.path.basename(candidate)!r}")

    if not all_dumps:
        fail(f"No database dumps found in {backup_dir}")

    # Sort by modification time, newest first
    all_dumps.sort(key=lambda p: os.path.getmtime(p), reverse=True)
    selected_backup = all_dumps[0]
    log(f"Selected latest backup for restore drill: {os.path.basename(selected_backup)}")

    start_time = time.time()
    temp_dir = tempfile.mkdtemp(prefix="smile-drill-")
    decrypted_dump = os.path.join(temp_dir, "restorable.dump")

    db_url = resolve_setting(loaded, "DATABASE_URL", "")
    all_secrets = [passphrase] if passphrase else []
    if db_url:
        try:
            live_conn = pg_connection(db_url)
            base_conn = pg_connection(db_url, dbname="postgres")
            drill_conn = pg_connection(db_url, dbname=drill_db)
        except ValueError as e:
            fail(str(e))
        for s in live_conn["secrets"]:
            if s not in all_secrets:
                all_secrets.append(s)
    else:
        live_conn = None
        base_conn = None
        drill_conn = None

    def exec_db_admin(sql):
        if base_conn:
            return run_cmd(
                ["psql", base_conn["url"], "-c", sql],
                env=base_conn["env"],
                secrets=all_secrets,
            )
        else:
            return run_cmd(
                ["su", "-", "postgres", "-c", shlex.join(["psql", "-c", sql])],
                secrets=all_secrets,
            )

    def query_count(target_conn, target_db_name, table):
        validate_pg_identifier(table, "table")
        if target_conn:
            res = run_cmd(
                ["psql", target_conn["url"], "-t", "-A", "-c", f"SELECT count(*) FROM {table};"],
                env=target_conn["env"],
                secrets=all_secrets,
            )
        else:
            validate_pg_identifier(target_db_name, "target_db_name")
            res = run_cmd(
                [
                    "su", "-", "postgres", "-c",
                    shlex.join(["psql", "-d", target_db_name, "-t", "-A", "-c", f"SELECT count(*) FROM {table};"]),
                ],
                secrets=all_secrets,
            )
        return int(res.stdout.strip() or 0)

    try:
        # Step 1: Decrypt if needed
        if selected_backup.endswith(".enc"):
            if not passphrase:
                fail("Backup is encrypted but BACKUP_ENCRYPTION_PASSPHRASE is not configured.")
            log("Decrypting backup with AES-256-CBC PBKDF2...")
            decrypt_cmd = [
                "openssl", "enc", "-d", "-aes-256-cbc", "-pbkdf2",
                "-in", selected_backup,
                "-out", decrypted_dump,
                "-pass", "env:SMILE_BACKUP_PASSPHRASE",
            ]
            run_cmd(
                decrypt_cmd,
                env={"SMILE_BACKUP_PASSPHRASE": passphrase},
                secrets=all_secrets,
            )
            restore_file = decrypted_dump
        else:
            restore_file = selected_backup

        # Step 2: Validate archive TOC
        log("Validating dump archive structure...")
        toc_res = run_cmd(["pg_restore", "--list", restore_file], secrets=all_secrets)
        if "pupils" not in toc_res.stdout:
            fail("Archive table-of-contents validation failed: 'pupils' table is missing.")

        # Step 3: Recreate isolated drill database
        log(f"Recreating isolated drill database: {drill_db}...")
        exec_db_admin(f"DROP DATABASE IF EXISTS {drill_db};")
        exec_db_admin(f"CREATE DATABASE {drill_db};")

        # Step 4: Run pg_restore into isolated database
        log(f"Restoring archive into {drill_db}...")
        if drill_conn:
            pg_cmd = [
                "pg_restore", "--exit-on-error", "-d", drill_conn["url"],
                "--no-owner", "--no-acl", restore_file,
            ]
            pg_env = drill_conn["env"]
        else:
            pg_cmd = [
                "su", "-", "postgres", "-c",
                shlex.join(["pg_restore", "--exit-on-error", "-d", drill_db, "--no-owner", "--no-acl", restore_file]),
            ]
            pg_env = None
        pg_res = run_cmd(pg_cmd, check=False, env=pg_env, secrets=all_secrets)
        # pg_restore exit 1 means "ran with errors"; a drill that accepts it can
        # report a partial restore as a successful proof of recoverability.
        if pg_res.returncode != 0:
            fail(f"pg_restore failed with exit code {pg_res.returncode}: {redact_secrets((pg_res.stderr or '').strip(), all_secrets)}")

        # Step 5: Verify table counts against live database
        log("Comparing row counts between live database and restored drill database...")
        tables_to_verify = [
            "pupils",
            "school_classes",
            "teachers",
            "users",
            "behavior_cards",
            "evaluations",
            "observation_rounds",
        ]

        verified_counts = {}
        for tbl in tables_to_verify:
            live_count = query_count(live_conn, live_db, tbl)
            drill_count = query_count(drill_conn, drill_db, tbl)

            verified_counts[tbl] = {"live": live_count, "restored": drill_count}
            log(f"  {tbl:<20} live={live_count:<6} restored={drill_count:<6}")

            if live_count != drill_count:
                fail(f"Count mismatch in table '{tbl}': live has {live_count}, restored has {drill_count}!")

        # Step 6: Sanity checks
        pupil_count = verified_counts["pupils"]["restored"]
        if pupil_count < 100:
            fail(f"Restored pupil count ({pupil_count}) is implausibly low. Minimum 100 expected for this school.")

        duration = round(time.time() - start_time, 2)
        log(f"✓ DRILL PASSED: {pupil_count} pupils, all tables 100% matched in {duration}s.")

        # Step 7: Write receipt
        receipt = {
            "status": "PASSED",
            "timestamp": datetime.datetime.now().isoformat(),
            "tested_backup": os.path.basename(selected_backup),
            "pupil_count": pupil_count,
            "duration_seconds": duration,
            "verified_tables": verified_counts,
        }
        status_file = os.path.join(backup_dir, "restore_drill_status.json")
        try:
            with open(status_file, "w", encoding="utf-8") as f:
                json.dump(receipt, f, indent=2)
            log(f"Receipt written to {status_file}")
        except OSError as e:
            log(f"Notice: Could not write receipt file: {e}")

    finally:
        # Step 8: Clean up scratch database and temp directory
        log(f"Cleaning up isolated drill database: {drill_db}...")
        try:
            exec_db_admin(f"DROP DATABASE IF EXISTS {drill_db};")
        except (RuntimeError, OSError, subprocess.SubprocessError) as e:
            log(f"Warning: Failed to drop drill db on cleanup: {e}")
        if os.path.exists(temp_dir):
            import shutil
            shutil.rmtree(temp_dir, ignore_errors=True)
        log("Cleanup completed.")

    log("✓ Restore drill finished successfully with 0 errors.")

if __name__ == "__main__":
    main()
