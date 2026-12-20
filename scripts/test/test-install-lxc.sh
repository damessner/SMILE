#!/usr/bin/env bash
# Functional & security tests for scripts/install-lxc.sh.
#
# Verifies:
# 1. Host DB dump is created with mode 0600 via mktemp and streamed over stdin
#    into pg_restore (no /tmp/smile_import.dump copy in the container).
# 2. GITHUB_TOKEN never appears in pct/bash/git argv, does not undergo shell
#    metacharacter expansion, and is passed via a temporary 0600/0700 GIT_ASKPASS
#    helper that is cleaned up on exit.
# 3. DB_PASS is evaluated inside the container (succeeding when unset on host)
#    and passed to psql over stdin rather than sudo/psql -c argv.
# 4. Dump retention on pg_restore failure preserves mode 0600, and CT 115
#    source archive fallback streams over stdio without /tmp tarballs or
#    pct pull/push, and aborts + cleans up if CT 115 tar fails.
set -uo pipefail

REPO="$(cd "$(dirname "$0")/../.." && pwd)"
SANDBOX="$(mktemp -d)"
CLEANUP_FILES=()
cleanup() {
  rm -rf "$SANDBOX"
  for f in "${CLEANUP_FILES[@]:-}"; do
    [ -n "$f" ] && rm -f "$f"
  done
  rm -f /tmp/smile_import_99901.*.dump /tmp/smile_import_99902.*.dump /tmp/smile_import_99903.*.dump
}
trap cleanup EXIT

PASS=0; FAIL=0
check() {
  if [ "$2" = "$3" ]; then printf '  ok   %s\n' "$1"; PASS=$((PASS+1))
  else printf '  FAIL %s (expected "%s", got "%s")\n' "$1" "$2" "$3"; FAIL=$((FAIL+1)); fi
}
contains() { echo "$2" | grep -qF -- "$3" && echo yes || echo no; }

mkdir -p "$SANDBOX/bin" "$SANDBOX/state" "$SANDBOX/opt" "$SANDBOX/ct115_src/node_modules"
printf 'SMILE_FROM_CT115\n' > "$SANDBOX/ct115_src/hello.txt"
printf 'SECRET_ENV=1\n' > "$SANDBOX/ct115_src/.env"
printf 'console.log("excluded");\n' > "$SANDBOX/ct115_src/node_modules/excluded.js"

cat >"$SANDBOX/bin/clear" <<'STUB'
#!/usr/bin/env bash
exit 0
STUB

cat >"$SANDBOX/bin/sleep" <<'STUB'
#!/usr/bin/env bash
exit 0
STUB

cat >"$SANDBOX/bin/id" <<'STUB'
#!/usr/bin/env bash
if [ "${1:-}" = "-u" ]; then echo 0; exit 0; fi
exec /usr/bin/id "$@"
STUB

cat >"$SANDBOX/bin/pveversion" <<'STUB'
#!/usr/bin/env bash
echo "pve-manager/8.2.2/test"
STUB

cat >"$SANDBOX/bin/pvesh" <<'STUB'
#!/usr/bin/env bash
echo "99901"
STUB

cat >"$SANDBOX/bin/pvesm" <<'STUB'
#!/usr/bin/env bash
exit 0
STUB

cat >"$SANDBOX/bin/pveam" <<'STUB'
#!/usr/bin/env bash
case "${1:-}" in
  available) echo "system debian-12-standard_12.7-1_amd64.tar.zst" ;;
  *) exit 0 ;;
esac
STUB

cat >"$SANDBOX/bin/openssl" <<'STUB'
#!/usr/bin/env bash
case "$*" in
  *"rand -hex 20"*) echo "CANARY_DB_PASS_HEX_MARKER" ;;
  *"rand -hex 32"*) echo "CANARY_JWT_SECRET_MARKER" ;;
  *"rand -hex 12"*) echo "CANARY_INITIAL_PW_MARKER" ;;
  *) echo "CANARY_OTHER" ;;
esac
STUB

cat >"$SANDBOX/bin/chown" <<'STUB'
#!/usr/bin/env bash
exit 0
STUB

cat >"$SANDBOX/bin/pg_dump" <<'STUB'
#!/usr/bin/env bash
printf 'FAKE_PG_DUMP_PAYLOAD\n'
STUB

cat >"$SANDBOX/bin/pg_restore" <<'STUB'
#!/usr/bin/env bash
cat > "$RESTORE_STDIN_LOG"
exit "${PGRESTORE_RC:-0}"
STUB

cat >"$SANDBOX/bin/psql" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$PSQL_ARGV_LOG"
has_c=0
for arg in "$@"; do
  [ "$arg" = "-c" ] && has_c=1
done
if [ "$has_c" -eq 0 ]; then
  cat >> "$PSQL_STDIN_LOG"
fi
exit 0
STUB

cat >"$SANDBOX/bin/sudo" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$SUDO_ARGV_LOG"
if [ "${1:-}" = "-u" ]; then
  shift 2
fi
exec "$@"
STUB

cat >"$SANDBOX/bin/git" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$GIT_ARGV_LOG"
if [ -n "${GIT_ASKPASS:-}" ]; then
  printf '%s\n' "$GIT_ASKPASS" > "$ASKPASS_PATH_LOG"
  printf '%s\n' "${SMILE_GH_TOKEN_FILE:-}" > "$TOKEN_FILE_PATH_LOG"
  stat -c '%a' "$GIT_ASKPASS" > "$ASKPASS_MODE_LOG"
  stat -c '%a' "$SMILE_GH_TOKEN_FILE" > "$TOKEN_FILE_MODE_LOG"
  "$GIT_ASKPASS" "Username for 'https://github.com': " > "$ASKPASS_USER_LOG"
  "$GIT_ASKPASS" "Password for 'https://x-access-token@github.com': " > "$ASKPASS_PASS_LOG"
fi
exit "${GIT_CLONE_RC:-0}"
STUB

cat >"$SANDBOX/bin/pct" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$PCT_ARGV_LOG"
cmd="${1:-}"
shift || true
case "$cmd" in
  list)
    echo "115 running smile-old"
    exit 0
    ;;
  create|start|pull|push)
    exit 0
    ;;
  exec)
    ctid="$1"; shift
    [ "${1:-}" = "--" ] && shift
    sub="${1:-}"
    case "$sub" in
      ping|curl|test|systemctl)
        exit 0
        ;;
      rm)
        if [[ "$*" == *"/opt/smile-releases/"* ]]; then
          rewritten_args=()
          for arg in "$@"; do
            case "$arg" in
              /opt/smile-releases/*)
                rewritten_args+=("${arg//\/opt\/smile-releases/$SANDBOX_OPT\/smile-releases}")
                ;;
              *)
                rewritten_args+=("$arg")
                ;;
            esac
          done
          exec "${rewritten_args[@]}"
        fi
        exit 0
        ;;
      tar)
        if [ "${CT115_TAR_RC:-0}" -ne 0 ]; then
          exit "$CT115_TAR_RC"
        fi
        rewritten_args=()
        for arg in "$@"; do
          rewritten_args+=("${arg//\/opt\/smile/$SANDBOX_CT115_SRC}")
        done
        exec "${rewritten_args[@]}"
        ;;
      ip)
        echo "    inet 10.0.0.10/24 scope global eth0"
        exit 0
        ;;
      sudo)
        exec "$@"
        ;;
      bash)
        if [ "${2:-}" = "-c" ]; then
          script="$3"
          shift 3
          # Execute step 8 (git clone / CT 115 tar extract) and step 9 (Postgres & .env) inside sandboxed paths
          case "$script" in
            *GIT_ASKPASS*|*"CREATE USER smile_user"*|*"tar -xzf -"*)
              rewritten="${script//\/opt\/smile-releases/$SANDBOX_OPT\/smile-releases}"
              rewritten="${rewritten//\/opt\/smile-shared/$SANDBOX_OPT\/smile-shared}"
              exec bash -c "$rewritten" "$@"
              ;;
            *)
              exit 0
              ;;
          esac
        fi
        exit 0
        ;;
      *)
        exit 0
        ;;
    esac
    ;;
  *)
    exit 0
    ;;
esac
STUB

chmod +x "$SANDBOX/bin"/*

export SANDBOX_OPT="$SANDBOX/opt"
export SANDBOX_CT115_SRC="$SANDBOX/ct115_src"
export PCT_ARGV_LOG="$SANDBOX/state/pct_argv.log"
export SUDO_ARGV_LOG="$SANDBOX/state/sudo_argv.log"
export PSQL_ARGV_LOG="$SANDBOX/state/psql_argv.log"
export PSQL_STDIN_LOG="$SANDBOX/state/psql_stdin.log"
export GIT_ARGV_LOG="$SANDBOX/state/git_argv.log"
export RESTORE_STDIN_LOG="$SANDBOX/state/restore_stdin.log"
export ASKPASS_PATH_LOG="$SANDBOX/state/askpass_path.log"
export TOKEN_FILE_PATH_LOG="$SANDBOX/state/token_file_path.log"
export ASKPASS_MODE_LOG="$SANDBOX/state/askpass_mode.log"
export TOKEN_FILE_MODE_LOG="$SANDBOX/state/token_file_mode.log"
export ASKPASS_USER_LOG="$SANDBOX/state/askpass_user.log"
export ASKPASS_PASS_LOG="$SANDBOX/state/askpass_pass.log"

reset_logs() {
  rm -rf "$SANDBOX/opt"/*
  for f in "$PCT_ARGV_LOG" "$SUDO_ARGV_LOG" "$PSQL_ARGV_LOG" "$PSQL_STDIN_LOG" \
           "$GIT_ARGV_LOG" "$RESTORE_STDIN_LOG" "$ASKPASS_PATH_LOG" "$TOKEN_FILE_PATH_LOG" \
           "$ASKPASS_MODE_LOG" "$TOKEN_FILE_MODE_LOG" "$ASKPASS_USER_LOG" "$ASKPASS_PASS_LOG"; do
    : >"$f"
  done
}

echo "=== Test 1: Secret handling, metacharacters, dump 0600 retention on restore failure ==="
reset_logs
PWNED_MARKER="$SANDBOX/pwned"
META_TOKEN="CANARY_GH_TOKEN_MARKER;\$(touch $PWNED_MARKER)'\"quoted\""
out="$(
  umask 0022
  unset DB_PASS
  GITHUB_TOKEN="$META_TOKEN" \
  PGRESTORE_RC=1 \
  GIT_CLONE_RC=0 \
  PATH="$SANDBOX/bin:$PATH" \
  bash "$REPO/scripts/install-lxc.sh" <<< $'99901\nsmile-test\n2\n2048\n16\nlocal-lvm\nvmbr0\ny' 2>&1
)"
rc=$?

check "install-lxc.sh exits 0 with DB_PASS unset on host" "0" "$rc"
check "no unbound DB_PASS error" "no" "$(contains x "$out" "DB_PASS: unbound variable")"

ACTUAL_DUMP="$(find /tmp -maxdepth 1 -name 'smile_import_99901.*.dump' 2>/dev/null | head -n 1 || true)"
check "retained host dump file exists at mktemp path" "yes" "$([ -n "$ACTUAL_DUMP" ] && [ -f "$ACTUAL_DUMP" ] && echo yes || echo no)"
check "retained host dump file has mode 600 under umask 0022" "600" "$([ -n "$ACTUAL_DUMP" ] && stat -c '%a' "$ACTUAL_DUMP" || echo missing)"
check "pg_restore received dump payload on stdin" "FAKE_PG_DUMP_PAYLOAD" "$(cat "$RESTORE_STDIN_LOG")"
check "no pct push of /tmp/smile_import.dump" "no" "$(contains x "$(cat "$PCT_ARGV_LOG")" "/tmp/smile_import.dump")"
check "restore failure warning mentions mode 0600 and stdin retry" "yes" "$(contains x "$out" "mode 0600")"

check "GITHUB_TOKEN absent from pct argv" "no" "$(contains x "$(cat "$PCT_ARGV_LOG")" "CANARY_GH_TOKEN_MARKER")"
check "GITHUB_TOKEN absent from git argv" "no" "$(contains x "$(cat "$GIT_ARGV_LOG")" "CANARY_GH_TOKEN_MARKER")"
check "GITHUB_TOKEN metacharacters were not executed" "no" "$([ -e "$PWNED_MARKER" ] && echo yes || echo no)"
check "GIT_ASKPASS script mode was 700" "700" "$(cat "$ASKPASS_MODE_LOG")"
check "token file mode was 600" "600" "$(cat "$TOKEN_FILE_MODE_LOG")"
check "GIT_ASKPASS supplied x-access-token username" "x-access-token" "$(cat "$ASKPASS_USER_LOG")"
check "GIT_ASKPASS supplied exact token verbatim" "$META_TOKEN" "$(cat "$ASKPASS_PASS_LOG")"
ASKPASS_PATH="$(cat "$ASKPASS_PATH_LOG")"
TOKEN_PATH="$(cat "$TOKEN_FILE_PATH_LOG")"
check "GIT_ASKPASS temp script cleaned up on exit" "no" "$([ -n "$ASKPASS_PATH" ] && [ -e "$ASKPASS_PATH" ] && echo yes || echo no)"
check "token temp file cleaned up on exit" "no" "$([ -n "$TOKEN_PATH" ] && [ -e "$TOKEN_PATH" ] && echo yes || echo no)"

check "DB_PASS absent from pct argv" "no" "$(contains x "$(cat "$PCT_ARGV_LOG")" "CANARY_DB_PASS_HEX_MARKER")"
check "DB_PASS absent from sudo argv" "no" "$(contains x "$(cat "$SUDO_ARGV_LOG")" "CANARY_DB_PASS_HEX_MARKER")"
check "DB_PASS absent from psql argv" "no" "$(contains x "$(cat "$PSQL_ARGV_LOG")" "CANARY_DB_PASS_HEX_MARKER")"
check "psql received CREATE USER with DB_PASS on stdin" "yes" "$(contains x "$(cat "$PSQL_STDIN_LOG")" "CREATE USER smile_user WITH ENCRYPTED PASSWORD 'CANARY_DB_PASS_HEX_MARKER';")"
check ".env file created with mode 600" "600" "$(stat -c '%a' "$SANDBOX/opt/smile-shared/.env")"
EXPECTED_DB_PASS="CANARY_DB_PASS_HEX_MARKER"
check ".env contains generated DB_PASS" "yes" "$(contains x "$(cat "$SANDBOX/opt/smile-shared/.env")" "postgres://smile_user:${EXPECTED_DB_PASS}@127.0.0.1:5432/smile_db")"

echo ""
echo "=== Test 2: Host dump deleted after successful pg_restore ==="
reset_logs
out="$(
  umask 0022
  unset DB_PASS
  GITHUB_TOKEN="" \
  PGRESTORE_RC=0 \
  GIT_CLONE_RC=0 \
  PATH="$SANDBOX/bin:$PATH" \
  bash "$REPO/scripts/install-lxc.sh" <<< $'99902\nsmile-test\n2\n2048\n16\nlocal-lvm\nvmbr0\ny' 2>&1
)"
rc=$?
check "install-lxc.sh exits 0 on successful restore" "0" "$rc"
REMAINING_DUMP="$(find /tmp -maxdepth 1 -name 'smile_import_99902.*.dump' 2>/dev/null | head -n 1 || true)"
check "host dump file removed after successful restore" "" "$REMAINING_DUMP"

echo ""
echo "=== Test 3: CT 115 tarball fallback when git clone fails without token ==="
reset_logs
out="$(
  umask 0022
  unset DB_PASS
  GITHUB_TOKEN="" \
  PGRESTORE_RC=0 \
  GIT_CLONE_RC=1 \
  PATH="$SANDBOX/bin:$PATH" \
  bash "$REPO/scripts/install-lxc.sh" <<< $'99903\nsmile-test\n2\n2048\n16\nlocal-lvm\nvmbr0\nn' 2>&1
)"
rc=$?
check "install-lxc.sh exits 0 via CT 115 fallback" "0" "$rc"
check "CT 115 tarball fallback invoked" "yes" "$(contains x "$out" "Cloning directly from CT 115")"
check "no /tmp/smile_source.tar.gz in pct argv" "no" "$(contains x "$(cat "$PCT_ARGV_LOG")" "/tmp/smile_source.tar.gz")"
check "no pct pull or pct push invoked" "no" "$(grep -Eq '^(pull|push) ' "$PCT_ARGV_LOG" && echo yes || echo no)"
check "CT 115 tar streams to stdout" "yes" "$(contains x "$(cat "$PCT_ARGV_LOG")" "exec 115 -- tar -czf -")"
EXTRACTED_REL="$(find "$SANDBOX/opt/smile-releases" -mindepth 1 -maxdepth 1 -type d 2>/dev/null | head -n 1 || true)"
check "streamed archive extracted into release dir" "SMILE_FROM_CT115" "$([ -n "$EXTRACTED_REL" ] && [ -f "$EXTRACTED_REL/hello.txt" ] && cat "$EXTRACTED_REL/hello.txt" || echo missing)"
check "excluded .env not extracted from CT 115" "no" "$([ -n "$EXTRACTED_REL" ] && [ -e "$EXTRACTED_REL/.env" ] && echo yes || echo no)"
check "excluded node_modules not extracted from CT 115" "no" "$([ -n "$EXTRACTED_REL" ] && [ -e "$EXTRACTED_REL/node_modules" ] && echo yes || echo no)"

echo ""
echo "=== Test 4: CT 115 fallback fails and cleans up when CT 115 tar fails ==="
reset_logs
out="$(
  umask 0022
  unset DB_PASS
  GITHUB_TOKEN="" \
  PGRESTORE_RC=0 \
  GIT_CLONE_RC=1 \
  CT115_TAR_RC=1 \
  PATH="$SANDBOX/bin:$PATH" \
  bash "$REPO/scripts/install-lxc.sh" <<< $'99903\nsmile-test\n2\n2048\n16\nlocal-lvm\nvmbr0\nn' 2>&1
)"
rc=$?
check "install-lxc.sh exits non-zero when CT 115 tar fails" "yes" "$([ "$rc" -ne 0 ] && echo yes || echo no)"
check "failure message printed when CT 115 tar fails" "yes" "$(contains x "$out" "Could not clone SMILE")"
LEFTOVER_REL="$(find "$SANDBOX/opt/smile-releases" -mindepth 1 -maxdepth 1 -type d 2>/dev/null | head -n 1 || true)"
check "partial release dir cleaned up on CT 115 tar failure" "" "$LEFTOVER_REL"

echo ""
echo "passed: $PASS   failed: $FAIL"
[ "$FAIL" -eq 0 ]
