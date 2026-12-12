#!/usr/bin/env bash
# Regression tests for scripts/test/run-all.sh.
# Copies run-all.sh into isolated temp directories so it never recurses into scripts/test/.
set -uo pipefail

RUNNER_SRC="$(cd "$(dirname "$0")" && pwd)/run-all.sh"
SANDBOX="$(mktemp -d)"
trap 'rm -rf "$SANDBOX"' EXIT

PASS=0; FAIL=0
check() { # check <label> <expected> <actual>
  if [ "$2" = "$3" ]; then printf '  ok   %s\n' "$1"; PASS=$((PASS+1))
  else printf '  FAIL %s (expected "%s", got "%s")\n' "$1" "$2" "$3"; FAIL=$((FAIL+1)); fi
}

setup_case() {
  local dir="$SANDBOX/$1"
  mkdir -p "$dir"
  cp "$RUNNER_SRC" "$dir/run-all.sh"
  printf '%s\n' "$dir"
}

echo "=== run-all.sh ==="

# --- case 1: passing suite exits 0 ------------------------------------------
dir="$(setup_case pass)"
cat >"$dir/test-pass.sh" <<'EOF'
#!/usr/bin/env bash
echo "  ok   sample assertion"
echo ""
echo "passed: 2   failed: 0"
exit 0
EOF

rc=0
out="$(bash "$dir/run-all.sh" 2>&1)" || rc=$?
check "passing suite exits 0" "0" "$rc"
check "passing suite reports totals" "1" "$(printf '%s\n' "$out" | grep -c '1 suite(s): 2 passed, 0 failed')"
check "passing suite prints all green" "1" "$(printf '%s\n' "$out" | grep -c 'all green')"

# --- case 2: early crash with exit 1 and no summary exits 1 -----------------
dir="$(setup_case early-crash)"
cat >"$dir/test-crash.sh" <<'EOF'
#!/usr/bin/env bash
echo "fatal: missing dependency" >&2
exit 1
EOF

rc=0
out="$(bash "$dir/run-all.sh" 2>&1)" || rc=$?
check "early crash exits 1" "1" "$rc"
check "early crash reports missing summary" "1" "$(printf '%s\n' "$out" | grep -c 'ERROR: test-crash.sh did not emit a valid summary line')"
check "early crash reports exit status" "1" "$(printf '%s\n' "$out" | grep -c 'ERROR: test-crash.sh exited with status 1')"
check "early crash lists suite once in FAILED" "1" "$(printf '%s\n' "$out" | grep -c '^  FAILED: test-crash.sh$')"

# --- case 3: exit 0 with no summary exits 1 ---------------------------------
dir="$(setup_case no-summary)"
cat >"$dir/test-nosummary.sh" <<'EOF'
#!/usr/bin/env bash
echo "did some work but forgot summary"
exit 0
EOF

rc=0
out="$(bash "$dir/run-all.sh" 2>&1)" || rc=$?
check "exit 0 without summary exits 1" "1" "$rc"
check "missing summary reports error" "1" "$(printf '%s\n' "$out" | grep -c 'ERROR: test-nosummary.sh did not emit a valid summary line')"
check "missing summary lists suite once in FAILED" "1" "$(printf '%s\n' "$out" | grep -c '^  FAILED: test-nosummary.sh$')"

# --- case 4: non-zero exit after failed: 0 summary exits 1 ------------------
dir="$(setup_case nonzero-after-zero-fail)"
cat >"$dir/test-trap-fail.sh" <<'EOF'
#!/usr/bin/env bash
echo "passed: 3   failed: 0"
exit 2
EOF

rc=0
out="$(bash "$dir/run-all.sh" 2>&1)" || rc=$?
check "non-zero exit after failed: 0 exits 1" "1" "$rc"
check "non-zero exit reports exit status 2" "1" "$(printf '%s\n' "$out" | grep -c 'ERROR: test-trap-fail.sh exited with status 2')"
check "non-zero exit lists suite once in FAILED" "1" "$(printf '%s\n' "$out" | grep -c '^  FAILED: test-trap-fail.sh$')"

# --- case 5: mixed run executes all suites and lists failed suite once ------
dir="$(setup_case mixed)"
cat >"$dir/test-a-fail.sh" <<'EOF'
#!/usr/bin/env bash
echo "boom before summary" >&2
exit 1
EOF
cat >"$dir/test-b-pass.sh" <<'EOF'
#!/usr/bin/env bash
echo "  ok   second suite ran"
echo "passed: 4   failed: 0"
exit 0
EOF

rc=0
out="$(bash "$dir/run-all.sh" 2>&1)" || rc=$?
check "mixed run exits 1" "1" "$rc"
check "mixed run executes both suites" "1" "$(printf '%s\n' "$out" | grep -c '2 suite(s): 4 passed, 0 failed')"
check "mixed run executes suite after failure" "1" "$(printf '%s\n' "$out" | grep -c 'second suite ran')"
check "mixed run lists only failed suite once" "1" "$(printf '%s\n' "$out" | grep -c '^  FAILED: test-a-fail.sh$')"

# --- case 6: zero matching suites exits 1 -----------------------------------
dir="$(setup_case empty)"

rc=0
out="$(bash "$dir/run-all.sh" 2>&1)" || rc=$?
check "zero suites exits 1" "1" "$rc"
check "zero suites prints error message" "1" "$(printf '%s\n' "$out" | grep -c 'ERROR: no test-\*\.sh suites found')"

echo ""
echo "passed: $PASS   failed: $FAIL"
[ "$FAIL" -eq 0 ]
