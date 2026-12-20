#!/usr/bin/env node
/**
 * Zero-dependency pre-commit and CI secret/forbidden-file guard.
 *
 * Modes:
 *   - Default (pre-commit / `npm run check:commit`):
 *       Inspects staged files and staged added lines from `git diff --cached`,
 *       plus targeted quality checks (shell syntax + ShellCheck, Python syntax
 *       + Ruff with `pipx run --spec ruff==0.17.6` fallback, client design lint,
 *       client accessibility lint, workspace typecheck, Biome `node:` imports).
 *       Staging `.sh` files requires `shellcheck` on `PATH`; staging `.py` files
 *       requires `ruff` or `pipx` on `PATH`.
 *   - CI (`--ci [--base <ref>] [--head <ref>]`):
 *       Checks all tracked files for forbidden paths and scans added lines in
 *       the commit/PR diff range for secrets. Never skips when `CI === 'true'`.
 *
 * Security invariant: matched secret values are NEVER printed to stdout or stderr.
 */
import { execFileSync } from 'node:child_process';
import { accessSync, constants as fsConstants, existsSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const defaultRoot = resolve(import.meta.dirname, '..');
const EMPTY_TREE_SHA = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
const ZERO_SHA = '0000000000000000000000000000000000000000';
const MAX_DIFF_BUFFER = 50 * 1024 * 1024;
export const RUFF_PIPX_SPEC = 'ruff==0.17.6';

/**
 * Normalize repository-relative paths to forward slashes with no leading `./`.
 */
export function normalizeRepoPath(filePath) {
  return String(filePath).replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
}

/**
 * Explicit path allowlist for secret content scanning.
 * Never disables secret rules globally — only covers documented placeholder/note files.
 */
export const SECRET_SCAN_ALLOWLIST = new Set([
  '.env.example',
  'docs/SECURITY.md',
]);

export function isSecretScanAllowlisted(filePath) {
  return SECRET_SCAN_ALLOWLIST.has(normalizeRepoPath(filePath));
}

/**
 * Forbidden path rules derived from AGENTS.md, IF_YOU_ARE_AN_AI.md, and .gitignore.
 */
const FORBIDDEN_PATH_RULES = [
  {
    id: 'forbidden-env-file',
    test: (p) => {
      const base = p.split('/').pop() || '';
      if (base === '.env.example') return false;
      return base === '.env' || base.startsWith('.env.');
    },
    reason: 'Environment files (.env, .env.*) contain live secrets and must never be committed.',
  },
  {
    id: 'forbidden-data-dir',
    test: (p) => p === 'data' || p.startsWith('data/') || p === 'server/data' || p.startsWith('server/data/'),
    reason: 'Live pupil/staff data directories (data/, server/data/) must never be committed.',
  },
  {
    id: 'forbidden-reports-dir',
    test: (p) => /(?:^|\/)(?:reports|antigravity-report)(?:\/|$)/.test(p),
    reason: 'Generated reports (reports/, antigravity-report/) may contain pupil data and must never be committed.',
  },
  {
    id: 'forbidden-pupil-mappings',
    test: (p) => /(?:^|\/)pupil_group_mappings\.json$/i.test(p),
    reason: 'pupil_group_mappings.json contains pupil data and must never be committed.',
  },
  {
    id: 'forbidden-database-dump',
    test: (p) => /\.(?:dump|dump\.enc|sql\.gz)$/i.test(p),
    reason: 'Database dumps (*.dump, *.dump.enc, *.sql.gz) contain pupil data and must never be committed.',
  },
  {
    id: 'forbidden-backup-archive',
    test: (p) => /(?:^|\/)backup[^/]*\.zip$/i.test(p),
    reason: 'Backup archives (backup*.zip) contain pupil data and must never be committed.',
  },
  {
    id: 'forbidden-sqlite-db',
    test: (p) => /\.(?:db|sqlite[^/]*)$/i.test(p),
    reason: 'Local database files (*.db, *.sqlite*) must never be committed.',
  },
  {
    id: 'forbidden-key-material',
    test: (p) => /\.(?:pem|key|p12|p8)$/i.test(p),
    reason: 'Private keys and certificates (*.pem, *.key, *.p12, *.p8) must never be committed.',
  },
  {
    id: 'forbidden-github-token',
    test: (p) => /(?:^|\/)\.github-token$/.test(p),
    reason: 'Local GitHub token files (.github-token) must never be committed.',
  },
  {
    id: 'forbidden-ios-signing',
    test: (p) =>
      /(?:^|\/)ios_signing(?:\/|$)/.test(p) || /\.(?:mobileprovision|certSigningRequest)$/i.test(p),
    reason:
      'iOS signing material (ios_signing/, *.mobileprovision, *.certSigningRequest) must never be committed.',
  },
  {
    id: 'forbidden-android-keystore',
    test: (p) => /\.(?:jks|keystore)$/i.test(p) || /(?:^|\/)keystore\.properties$/i.test(p),
    reason:
      'Android keystores and signing configs (*.jks, *.keystore, keystore.properties) must never be committed.',
  },
  {
    id: 'forbidden-rclone-config',
    test: (p) => /(?:^|\/)generated_rclone\.conf$/i.test(p),
    reason:
      'Generated rclone configuration (generated_rclone.conf) contains OAuth tokens/credentials and must never be committed.',
  },
];

export function matchForbiddenPath(filePath) {
  const normalized = normalizeRepoPath(filePath);
  for (const rule of FORBIDDEN_PATH_RULES) {
    if (rule.test(normalized)) {
      return { rule: rule.id, reason: rule.reason };
    }
  }
  return null;
}

/**
 * Historical leaked values from scripts/verify-env.mjs and server/src/config.ts.
 * Assembled at runtime so this script does not contain the literal strings.
 */
const HISTORICAL_LEAKED_SECRETS = [
  ['smile_super_secret_', 'jwt_key_2026_telfs_weissenbach!'].join(''),
  ['smile_secure_', 'pass_2026!'].join(''),
  ['8JG1V6S28pQl6NZYq', 'LjuHQ1d7hIeWY5h'].join(''),
  ['Smile', '2026!!'].join(''),
];

const PLACEHOLDER_RE =
  /CHANGE[_\-\s]?ME|CHANGEME|REPLACE[_\-\s]?ME|YOUR[_\-\s]?SECRET|INSERT[_\-\s]?SECRET|ci-only|example|placeholder|dummy|redacted|fake|test[-_]?secret/i;

const PLACEHOLDER_DB_PASSWORDS = new Set([
  'password',
  'postgres',
  'test',
  'testpass',
  'changeme',
  'change_me',
  'secret',
  'placeholder',
  'example',
  'dummy',
  '***',
  '...',
]);

const PEM_PRIVATE_KEY_RE =
  /-----BEGIN\s+(?:(?:RSA|EC|DSA|OPENSSH|ENCRYPTED|PGP)\s+)?PRIVATE KEY-----/;

const BCRYPT_HASH_RE = /\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}/;

const GITHUB_TOKEN_RE =
  /\b(?:(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9]{22}_[A-Za-z0-9]{59})\b/;

const HARDCODED_JWT_SECRET_RE =
  /\bJWT_SECRET\s*[:=]\s*(['"]?)([A-Za-z0-9+/=._!@#$%^&*-]{16,})\1/;

const HARDCODED_DB_URI_RE =
  /\bpostgres(?:ql)?:\/\/[^:\s/'"]+:([^@\s/'"]+)@[^/\s'"]+\/[^\s'"]+/i;

const HARDCODED_KEYSTORE_PASSWORD_RE =
  /\b(?:storePassword|keyPassword)\s*[:=]\s*(?:(['"])([^'"]+)\1|([^\s'",;#`]+))/g;

const RCLONE_TOKEN_LINE_RE = /^\s*token\s*=\s*\{/;
const RCLONE_TOKEN_FIELD_RE = /"(?:access_token|refresh_token)"\s*:\s*"([^"]+)"/g;
const RCLONE_CREDENTIAL_RE =
  /^\s*(?:password2|client_secret)\s*=\s*(?:(['"])([^'"]+)\1|([^\s,;#]+))/;
const RCLONE_OBSCURED_PASSWORD_RE = /^\s*password\s*=\s*([A-Za-z0-9_-]{22,})\s*$/;

function isSafePlaceholderValue(val) {
  if (!val) return true;
  const trimmed = val.trim();
  if (!trimmed) return true;
  if (
    trimmed.startsWith('${') ||
    trimmed.startsWith('$') ||
    trimmed.startsWith('<') ||
    trimmed.includes('process.env') ||
    trimmed.includes('System.getenv') ||
    trimmed.includes('getProperty(') ||
    /^\.{3,}$/.test(trimmed) ||
    /^\*+$/.test(trimmed)
  ) {
    return true;
  }
  if (PLACEHOLDER_RE.test(trimmed)) return true;
  return false;
}

/**
 * Scan a single added line for high-confidence secret patterns.
 * Returns violation descriptors WITHOUT ever including the matched secret value.
 */
export function scanAddedLineForSecrets(line, filePath = '') {
  if (filePath && isSecretScanAllowlisted(filePath)) {
    return [];
  }

  const findings = [];

  for (const leaked of HISTORICAL_LEAKED_SECRETS) {
    if (line.includes(leaked)) {
      findings.push({
        rule: 'secret-historical-leak',
        message: 'Contains a previously leaked SMILE credential (value redacted).',
      });
      break;
    }
  }

  if (PEM_PRIVATE_KEY_RE.test(line)) {
    findings.push({
      rule: 'secret-private-key',
      message: 'Contains a PEM private key header (value redacted).',
    });
  }

  if (BCRYPT_HASH_RE.test(line)) {
    findings.push({
      rule: 'secret-bcrypt-hash',
      message: 'Contains a bcrypt password hash (value redacted).',
    });
  }

  if (GITHUB_TOKEN_RE.test(line)) {
    findings.push({
      rule: 'secret-github-token',
      message: 'Contains a GitHub personal access or fine-grained token (value redacted).',
    });
  }

  const jwtMatch = HARDCODED_JWT_SECRET_RE.exec(line);
  if (jwtMatch) {
    const candidate = jwtMatch[2];
    if (!isSafePlaceholderValue(candidate)) {
      findings.push({
        rule: 'secret-hardcoded-jwt',
        message: 'Contains a hardcoded JWT_SECRET value (value redacted).',
      });
    }
  }

  const dbMatch = HARDCODED_DB_URI_RE.exec(line);
  if (dbMatch) {
    const password = dbMatch[1];
    if (
      !isSafePlaceholderValue(password) &&
      !PLACEHOLDER_DB_PASSWORDS.has(password.toLowerCase())
    ) {
      findings.push({
        rule: 'secret-hardcoded-database-url',
        message: 'Contains a PostgreSQL connection string with a hardcoded password (value redacted).',
      });
    }
  }

  for (const ksMatch of line.matchAll(HARDCODED_KEYSTORE_PASSWORD_RE)) {
    const candidate = ksMatch[2] ?? ksMatch[3];
    if (!isSafePlaceholderValue(candidate)) {
      findings.push({
        rule: 'secret-keystore-password',
        message: 'Contains a hardcoded Android keystore password (value redacted).',
      });
      break;
    }
  }

  let hasRcloneCredential = false;
  if (RCLONE_TOKEN_LINE_RE.test(line)) {
    for (const tokenMatch of line.matchAll(RCLONE_TOKEN_FIELD_RE)) {
      if (!isSafePlaceholderValue(tokenMatch[1])) {
        hasRcloneCredential = true;
        break;
      }
    }
  }
  if (!hasRcloneCredential) {
    const rcloneCredMatch = RCLONE_CREDENTIAL_RE.exec(line);
    if (rcloneCredMatch) {
      const candidate = rcloneCredMatch[2] ?? rcloneCredMatch[3];
      if (!isSafePlaceholderValue(candidate)) {
        hasRcloneCredential = true;
      }
    }
  }
  if (!hasRcloneCredential) {
    const rcloneObscuredMatch = RCLONE_OBSCURED_PASSWORD_RE.exec(line);
    if (rcloneObscuredMatch && !isSafePlaceholderValue(rcloneObscuredMatch[1])) {
      hasRcloneCredential = true;
    }
  }
  if (hasRcloneCredential) {
    findings.push({
      rule: 'secret-rclone-credential',
      message: 'Contains hardcoded rclone credentials or OAuth token material (value redacted).',
    });
  }

  return findings;
}

/**
 * Parse unified diff (`git diff --unified=0 --no-color`) into added line records.
 */
export function parseUnifiedDiffAddedLines(diffText) {
  const added = [];
  let currentFile = null;
  let nextLineNumber = 0;

  for (const rawLine of String(diffText).split(/\r?\n/)) {
    if (rawLine.startsWith('+++ b/')) {
      currentFile = normalizeRepoPath(rawLine.slice(6));
      continue;
    }
    if (rawLine.startsWith('+++ /dev/null')) {
      currentFile = null;
      continue;
    }
    if (rawLine.startsWith('@@ ')) {
      const m = /\+(\d+)(?:,\d+)?/.exec(rawLine);
      nextLineNumber = m ? Number.parseInt(m[1], 10) : 0;
      continue;
    }
    if (currentFile && rawLine.startsWith('+') && !rawLine.startsWith('+++')) {
      added.push({
        filePath: currentFile,
        lineNumber: nextLineNumber,
        content: rawLine.slice(1),
      });
      nextLineNumber += 1;
    }
  }

  return added;
}

function runGit(args, cwd) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: MAX_DIFF_BUFFER,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function gitRefExists(ref, cwd) {
  if (!ref || ref === ZERO_SHA) return false;
  try {
    execFileSync('git', ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], {
      cwd,
      stdio: 'ignore',
    });
    return true;
  } catch {
    return false;
  }
}

export function resolveCiDiffRange({ cwd = defaultRoot, base, head = 'HEAD' } = {}) {
  const resolvedHead = gitRefExists(head, cwd) ? head : 'HEAD';
  if (gitRefExists(base, cwd)) {
    return { base, head: resolvedHead };
  }
  if (gitRefExists(`${resolvedHead}~1`, cwd)) {
    return { base: `${resolvedHead}~1`, head: resolvedHead };
  }
  return { base: EMPTY_TREE_SHA, head: resolvedHead };
}

function resolveBashBinary() {
  if (process.platform !== 'win32') return 'bash';
  try {
    let dir = execFileSync('git', ['--exec-path'], { encoding: 'utf8', stdio: 'pipe' }).trim();
    for (let i = 0; i < 4 && dir; i++) {
      for (const rel of ['bin/bash.exe', 'usr/bin/bash.exe', 'usr/bin/sh.exe']) {
        const candidate = join(dir, rel);
        if (existsSync(candidate)) return candidate;
      }
      const parent = dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  } catch {
    // Fall through to default 'bash'
  }
  return 'bash';
}

/**
 * Resolve an executable on PATH without spawning a subprocess.
 */
export function resolveBinaryOnPath(
  name,
  { env = process.env, platform = process.platform } = {},
) {
  const pathValue = env.PATH || env.Path || '';
  if (!pathValue) return null;

  const dirs = pathValue.split(platform === 'win32' ? ';' : ':').filter(Boolean);
  const exts =
    platform === 'win32'
      ? (env.PATHEXT || '.COM;.EXE;.BAT;.CMD')
          .split(';')
          .filter(Boolean)
          .map((ext) => (ext.startsWith('.') ? ext : `.${ext}`))
      : [''];
  const hasExt = platform === 'win32' && /\.[A-Za-z0-9]+$/.test(name);
  const candidates = hasExt ? [name] : exts.map((ext) => `${name}${ext}`);

  for (const dir of dirs) {
    for (const file of candidates) {
      const fullPath = join(dir, file);
      try {
        if (!statSync(fullPath).isFile()) continue;
        if (platform !== 'win32') {
          accessSync(fullPath, fsConstants.X_OK);
        }
        return fullPath;
      } catch {
        // Not present or not executable; keep searching PATH.
      }
    }
  }
  return null;
}

/**
 * Resolve the Ruff linter invocation: prefer local `ruff` on PATH, falling back
 * to `pipx run --spec ruff==0.17.6 ruff check` when `ruff` is unavailable.
 */
export function resolveRuffCommand({
  env = process.env,
  platform = process.platform,
  resolveBinary = resolveBinaryOnPath,
} = {}) {
  const ruffBin = resolveBinary('ruff', { env, platform });
  if (ruffBin) {
    return { command: ruffBin, prefixArgs: ['check'], viaPipx: false };
  }
  const pipxBin = resolveBinary('pipx', { env, platform });
  if (pipxBin) {
    return {
      command: pipxBin,
      prefixArgs: ['run', '--spec', RUFF_PIPX_SPEC, 'ruff', 'check'],
      viaPipx: true,
    };
  }
  return null;
}

function needsWindowsShell(command, platform = process.platform) {
  return platform === 'win32' && /\.(?:cmd|bat)$/i.test(command);
}

function missingShellcheckMessage() {
  return [
    'shellcheck is required to lint staged .sh files, but was not found on PATH.',
    'Install shellcheck and retry:',
    '  - macOS:         brew install shellcheck',
    '  - Debian/Ubuntu: sudo apt-get install shellcheck',
    '  - Windows:       winget install koalaman.shellcheck (or: scoop install shellcheck)',
  ].join('\n');
}

function missingRuffMessage() {
  return [
    `ruff (or pipx to run ${RUFF_PIPX_SPEC}) is required to lint staged .py files, but neither was found on PATH.`,
    'Install ruff or pipx and retry:',
    '  - macOS:   brew install ruff   (or: brew install pipx)',
    `  - Python:  pipx install ${RUFF_PIPX_SPEC}   (or: python3 -m pip install --user ${RUFF_PIPX_SPEC})`,
    '  - Windows: winget install astral-sh.ruff   (or: scoop install ruff)',
  ].join('\n');
}

/**
 * Run targeted quality checks on staged files.
 */
export function runQualityChecks(
  stagedFiles,
  cwd = defaultRoot,
  {
    env = process.env,
    platform = process.platform,
    execFn = execFileSync,
    resolveBinary = resolveBinaryOnPath,
  } = {},
) {
  const failures = [];
  const existingFiles = stagedFiles.filter((f) => existsSync(join(cwd, f)));

  const shFiles = existingFiles.filter((f) => f.endsWith('.sh'));
  const bashBin = shFiles.length > 0 ? resolveBashBinary() : 'bash';
  const syntaxValidShFiles = [];
  for (const file of shFiles) {
    try {
      execFn(bashBin, ['-n', file], { cwd, encoding: 'utf8', stdio: 'pipe' });
      syntaxValidShFiles.push(file);
    } catch (err) {
      const stderr = err?.stderr ? String(err.stderr).trim() : String(err?.message || err);
      failures.push({
        check: 'bash-syntax',
        file,
        message: stderr || 'Shell syntax check failed.',
      });
    }
  }

  if (syntaxValidShFiles.length > 0) {
    const shellcheckBin = resolveBinary('shellcheck', { env, platform });
    if (!shellcheckBin) {
      failures.push({
        check: 'shellcheck',
        file: syntaxValidShFiles.join(', '),
        message: missingShellcheckMessage(),
      });
    } else {
      try {
        execFn(shellcheckBin, syntaxValidShFiles, {
          cwd,
          env,
          encoding: 'utf8',
          stdio: 'pipe',
          shell: needsWindowsShell(shellcheckBin, platform),
        });
      } catch (err) {
        if (err?.code === 'ENOENT') {
          failures.push({
            check: 'shellcheck',
            file: syntaxValidShFiles.join(', '),
            message: missingShellcheckMessage(),
          });
        } else {
          const output = [err?.stdout, err?.stderr].filter(Boolean).join('\n').trim();
          failures.push({
            check: 'shellcheck',
            file: syntaxValidShFiles.join(', '),
            message: output || 'ShellCheck lint failed.',
          });
        }
      }
    }
  }

  const pyFiles = existingFiles.filter((f) => f.endsWith('.py'));
  const syntaxValidPyFiles = [];
  for (const file of pyFiles) {
    try {
      execFn('python3', ['-m', 'py_compile', file], { cwd, encoding: 'utf8', stdio: 'pipe' });
      syntaxValidPyFiles.push(file);
    } catch (err) {
      const stderr = err?.stderr ? String(err.stderr).trim() : String(err?.message || err);
      failures.push({
        check: 'python-syntax',
        file,
        message: stderr || 'Python syntax check failed.',
      });
    }
  }

  if (syntaxValidPyFiles.length > 0) {
    const ruffCmd = resolveRuffCommand({ env, platform, resolveBinary });
    if (!ruffCmd) {
      failures.push({
        check: 'python-ruff',
        file: syntaxValidPyFiles.join(', '),
        message: missingRuffMessage(),
      });
    } else {
      try {
        execFn(ruffCmd.command, [...ruffCmd.prefixArgs, ...syntaxValidPyFiles], {
          cwd,
          env,
          encoding: 'utf8',
          stdio: 'pipe',
          shell: needsWindowsShell(ruffCmd.command, platform),
        });
      } catch (err) {
        if (err?.code === 'ENOENT') {
          failures.push({
            check: 'python-ruff',
            file: syntaxValidPyFiles.join(', '),
            message: missingRuffMessage(),
          });
        } else {
          const output = [err?.stdout, err?.stderr].filter(Boolean).join('\n').trim();
          failures.push({
            check: 'python-ruff',
            file: syntaxValidPyFiles.join(', '),
            message: output || 'Ruff lint failed.',
          });
        }
      }
    }
  }

  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const npmExecOpts = {
    cwd,
    encoding: 'utf8',
    stdio: 'pipe',
    // Node.js >= 20.12 rejects execFileSync('*.cmd') without shell on Windows (CVE-2024-27980);
    // all arguments passed below are fixed static literals.
    shell: process.platform === 'win32',
  };
  const touchesClient = existingFiles.some((f) => f.startsWith('client/'));
  const touchesClientTs = existingFiles.some(
    (f) => f.startsWith('client/') && (f.endsWith('.ts') || f.endsWith('.tsx')),
  );
  const touchesServerTs = existingFiles.some(
    (f) => f.startsWith('server/') && (f.endsWith('.ts') || f.endsWith('.tsx')),
  );

  if (touchesClient && existsSync(join(cwd, 'client', 'scripts', 'lint-design.mjs'))) {
    try {
      execFileSync(npmCmd, ['run', 'lint:design', '--workspace=client'], npmExecOpts);
    } catch (err) {
      const output = [err?.stdout, err?.stderr].filter(Boolean).join('\n').trim();
      failures.push({
        check: 'client-lint-design',
        file: 'client/',
        message: output || 'Client design lint failed.',
      });
    }
  }

  if (
    touchesClient &&
    existsSync(join(cwd, 'client', 'scripts', 'lint-a11y.mjs')) &&
    existsSync(join(cwd, 'node_modules'))
  ) {
    try {
      execFileSync(npmCmd, ['run', 'lint:a11y', '--workspace=client'], npmExecOpts);
    } catch (err) {
      const output = [err?.stdout, err?.stderr].filter(Boolean).join('\n').trim();
      failures.push({
        check: 'client-lint-a11y',
        file: 'client/',
        message: output || 'Client accessibility lint failed.',
      });
    }
  }

  if (touchesClientTs && existsSync(join(cwd, 'node_modules'))) {
    try {
      execFileSync(npmCmd, ['run', 'typecheck', '--workspace=client'], npmExecOpts);
    } catch (err) {
      const output = [err?.stdout, err?.stderr].filter(Boolean).join('\n').trim();
      failures.push({
        check: 'client-typecheck',
        file: 'client/',
        message: output || 'Client typecheck failed.',
      });
    }
  }

  if (touchesServerTs && existsSync(join(cwd, 'node_modules'))) {
    try {
      execFileSync(npmCmd, ['run', 'typecheck', '--workspace=server'], npmExecOpts);
    } catch (err) {
      const output = [err?.stdout, err?.stderr].filter(Boolean).join('\n').trim();
      failures.push({
        check: 'server-typecheck',
        file: 'server/',
        message: output || 'Server typecheck failed.',
      });
    }
  }

  const jsTsFiles = existingFiles.filter(
    (f) => f.endsWith('.ts') || f.endsWith('.tsx') || f.endsWith('.js') || f.endsWith('.mjs'),
  );
  const npxCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const biomeBin = join(
    cwd,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'biome.cmd' : 'biome',
  );

  if (jsTsFiles.length > 0 && existsSync(biomeBin)) {
    try {
      execFileSync(
        npxCmd,
        [
          '--no-install',
          'biome',
          'lint',
          '--only=style/useNodejsImportProtocol',
          '--only=style/noRestrictedImports',
          '--no-errors-on-unmatched',
          ...jsTsFiles,
        ],
        npmExecOpts,
      );
    } catch (err) {
      const output = [err?.stdout, err?.stderr].filter(Boolean).join('\n').trim();
      failures.push({
        check: 'biome-import-rules',
        file: jsTsFiles.join(', '),
        message:
          output ||
          'Node.js built-in imports must use the node: protocol and avoid restricted imports such as fileURLToPath.',
      });
    }
  }

  return failures;
}

/**
 * Execute the full pre-commit or CI guard check.
 */
export function runGuard({
  cwd = defaultRoot,
  ci = false,
  base,
  head = 'HEAD',
  skipQuality = false,
} = {}) {
  const pathViolations = [];
  const secretViolations = [];
  let qualityFailures = [];

  if (ci) {
    // 1. Check all tracked files in the repository for forbidden paths.
    const trackedRaw = runGit(['ls-files', '-z'], cwd);
    const trackedFiles = trackedRaw.split('\0').filter(Boolean).map(normalizeRepoPath);
    const seenForbidden = new Set();
    for (const file of trackedFiles) {
      const match = matchForbiddenPath(file);
      if (match && !seenForbidden.has(file)) {
        seenForbidden.add(file);
        pathViolations.push({ file, ...match });
      }
    }

    // 2. Check diff range for forbidden paths and secrets in added lines.
    const range = resolveCiDiffRange({ cwd, base, head });
    const diffArgs =
      range.base === EMPTY_TREE_SHA
        ? ['diff', '--unified=0', '--no-color', EMPTY_TREE_SHA, range.head]
        : ['diff', '--unified=0', '--no-color', `${range.base}...${range.head}`];
    const nameArgs =
      range.base === EMPTY_TREE_SHA
        ? ['diff', '--name-only', '--diff-filter=ACMR', '-z', EMPTY_TREE_SHA, range.head]
        : ['diff', '--name-only', '--diff-filter=ACMR', '-z', `${range.base}...${range.head}`];

    const changedFiles = runGit(nameArgs, cwd).split('\0').filter(Boolean).map(normalizeRepoPath);
    for (const file of changedFiles) {
      const match = matchForbiddenPath(file);
      if (match && !seenForbidden.has(file)) {
        seenForbidden.add(file);
        pathViolations.push({ file, ...match });
      }
    }

    const diffText = runGit(diffArgs, cwd);
    const addedLines = parseUnifiedDiffAddedLines(diffText);
    for (const entry of addedLines) {
      const findings = scanAddedLineForSecrets(entry.content, entry.filePath);
      for (const finding of findings) {
        secretViolations.push({
          file: entry.filePath,
          line: entry.lineNumber,
          rule: finding.rule,
          message: finding.message,
        });
      }
    }
  } else {
    // Pre-commit / staged mode
    const stagedRaw = runGit(
      ['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z'],
      cwd,
    );
    const stagedFiles = stagedRaw.split('\0').filter(Boolean).map(normalizeRepoPath);

    for (const file of stagedFiles) {
      const match = matchForbiddenPath(file);
      if (match) {
        pathViolations.push({ file, ...match });
      }
    }

    const diffText = runGit(['diff', '--cached', '--unified=0', '--no-color'], cwd);
    const addedLines = parseUnifiedDiffAddedLines(diffText);
    for (const entry of addedLines) {
      const findings = scanAddedLineForSecrets(entry.content, entry.filePath);
      for (const finding of findings) {
        secretViolations.push({
          file: entry.filePath,
          line: entry.lineNumber,
          rule: finding.rule,
          message: finding.message,
        });
      }
    }

    if (!skipQuality && stagedFiles.length > 0 && pathViolations.length === 0 && secretViolations.length === 0) {
      qualityFailures = runQualityChecks(stagedFiles, cwd);
    }
  }

  return {
    ok:
      pathViolations.length === 0 &&
      secretViolations.length === 0 &&
      qualityFailures.length === 0,
    pathViolations,
    secretViolations,
    qualityFailures,
  };
}

function parseCliArgs(argv) {
  const opts = { ci: false, base: undefined, head: 'HEAD', skipQuality: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--ci') {
      opts.ci = true;
    } else if (arg === '--secrets-only' || arg === '--no-quality') {
      opts.skipQuality = true;
    } else if (arg === '--base' && argv[i + 1]) {
      opts.base = argv[i + 1];
      i += 1;
    } else if (arg === '--head' && argv[i + 1]) {
      opts.head = argv[i + 1];
      i += 1;
    }
  }
  return opts;
}

const isDirectRun =
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(import.meta.filename);

if (isDirectRun) {
  const opts = parseCliArgs(process.argv.slice(2));
  try {
    const result = runGuard(opts);
    if (!result.ok) {
      console.error('\n[pre-commit-check] Commit blocked:\n');
      for (const v of result.pathViolations) {
        console.error(`  [FORBIDDEN PATH] ${v.file} (${v.rule}): ${v.reason}`);
      }
      for (const v of result.secretViolations) {
        console.error(`  [SECRET] ${v.file}:${v.line} (${v.rule}): ${v.message}`);
      }
      for (const q of result.qualityFailures) {
        console.error(`  [QUALITY:${q.check}] ${q.file}\n${q.message}`);
      }
      if (result.pathViolations.length > 0 || result.secretViolations.length > 0) {
        console.error('\nSee docs/SECURITY.md for secret handling and rotation guidance.\n');
      }
      process.exit(1);
    }
    console.log(
      opts.ci
        ? '[pre-commit-check] CI secret and forbidden-file guard passed.'
        : '[pre-commit-check] OK — staged changes passed all checks.',
    );
    process.exit(0);
  } catch (err) {
    console.error(
      `[pre-commit-check] error: ${err instanceof Error ? err.message : String(err)}`,
    );
    process.exit(1);
  }
}
