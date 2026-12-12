#!/usr/bin/env bash
# Regression test for the embedded host backup sync script in
# scripts/setup_independent_keys.py (EOF_SYNC).
# Verifies that untrusted LXC filenames (globs, spaces, leading dashes, "..",
# symlinks, and directories) cannot trigger word splitting, host pathname
# expansion, option injection, or arbitrary file pulls across the LXC-to-host
# trust boundary.
set -uo pipefail

REPO="$(cd "$(dirname "$0")/../.." && pwd)"
RUN_DIR="$(mktemp -d)"
trap 'rm -rf "$RUN_DIR"' EXIT

PASS=0; FAIL=0
check() { # check <label> <expected> <actual>
  if [ "$2" = "$3" ]; then printf '  ok   %s\n' "$1"; PASS=$((PASS+1))
  else printf '  FAIL %s (expected "%s", got "%s")\n' "$1" "$2" "$3"; FAIL=$((FAIL+1)); fi
}

mkdir -p "$RUN_DIR/bin" "$RUN_DIR/host_secret_dir" "$RUN_DIR/host_dest" "$RUN_DIR/lxc_backups"

# Extract the verbatim EOF_SYNC script from setup_independent_keys.py
RAW_SYNC="$RUN_DIR/sync_raw.sh"
TEST_SYNC="$RUN_DIR/sync_test.sh"
python3 - "$REPO/scripts/setup_independent_keys.py" "$RAW_SYNC" <<'PY'
import sys

src_path, out_path = sys.argv[1], sys.argv[2]
with open(src_path, "r", encoding="utf-8") as fh:
    text = fh.read()

start_marker = "<< 'EOF_SYNC'\n"
end_marker = "\nEOF_SYNC"
start = text.index(start_marker) + len(start_marker)
end = text.index(end_marker, start)
with open(out_path, "w", encoding="utf-8") as out:
    out.write(text[start:end] + "\n")
PY

echo "=== smile-sync-independent-backups.sh (EOF_SYNC) ==="

bash -n "$RAW_SYNC"
check "extracted EOF_SYNC script passes bash -n" "0" "$?"

# Rewrite only DEST_DIR so the script can run unprivileged inside RUN_DIR
sed "s|^DEST_DIR=.*|DEST_DIR=\"$RUN_DIR/host_dest\"|" "$RAW_SYNC" > "$TEST_SYNC"
chmod +x "$TEST_SYNC"

# Stub pct binary that supports both real-find mode and hostile-output mode
cat >"$RUN_DIR/bin/pct" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
subcmd="${1:-}"
shift || true

case "$subcmd" in
  status)
    echo "status: running"
    exit 0
    ;;
  exec)
    cid="${1:-}"; shift || true
    [ "${1:-}" = "--" ] && shift
    if [ "${PCT_HOSTILE_EXEC:-0}" = "1" ]; then
      # Simulate a compromised container emitting arbitrary NUL-delimited paths
      printf '%s\0' \
        "/var/backups/smile-independent/canary * end.independent.enc" \
        "/var/backups/smile-independent/.." \
        "/var/backups/smile-independent/-flag.independent.enc" \
        "/var/backups/smile-independent/smile_db_2026-12-09_1930.independent.enc"
      exit 0
    fi
    # Map the container backup directory to $LXC_BACKUPS and execute find
    args=()
    for arg in "$@"; do
      if [ "$arg" = "/var/backups/smile-independent" ]; then
        args+=("$LXC_BACKUPS")
      else
        args+=("$arg")
      fi
    done
    exec "${args[@]}"
    ;;
  pull)
    cid="${1:-}"
    remote_path="${2:-}"
    local_path="${3:-}"
    printf '%s|%s\n' "$remote_path" "$local_path" >> "$PCT_PULL_LOG"
    rel="${remote_path#/var/backups/smile-independent/}"
    cp -- "$LXC_BACKUPS/$rel" "$local_path"
    exit 0
    ;;
  *)
    echo "unexpected pct subcommand: $subcmd" >&2
    exit 1
    ;;
esac
STUB
chmod +x "$RUN_DIR/bin/pct"

export PATH="$RUN_DIR/bin:$PATH"
export LXC_BACKUPS="$RUN_DIR/lxc_backups"
export PCT_PULL_LOG="$RUN_DIR/pct_pull.log"

# Seed host working directory canary and LXC backup fixtures
printf 'host-canary-data\n' > "$RUN_DIR/host_secret_dir/host_canary.txt"
printf 'valid-backup-data\n' > "$RUN_DIR/lxc_backups/smile_db_2026-12-09_1930.independent.enc"
printf 'token1-data\n' > "$RUN_DIR/lxc_backups/canary"
printf 'split-test-data\n' > "$RUN_DIR/lxc_backups/canary * end.independent.enc"
printf 'prefixed-glob-data\n' > "$RUN_DIR/lxc_backups/smile_db_canary * end.independent.enc"
printf 'flag-data\n' > "$RUN_DIR/lxc_backups/-flag.independent.enc"
printf 'prefixed-flag-data\n' > "$RUN_DIR/lxc_backups/smile_db_-flag.independent.enc"
printf 'symlink-target-secret\n' > "$RUN_DIR/symlink_target.txt"
ln -s "$RUN_DIR/symlink_target.txt" "$RUN_DIR/lxc_backups/smile_db_2026-12-09_1931.independent.enc"
mkdir -p "$RUN_DIR/lxc_backups/smile_db_2026-12-09_1932.independent.enc"

# --- Case 1: real find with valid file + hostile filenames + symlink + dir ---
: > "$PCT_PULL_LOG"
out="$(cd "$RUN_DIR/host_secret_dir" && bash "$TEST_SYNC" 2>&1)"; rc=$?
check "case 1: exits 0" "0" "$rc"
check "case 1: exactly one pct pull call" "1" "$(wc -l < "$PCT_PULL_LOG" | tr -d ' ')"
check "case 1: pulls only valid archive" "1" "$(grep -c '^/var/backups/smile-independent/smile_db_2026-12-09_1930\.independent\.enc|' "$PCT_PULL_LOG")"
check "case 1: host_canary.txt never passed to pct pull" "0" "$(grep -c 'host_canary\.txt' "$PCT_PULL_LOG")"
check "case 1: canary never passed to pct pull" "0" "$(grep -c 'canary' "$PCT_PULL_LOG")"
check "case 1: symlink never passed to pct pull" "0" "$(grep -c '1931' "$PCT_PULL_LOG")"
check "case 1: directory never passed to pct pull" "0" "$(grep -c '1932' "$PCT_PULL_LOG")"
check "case 1: flag file never passed to pct pull" "0" "$(grep -c -- '-flag' "$PCT_PULL_LOG")"
check "case 1: valid archive synced to host_dest" "valid-backup-data" "$(cat "$RUN_DIR/host_dest/smile_db_2026-12-09_1930.independent.enc" 2>/dev/null || true)"
check "case 1: synced archive has mode 600" "600" "$(stat -c '%a' "$RUN_DIR/host_dest/smile_db_2026-12-09_1930.independent.enc")"
check "case 1: only one file exists in host_dest" "1" "$(find "$RUN_DIR/host_dest" -mindepth 1 -maxdepth 1 | wc -l | tr -d ' ')"
check "case 1: warns on unexpected filename" "1" "$(echo "$out" | grep -c 'Skipping unexpected backup filename: smile_db_canary \* end\.independent\.enc')"

# --- Case 2: idempotency (second run does not re-pull existing archive) ------
: > "$PCT_PULL_LOG"
out="$(cd "$RUN_DIR/host_secret_dir" && bash "$TEST_SYNC" 2>&1)"; rc=$?
check "case 2: idempotent re-run exits 0" "0" "$rc"
check "case 2: already-synced archive is not re-pulled" "0" "$(wc -l < "$PCT_PULL_LOG" | tr -d ' ')"

# --- Case 3: compromised pct exec emitting raw hostile paths directly --------
rm -rf "$RUN_DIR/host_dest"/*
: > "$PCT_PULL_LOG"
out="$(cd "$RUN_DIR/host_secret_dir" && PCT_HOSTILE_EXEC=1 bash "$TEST_SYNC" 2>&1)"; rc=$?
check "case 3: hostile pct exec exits 0" "0" "$rc"
check "case 3: exactly one pct pull call" "1" "$(wc -l < "$PCT_PULL_LOG" | tr -d ' ')"
check "case 3: pulls only valid archive" "1" "$(grep -c '^/var/backups/smile-independent/smile_db_2026-12-09_1930\.independent\.enc|' "$PCT_PULL_LOG")"
check "case 3: host_canary.txt never passed to pct pull" "0" "$(grep -c 'host_canary\.txt' "$PCT_PULL_LOG")"
check "case 3: canary never passed to pct pull" "0" "$(grep -c 'canary' "$PCT_PULL_LOG")"
check "case 3: .. never passed to pct pull" "0" "$(grep -c '\.\.' "$PCT_PULL_LOG")"
check "case 3: -flag never passed to pct pull" "0" "$(grep -c -- '-flag' "$PCT_PULL_LOG")"
check "case 3: warns on .. entry" "1" "$(echo "$out" | grep -c 'Skipping unexpected backup filename: \.\.$')"
check "case 3: warns on -flag entry" "1" "$(echo "$out" | grep -c 'Skipping unexpected backup filename: -flag\.independent\.enc$')"
check "case 3: valid archive synced after skipping hostile entries" "valid-backup-data" "$(cat "$RUN_DIR/host_dest/smile_db_2026-12-09_1930.independent.enc" 2>/dev/null || true)"

echo ""
echo "passed: $PASS   failed: $FAIL"
[ "$FAIL" -eq 0 ]
