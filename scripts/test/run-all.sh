#!/usr/bin/env bash
# Runs every bash test suite in this directory.
# Usage: bash scripts/test/run-all.sh
set -uo pipefail

cd "$(dirname "$0")" || exit 1

TOTAL_PASS=0
TOTAL_FAIL=0
SUITES=0
FAILED_SUITES=""

for suite in test-*.sh; do
  [ -e "$suite" ] || continue
  SUITES=$((SUITES + 1))
  echo ""
  echo "=============================================================="
  echo "  $suite"
  echo "=============================================================="
  rc=0
  out="$(bash "$suite" 2>&1)" || rc=$?
  printf '%s\n' "$out"
  p="$(printf '%s\n' "$out" | sed -n 's/^passed: \([0-9][0-9]*\)[[:space:]]\{1,\}failed: [0-9][0-9]*$/\1/p' | tail -1)"
  f="$(printf '%s\n' "$out" | sed -n 's/^passed: [0-9][0-9]*[[:space:]]\{1,\}failed: \([0-9][0-9]*\)$/\1/p' | tail -1)"
  suite_failed=0
  if [ -z "$p" ] || [ -z "$f" ]; then
    echo "  ERROR: $suite did not emit a valid summary line"
    suite_failed=1
  fi
  if [ "$rc" -ne 0 ]; then
    echo "  ERROR: $suite exited with status $rc"
    suite_failed=1
  fi
  p="${p:-0}"; f="${f:-0}"
  TOTAL_PASS=$((TOTAL_PASS + p))
  TOTAL_FAIL=$((TOTAL_FAIL + f))
  if [ "$f" -ne 0 ]; then
    suite_failed=1
  fi
  if [ "$suite_failed" -ne 0 ]; then
    FAILED_SUITES="$FAILED_SUITES $suite"
  fi
done

if [ "$SUITES" -eq 0 ]; then
  echo ""
  echo "=============================================================="
  echo "  ERROR: no test-*.sh suites found"
  exit 1
fi

echo ""
echo "=============================================================="
echo "  $SUITES suite(s): $TOTAL_PASS passed, $TOTAL_FAIL failed"
if [ -n "$FAILED_SUITES" ]; then
  echo "  FAILED:$FAILED_SUITES"
  exit 1
fi
echo "  all green"