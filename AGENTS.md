# AGENTS — working rules for SMILE

SMILE is a live Austrian middle-school assessment platform. Pupil data is
sensitive. Read `docs/SECURITY.md` and `docs/history/invariants-history.md`
before changing authentication, authorization, subject codes, or WebSocket
events.

## Build and test

`npm` and `package-lock.json` are the only supported package manager and lockfile (do not commit `bun.lock`, `bun.lockb`, `yarn.lock`, or `pnpm-lock.yaml`).

Run commands from the repository root:

```bash
npm ci
npm run lint
npm run format:check
npm run lint:design
npm run lint:a11y
npm run test:a11y-lint
npm run typecheck
npm test
npm run test:demo --workspace=client
npm run test:scripts
npm run test:pre-commit
npm run build
npm run build:demo --workspace=client
python3 scripts/deploy.py --dry-run
find scripts -name '*.sh' -exec bash -n {} +
find scripts -name '*.sh' -exec shellcheck {} +
find scripts -name '*.py' -exec python3 -m py_compile {} +
ruff check scripts/
```

Use `npm run lint:fix` and `npm run format` to apply safe Biome lint and formatting fixes locally. `npm run lint:design`, `npm run lint:a11y`, and `npm run test:a11y-lint` forward to `npm run lint:design --workspace=client`, `npm run lint:a11y --workspace=client`, and `npm run test:a11y-lint --workspace=client` to match CI.

When updating dependencies or manifest metadata, run `npm install --package-lock-only` (on Node 22 / npm 10) to keep `package-lock.json` synchronized with all workspace manifests so local workflows match CI.

Run `npm test`, not a bare `npx vitest` from the repository root: there is no root vitest config, so a root-level invocation collects both workspaces under the wrong environment. Each workspace has its own config, and root script tests use `scripts/vitest.config.ts` via `npm run test:scripts`.

Operational script tests (bash and Python):

```bash
python3 -m pip install -r scripts/requirements-test.txt
python3 -m unittest discover -s scripts/test -v
bash scripts/test/run-all.sh
```

PostgreSQL integration tests require `TEST_DATABASE_URL` (a throwaway loopback
database named `smile_db_test`). CI runs `postgres:17.12` (digest-pinned in
`.github/workflows/ci.yml`), so match PostgreSQL 17 locally when running
integration tests (for example, `docker run --rm -e POSTGRES_PASSWORD=password -e POSTGRES_DB=smile_db_test -p 5432:5432 postgres:17.12`).
If none is available, set `SKIP_POSTGRES_INTEGRATION=true` explicitly; a silent
skip is not evidence.

For iOS project generation, CI installs pinned `xcodegen` `2.49.0` via
`.github/actions/setup-xcodegen`. Locally on macOS, verify your version with
`xcodegen --version` and regenerate the project from `ios/` with
`xcodegen generate`.

## Git hooks and pre-commit guard

Running `npm install` on a developer workstation automatically installs the
native git pre-commit hook (via `prepare` → `scripts/install-hooks.mjs`, setting
`git config core.hooksPath .githooks`) and runs `scripts/verify-env.mjs` on
`postinstall`. Both guards skip cleanly in production/LXC environments.

- Re-enable hooks after a git config reset: `npm run hooks:install`
- Run the staged pre-commit guard manually: `npm run check:commit`
- Run the pre-commit guard unit tests: `npm run test:pre-commit`
- The hook blocks forbidden paths and secrets (pointing to `docs/SECURITY.md`
  without printing matched secret values) and runs targeted syntax, ShellCheck
  (`.sh`), Ruff (`.py`), design lint, accessibility lint, and typecheck checks
  on staged files. CI enforces the same secret and forbidden-file guard on every
  pull request and push to `main`.
- Script linter prerequisites: committing staged `.sh` files requires
  `shellcheck` on `PATH` (configured by `.shellcheckrc`), and committing staged
  `.py` files requires `ruff` on `PATH` or `pipx` (which falls back to
  `pipx run --spec ruff==0.17.6 ruff check` using `ruff.toml`). Commits that do
  not stage `.sh` or `.py` files skip both linters.

### Native mobile clients

**Android** (requires JDK 17 and Android SDK 35; without `android/keystore.properties`, `assembleRelease` produces an unsigned APK):

```bash
cd android
./gradlew lintDebug
./gradlew testDebugUnitTest
./gradlew assembleDebug
./gradlew assembleRelease
```

**iOS** (requires macOS, Xcode, and XcodeGen; matches `.github/workflows/ios-build.yml`):

```bash
cd ios
xcodegen generate
SIM_UDID="$(python3 -c 'import json, subprocess; data = json.loads(subprocess.check_output(["xcrun", "simctl", "list", "devices", "available", "-j"], text=True))["devices"]; print(next(d["udid"] for rt, devs in sorted(data.items(), reverse=True) if "iOS" in rt for d in devs if d.get("isAvailable") and d.get("name", "").startswith("iPhone")))')"
xcodebuild test \
  -project SMILE.xcodeproj \
  -scheme SMILE \
  -destination "id=$SIM_UDID" \
  -configuration Debug \
  -only-testing:SMILETests \
  CODE_SIGNING_ALLOWED=NO \
  CODE_SIGNING_REQUIRED=NO \
  CODE_SIGN_IDENTITY="" \
  CODE_SIGN_STYLE=Automatic
xcodebuild build \
  -project SMILE.xcodeproj \
  -scheme SMILE \
  -destination 'generic/platform=iOS Simulator' \
  -configuration Release \
  CODE_SIGNING_ALLOWED=NO \
  CODE_SIGNING_REQUIRED=NO \
  CODE_SIGN_IDENTITY=""
```

To verify a downloaded CI IPA artifact (`SMILE.ipa` and `SMILE.ipa.sha256`):

```bash
shasum -a 256 -c SMILE.ipa.sha256
gh attestation verify SMILE.ipa --repo damessner/SMILE
```

## Non-negotiables

- Never trust a role, teacher id, or pupil id from a request body; derive identity
  from the verified session and durable user row.
- Canonicalize every subject code with `normalizeKnownSubject()` before writing.
- Keep evaluation writes atomic: version increments are done by PostgreSQL, not
  by reading and adding one in Node.
- Any state-changing endpoint needs a class/permission check, a pupil-in-class
  check, and an audit row where the operation is part of the official record.
- New WebSocket event types need a matching client handler and an entry in the
  live-sync contract test.
- Never commit `.env`, `data/`, `reports/`, dumps, password hashes, or
  `pupil_group_mappings.json`.
