import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';

import {
  RUFF_PIPX_SPEC,
  isSecretScanAllowlisted,
  matchForbiddenPath,
  parseUnifiedDiffAddedLines,
  resolveBinaryOnPath,
  resolveRuffCommand,
  runGuard,
  runQualityChecks,
  scanAddedLineForSecrets,
} from '../pre-commit-check.mjs';
import { installHooks, shouldSkipHookInstall } from '../install-hooks.mjs';

const REPO_ROOT = resolve(import.meta.dirname, '../..');
const CHECK_SCRIPT = join(REPO_ROOT, 'scripts', 'pre-commit-check.mjs');
const HOOK_SCRIPT = join(REPO_ROOT, '.githooks', 'pre-commit');

function makeTempGitRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'smile-hook-test-'));
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'pipe' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir, stdio: 'pipe' });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: dir, stdio: 'pipe' });

  // Copy hook and guard script into the temp repo so native hook execution works end-to-end.
  mkdirSync(join(dir, '.githooks'), { recursive: true });
  mkdirSync(join(dir, 'scripts'), { recursive: true });
  copyFileSync(HOOK_SCRIPT, join(dir, '.githooks', 'pre-commit'));
  chmodSync(join(dir, '.githooks', 'pre-commit'), 0o755);
  copyFileSync(CHECK_SCRIPT, join(dir, 'scripts', 'pre-commit-check.mjs'));

  writeFileSync(join(dir, 'README.md'), '# Temp Repo\n');
  execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'pipe' });
  execFileSync('git', ['commit', '-m', 'init', '--no-verify'], { cwd: dir, stdio: 'pipe' });
  execFileSync('git', ['config', 'core.hooksPath', '.githooks'], { cwd: dir, stdio: 'pipe' });

  return dir;
}

function writeStubExecutable(binDir, name, nodeScriptBody) {
  const scriptPath = join(binDir, `${name}.stub.mjs`);
  writeFileSync(scriptPath, nodeScriptBody);
  if (process.platform === 'win32') {
    const cmdPath = join(binDir, `${name}.cmd`);
    writeFileSync(cmdPath, `@echo off\r\n"${process.execPath}" "${scriptPath}" %*\r\n`);
    return cmdPath;
  }
  const shPath = join(binDir, name);
  writeFileSync(shPath, `#!/usr/bin/env sh\nexec "${process.execPath}" "${scriptPath}" "$@"\n`);
  chmodSync(shPath, 0o755);
  return shPath;
}

function envWithPrependedPath(binDir) {
  return {
    ...process.env,
    PATH: `${binDir}${delimiter}${process.env.PATH || ''}`,
  };
}

describe('forbidden path matching', () => {
  const blockedPaths = [
    '.env',
    '.env.local',
    '.env.production',
    'server/.env',
    'server/.env.staging',
    'data/pupils.csv',
    'server/data/export.json',
    'reports/2026-10.pdf',
    'nested/reports/summary.html',
    'antigravity-report/index.html',
    'pupil_group_mappings.json',
    'nested/pupil_group_mappings.json',
    'smile.dump',
    'backups/smile.dump.enc',
    'export.sql.gz',
    'backup.zip',
    'backup_2026-10-01_17-39-50.zip',
    'local.db',
    'cache/app.sqlite',
    'cache/app.sqlite3',
    'cache/app.sqlite-wal',
    'certs/server.pem',
    'certs/private.key',
    'certs/keystore.p12',
    'ios/AuthKey_1234ABCD.p8',
    '.github-token',
    'ios_signing/dist.mobileprovision',
    'ios/SMILE_AppStore.mobileprovision',
    'ios/SMILE.certSigningRequest',
    'android/release.jks',
    'android/app/upload.keystore',
    'android/keystore.properties',
    'generated_rclone.conf',
    'scripts/generated_rclone.conf',
  ];

  for (const p of blockedPaths) {
    it(`blocks forbidden path: ${p}`, () => {
      const match = matchForbiddenPath(p);
      assert.ok(match, `Expected ${p} to be blocked`);
      assert.ok(match.rule);
      assert.ok(match.reason);
    });
  }

  const allowedPaths = [
    '.env.example',
    'scripts/backup.env.example',
    'docs/SECURITY.md',
    'server/src/config.ts',
    'client/src/App.tsx',
    'scripts/pre-commit-check.mjs',
    'README.md',
    'android/app/src/main/assets/smile-internal-ca.cer',
    'docs/smile-internal-ca.cer',
    'ios/SMILE/Resources/smile-internal-ca.cer',
  ];

  for (const p of allowedPaths) {
    it(`allows safe path: ${p}`, () => {
      assert.equal(matchForbiddenPath(p), null);
    });
  }
});

describe('secret pattern detection and allowlists', () => {
  it('detects historical leaked secrets without returning the secret value', () => {
    const leakedJwt = ['smile_super_secret_', 'jwt_key_2026_telfs_weissenbach!'].join('');
    const leakedDbPass = ['smile_secure_', 'pass_2026!'].join('');

    const findings1 = scanAddedLineForSecrets(`const k = "${leakedJwt}";`, 'server/src/foo.ts');
    assert.equal(findings1.length, 1);
    assert.equal(findings1[0].rule, 'secret-historical-leak');
    assert.ok(!findings1[0].message.includes(leakedJwt));

    const findings2 = scanAddedLineForSecrets(`DB_PASS=${leakedDbPass}`, 'scripts/foo.sh');
    assert.equal(findings2.length, 1);
    assert.equal(findings2[0].rule, 'secret-historical-leak');
    assert.ok(!findings2[0].message.includes(leakedDbPass));
  });

  it('detects PEM private key headers', () => {
    const pemHeader = ['-----BEGIN ', 'RSA PRIVATE KEY-----'].join('');
    const findings = scanAddedLineForSecrets(pemHeader, 'server/src/key.ts');
    assert.equal(findings.length, 1);
    assert.equal(findings[0].rule, 'secret-private-key');
    assert.ok(!findings[0].message.includes(pemHeader));
  });

  it('detects bcrypt password hashes', () => {
    const hash = ['$2b$10$', 'N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy'].join('');
    const findings = scanAddedLineForSecrets(`hash = "${hash}"`, 'server/src/seed.ts');
    assert.equal(findings.length, 1);
    assert.equal(findings[0].rule, 'secret-bcrypt-hash');
    assert.ok(!findings[0].message.includes(hash));
  });

  it('detects GitHub tokens', () => {
    const token = ['ghp_', 'A'.repeat(36)].join('');
    const findings = scanAddedLineForSecrets(`TOKEN="${token}"`, 'scripts/release.sh');
    assert.equal(findings.length, 1);
    assert.equal(findings[0].rule, 'secret-github-token');
    assert.ok(!findings[0].message.includes(token));
  });

  it('detects hardcoded JWT_SECRET and DATABASE_URL credentials while allowing placeholders', () => {
    const realJwt = ['JWT_SECRET=', '"', 'prod_signing_key_', '9x8y7z6w5v4u3t2s1r', '"'].join('');
    const jwtFindings = scanAddedLineForSecrets(realJwt, 'server/src/foo.ts');
    assert.equal(jwtFindings.length, 1);
    assert.equal(jwtFindings[0].rule, 'secret-hardcoded-jwt');

    const realDb = [
      'DATABASE_URL="postgres://smile_user:',
      'Pr0dP4ss!',
      '99@10.0.0.5:5432/smile_db"',
    ].join('');
    const dbFindings = scanAddedLineForSecrets(realDb, 'server/src/foo.ts');
    assert.equal(dbFindings.length, 1);
    assert.equal(dbFindings[0].rule, 'secret-hardcoded-database-url');

    // Safe placeholders and CI test defaults are allowed
    assert.deepEqual(
      scanAddedLineForSecrets(
        'JWT_SECRET="CHANGE_ME_TO_A_RANDOM_VALUE_AT_LEAST_32_CHARS"',
        'docs/guide.md',
      ),
      [],
    );
    assert.deepEqual(
      scanAddedLineForSecrets(
        'JWT_SECRET: ci-only-secret-that-is-long-enough-to-pass-123456',
        '.github/workflows/ci.yml',
      ),
      [],
    );
    assert.deepEqual(
      scanAddedLineForSecrets(
        'DATABASE_URL: postgres://smile_test:password@127.0.0.1:5432/smile_db_test',
        '.github/workflows/ci.yml',
      ),
      [],
    );
  });

  it('detects hardcoded Android keystore passwords while allowing placeholders and Gradle lookups', () => {
    const storeSecret = ['ReleaseStore', 'Pass2026!'].join('');
    const keySecret = ['ReleaseKey', 'Pass2026!'].join('');
    const storeLine = ['store', 'Password=', storeSecret].join('');
    const keyLine = ['key', 'Password = "', keySecret, '"'].join('');

    const storeFindings = scanAddedLineForSecrets(storeLine, 'android/signing.properties');
    assert.equal(storeFindings.length, 1);
    assert.equal(storeFindings[0].rule, 'secret-keystore-password');
    assert.ok(!storeFindings[0].message.includes(storeSecret));

    const keyFindings = scanAddedLineForSecrets(keyLine, 'android/app/build.gradle.kts');
    assert.equal(keyFindings.length, 1);
    assert.equal(keyFindings[0].rule, 'secret-keystore-password');
    assert.ok(!keyFindings[0].message.includes(keySecret));

    // Safe documentation ellipses, Gradle property lookups, env vars, and placeholders are allowed
    assert.deepEqual(scanAddedLineForSecrets('storePassword=...', 'android/README.md'), []);
    assert.deepEqual(scanAddedLineForSecrets('keyPassword=...', 'android/README.md'), []);
    assert.deepEqual(
      scanAddedLineForSecrets(
        '        //   storeFile=..., storePassword=..., keyAlias=..., keyPassword=...',
        'android/app/build.gradle.kts',
      ),
      [],
    );
    assert.deepEqual(
      scanAddedLineForSecrets(
        'storePassword = props.getProperty("storePassword")',
        'android/app/build.gradle.kts',
      ),
      [],
    );
    assert.deepEqual(
      scanAddedLineForSecrets(
        'keyPassword = props.getProperty("keyPassword")',
        'android/app/build.gradle.kts',
      ),
      [],
    );
    assert.deepEqual(
      scanAddedLineForSecrets('storePassword=${ANDROID_KEYSTORE_PASSWORD}', 'scripts/build.sh'),
      [],
    );
    assert.deepEqual(scanAddedLineForSecrets('keyPassword=CHANGE_ME', 'docs/ANDROID_APP.md'), []);
  });

  it('detects rclone credentials and OAuth tokens while allowing placeholders and variable references', () => {
    const accessToken = ['eyJ0eXAiOiJKV1QiLCJhbGci', 'OiJSUzI1NiJ9.real_payload'].join('');
    const refreshToken = ['0.AXoA_real_refresh_', 'token_material_98765'].join('');
    const tokenLine = [
      'token',
      ` = {"access_token":"${accessToken}","token_type":"Bearer","refresh_token":"${refreshToken}"}`,
    ].join('');

    const tokenFindings = scanAddedLineForSecrets(tokenLine, 'rclone.conf');
    assert.equal(tokenFindings.length, 1);
    assert.equal(tokenFindings[0].rule, 'secret-rclone-credential');
    assert.ok(!tokenFindings[0].message.includes(accessToken));
    assert.ok(!tokenFindings[0].message.includes(refreshToken));

    const obscuredSalt = ['q8X2vL9mN4pR7sT1wY5zB3cD6fG0hJ', '2kM8nP4q'].join('');
    const saltLine = ['pass', `word2 = ${obscuredSalt}`].join('');
    const saltFindings = scanAddedLineForSecrets(saltLine, 'rclone.conf');
    assert.equal(saltFindings.length, 1);
    assert.equal(saltFindings[0].rule, 'secret-rclone-credential');
    assert.ok(!saltFindings[0].message.includes(obscuredSalt));

    const obscuredPass = ['aB3cD5eF7gH9iJ1kL3mN5oP7qR9sT1', 'uV3wX5yZ'].join('');
    const passLine = ['pass', `word = ${obscuredPass}`].join('');
    const passFindings = scanAddedLineForSecrets(passLine, 'rclone.conf');
    assert.equal(passFindings.length, 1);
    assert.equal(passFindings[0].rule, 'secret-rclone-credential');
    assert.ok(!passFindings[0].message.includes(obscuredPass));

    const clientSecret = ['GOCSPX-real_client_', 'secret_value_12345'].join('');
    const clientSecretLine = ['client_', `secret = ${clientSecret}`].join('');
    const clientSecretFindings = scanAddedLineForSecrets(clientSecretLine, 'rclone.conf');
    assert.equal(clientSecretFindings.length, 1);
    assert.equal(clientSecretFindings[0].rule, 'secret-rclone-credential');
    assert.ok(!clientSecretFindings[0].message.includes(clientSecret));

    // Safe variable references and placeholders are allowed
    assert.deepEqual(
      scanAddedLineForSecrets('token = ${TOKEN_JSON}', 'scripts/setup-m365-rclone.sh'),
      [],
    );
    assert.deepEqual(
      scanAddedLineForSecrets('token = {token_blob}', 'scripts/setup_m365_rclone.py'),
      [],
    );
    assert.deepEqual(
      scanAddedLineForSecrets('token = {"access_token":"..."}', 'docs/backup.md'),
      [],
    );
    assert.deepEqual(
      scanAddedLineForSecrets('password = $OBSCURED_PASS', 'scripts/setup-gdrive-backup.sh'),
      [],
    );
    assert.deepEqual(
      scanAddedLineForSecrets('password2 = $OBSCURED_SALT', 'scripts/setup-gdrive-backup.sh'),
      [],
    );
    assert.deepEqual(scanAddedLineForSecrets('client_secret = CHANGE_ME', 'docs/backup.md'), []);
  });

  it('allows explicit allowlisted files (.env.example and docs/SECURITY.md)', () => {
    assert.equal(isSecretScanAllowlisted('.env.example'), true);
    assert.equal(isSecretScanAllowlisted('docs/SECURITY.md'), true);
    assert.equal(isSecretScanAllowlisted('server/src/config.ts'), false);

    const leakedJwt = ['smile_super_secret_', 'jwt_key_2026_telfs_weissenbach!'].join('');
    assert.deepEqual(scanAddedLineForSecrets(leakedJwt, 'docs/SECURITY.md'), []);
    assert.deepEqual(scanAddedLineForSecrets(`JWT_SECRET="${leakedJwt}"`, '.env.example'), []);
  });

  it('parses unified diff added lines accurately', () => {
    const diff = [
      'diff --git a/foo.txt b/foo.txt',
      '--- a/foo.txt',
      '+++ b/foo.txt',
      '@@ -1,0 +2,2 @@',
      '+first added line',
      '+second added line',
      'diff --git a/removed.txt b/removed.txt',
      '--- a/removed.txt',
      '+++ /dev/null',
      '@@ -1 +0,0 @@',
      '-removed line',
    ].join('\n');

    const added = parseUnifiedDiffAddedLines(diff);
    assert.deepEqual(added, [
      { filePath: 'foo.txt', lineNumber: 2, content: 'first added line' },
      { filePath: 'foo.txt', lineNumber: 3, content: 'second added line' },
    ]);
  });
});

describe('hook installer skip logic (production / CI / non-git)', () => {
  it('skips when NODE_ENV === production', () => {
    const res = shouldSkipHookInstall('/tmp/app', { NODE_ENV: 'production' }, () => true);
    assert.equal(res.skip, true);
    assert.match(res.reason, /production/i);
  });

  it('skips when CI === true', () => {
    const res = shouldSkipHookInstall('/tmp/app', { CI: 'true' }, () => true);
    assert.equal(res.skip, true);
    assert.match(res.reason, /CI=true/);
  });

  it('skips when /opt/smile exists', () => {
    const res = shouldSkipHookInstall(
      '/tmp/app',
      {},
      (p) => p === '/opt/smile' || p.endsWith('.git'),
    );
    assert.equal(res.skip, true);
    assert.match(res.reason, /\/opt\/smile/);
  });

  it('skips when directory is not a git repository', () => {
    const res = shouldSkipHookInstall('/tmp/release', {}, () => false);
    assert.equal(res.skip, true);
    assert.match(res.reason, /not a git repository/);
  });

  it('installs hooks in a normal developer git clone without side effects when skipped', () => {
    let gitCalled = false;
    const skippedRes = installHooks({
      rootDir: '/tmp/prod',
      env: { NODE_ENV: 'production' },
      existsFn: () => true,
      execFn: () => {
        gitCalled = true;
      },
    });
    assert.equal(skippedRes.skipped, true);
    assert.equal(gitCalled, false);

    let capturedArgs = null;
    const installedRes = installHooks({
      rootDir: '/tmp/dev',
      env: {},
      existsFn: (p) => p !== '/opt/smile',
      execFn: (cmd, args) => {
        capturedArgs = [cmd, ...args];
      },
      chmodFn: () => {},
    });
    assert.equal(installedRes.installed, true);
    assert.deepEqual(capturedArgs, ['git', 'config', 'core.hooksPath', '.githooks']);
  });
});

describe('end-to-end git hook and CI guard behavior', () => {
  it('blocks staged .env, pupil_group_mappings.json, *.dump, private keys, and bcrypt hashes without leaking values', () => {
    const dir = makeTempGitRepo();
    try {
      const pem = ['-----BEGIN ', 'PRIVATE KEY-----'].join('');
      const hash = ['$2a$12$', 'R9h/cIPz0gi.URNNX3kh2OPST9/PgBkqquzi.Ss7KIUgO2t0jWMUW'].join('');

      writeFileSync(join(dir, '.env'), 'FOO=bar\n');
      writeFileSync(join(dir, 'pupil_group_mappings.json'), '{}');
      writeFileSync(join(dir, 'school.dump'), 'dump');
      writeFileSync(join(dir, 'notes.txt'), `${pem}\n${hash}\n`);

      execFileSync(
        'git',
        ['add', '-f', '.env', 'pupil_group_mappings.json', 'school.dump', 'notes.txt'],
        {
          cwd: dir,
          stdio: 'pipe',
        },
      );

      const commit = spawnSync('git', ['commit', '-m', 'should fail'], {
        cwd: dir,
        encoding: 'utf8',
      });
      assert.notEqual(commit.status, 0);
      const output = `${commit.stdout}\n${commit.stderr}`;
      assert.match(output, /FORBIDDEN PATH.*\.env/);
      assert.match(output, /FORBIDDEN PATH.*pupil_group_mappings\.json/);
      assert.match(output, /FORBIDDEN PATH.*school\.dump/);
      assert.match(output, /secret-private-key/);
      assert.match(output, /secret-bcrypt-hash/);
      assert.match(output, /docs\/SECURITY\.md/);
      // Secret values must NEVER appear in output
      assert.ok(!output.includes(pem), 'PEM header must not be printed');
      assert.ok(!output.includes(hash), 'bcrypt hash must not be printed');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('blocks staged shell and Python files with syntax errors', () => {
    const dir = makeTempGitRepo();
    try {
      writeFileSync(
        join(dir, 'broken.sh'),
        '#!/usr/bin/env bash\nif true; then\n  echo "missing fi"\n',
      );
      execFileSync('git', ['add', 'broken.sh'], { cwd: dir, stdio: 'pipe' });

      const shCommit = spawnSync('git', ['commit', '-m', 'broken sh'], {
        cwd: dir,
        encoding: 'utf8',
      });
      assert.notEqual(shCommit.status, 0);
      assert.match(`${shCommit.stdout}\n${shCommit.stderr}`, /QUALITY:bash-syntax/);

      execFileSync('git', ['reset', '--hard', 'HEAD'], { cwd: dir, stdio: 'pipe' });

      writeFileSync(join(dir, 'broken.py'), 'def broken(:\n    pass\n');
      execFileSync('git', ['add', 'broken.py'], { cwd: dir, stdio: 'pipe' });

      const pyCommit = spawnSync('git', ['commit', '-m', 'broken py'], {
        cwd: dir,
        encoding: 'utf8',
      });
      assert.notEqual(pyCommit.status, 0);
      assert.match(`${pyCommit.stdout}\n${pyCommit.stderr}`, /QUALITY:python-syntax/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('CI mode catches secret and forbidden-file commits bypassed with --no-verify', () => {
    const dir = makeTempGitRepo();
    try {
      const baseSha = execFileSync('git', ['rev-parse', 'HEAD'], {
        cwd: dir,
        encoding: 'utf8',
      }).trim();

      const token = ['ghp_', 'Z'.repeat(36)].join('');
      writeFileSync(join(dir, 'leaked.txt'), `token=${token}\n`);
      writeFileSync(join(dir, 'backup_2026.zip'), 'zipdata');
      execFileSync('git', ['add', '-f', 'leaked.txt', 'backup_2026.zip'], {
        cwd: dir,
        stdio: 'pipe',
      });
      execFileSync('git', ['commit', '-m', 'bypassed hook', '--no-verify'], {
        cwd: dir,
        stdio: 'pipe',
      });

      const headSha = execFileSync('git', ['rev-parse', 'HEAD'], {
        cwd: dir,
        encoding: 'utf8',
      }).trim();

      const ciResult = runGuard({ cwd: dir, ci: true, base: baseSha, head: headSha });
      assert.equal(ciResult.ok, false);
      assert.ok(ciResult.pathViolations.some((v) => v.file === 'backup_2026.zip'));
      assert.ok(ciResult.secretViolations.some((v) => v.rule === 'secret-github-token'));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('CI mode catches signing artifacts, generated_rclone.conf, and keystore/rclone secrets bypassed with --no-verify', () => {
    const dir = makeTempGitRepo();
    try {
      const baseSha = execFileSync('git', ['rev-parse', 'HEAD'], {
        cwd: dir,
        encoding: 'utf8',
      }).trim();

      mkdirSync(join(dir, 'android'), { recursive: true });
      mkdirSync(join(dir, 'ios'), { recursive: true });
      mkdirSync(join(dir, 'scripts'), { recursive: true });

      const ksPass = ['SuperSecret', 'Keystore99!'].join('');
      const rcloneToken = ['eyJ0eXAiOiJKV1QiLCJhbGci', 'OiJSUzI1NiJ9.leaked'].join('');

      writeFileSync(join(dir, 'android', 'release.jks'), 'jks-bytes');
      writeFileSync(
        join(dir, 'android', 'keystore.properties'),
        ['store', `Password=${ksPass}\n`].join(''),
      );
      writeFileSync(join(dir, 'ios', 'AuthKey_TEST1234.p8'), 'p8-bytes');
      writeFileSync(join(dir, 'ios', 'SMILE.mobileprovision'), 'profile-bytes');
      writeFileSync(join(dir, 'scripts', 'generated_rclone.conf'), '[m365]\n');
      writeFileSync(
        join(dir, 'notes.txt'),
        [
          ['key', `Password=${ksPass}`].join(''),
          ['token', ` = {"access_token":"${rcloneToken}","token_type":"Bearer"}`].join(''),
          '',
        ].join('\n'),
      );

      execFileSync(
        'git',
        [
          'add',
          '-f',
          'android/release.jks',
          'android/keystore.properties',
          'ios/AuthKey_TEST1234.p8',
          'ios/SMILE.mobileprovision',
          'scripts/generated_rclone.conf',
          'notes.txt',
        ],
        { cwd: dir, stdio: 'pipe' },
      );
      execFileSync('git', ['commit', '-m', 'bypassed signing and rclone secrets', '--no-verify'], {
        cwd: dir,
        stdio: 'pipe',
      });

      const headSha = execFileSync('git', ['rev-parse', 'HEAD'], {
        cwd: dir,
        encoding: 'utf8',
      }).trim();

      const ciResult = runGuard({ cwd: dir, ci: true, base: baseSha, head: headSha });
      assert.equal(ciResult.ok, false);
      assert.ok(ciResult.pathViolations.some((v) => v.file === 'android/release.jks'));
      assert.ok(ciResult.pathViolations.some((v) => v.file === 'android/keystore.properties'));
      assert.ok(ciResult.pathViolations.some((v) => v.file === 'ios/AuthKey_TEST1234.p8'));
      assert.ok(ciResult.pathViolations.some((v) => v.file === 'ios/SMILE.mobileprovision'));
      assert.ok(ciResult.pathViolations.some((v) => v.file === 'scripts/generated_rclone.conf'));
      assert.ok(ciResult.secretViolations.some((v) => v.rule === 'secret-keystore-password'));
      assert.ok(ciResult.secretViolations.some((v) => v.rule === 'secret-rclone-credential'));
      for (const v of ciResult.secretViolations) {
        assert.ok(
          !v.message.includes(ksPass),
          'Keystore password must not appear in violation message',
        );
        assert.ok(
          !v.message.includes(rcloneToken),
          'Rclone token must not appear in violation message',
        );
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('allows clean commits through the pre-commit hook', () => {
    const dir = makeTempGitRepo();
    const binDir = mkdtempSync(join(tmpdir(), 'smile-hook-bin-'));
    try {
      writeStubExecutable(binDir, 'shellcheck', 'process.exit(0);\n');
      writeStubExecutable(binDir, 'ruff', 'process.exit(0);\n');

      writeFileSync(join(dir, 'clean.sh'), '#!/usr/bin/env bash\necho "hello"\n');
      writeFileSync(join(dir, 'clean.py'), 'def ok():\n    return 42\n');
      execFileSync('git', ['add', 'clean.sh', 'clean.py'], { cwd: dir, stdio: 'pipe' });

      const commit = spawnSync('git', ['commit', '-m', 'clean commit'], {
        cwd: dir,
        encoding: 'utf8',
        env: envWithPrependedPath(binDir),
      });
      assert.equal(commit.status, 0, commit.stderr);
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(binDir, { recursive: true, force: true });
    }
  });

  it('blocks staged shell and Python files with ShellCheck and Ruff lint errors', () => {
    const dir = makeTempGitRepo();
    const binDir = mkdtempSync(join(tmpdir(), 'smile-hook-lint-bin-'));
    try {
      writeStubExecutable(
        binDir,
        'shellcheck',
        [
          "import { readFileSync } from 'node:fs';",
          'for (const file of process.argv.slice(2)) {',
          "  const src = readFileSync(file, 'utf8');",
          '  if (src.includes("echo $FOO")) {',
          '    console.log(`${file}:3:6: warning: Double quote to prevent globbing and word splitting. [SC2086]`);',
          '    process.exit(1);',
          '  }',
          '}',
          'process.exit(0);',
        ].join('\n'),
      );
      writeStubExecutable(
        binDir,
        'ruff',
        [
          "import { readFileSync } from 'node:fs';",
          'const files = process.argv.slice(2).filter((arg) => arg !== "check");',
          'for (const file of files) {',
          "  const src = readFileSync(file, 'utf8');",
          '  if (src.includes("import os")) {',
          '    console.log(`${file}:1:8: F401 [*] \\`os\\` imported but unused`);',
          '    process.exit(1);',
          '  }',
          '}',
          'process.exit(0);',
        ].join('\n'),
      );

      writeFileSync(join(dir, 'warn.sh'), '#!/usr/bin/env bash\nFOO="bar"\necho $FOO\n');
      execFileSync('git', ['add', 'warn.sh'], { cwd: dir, stdio: 'pipe' });

      const shCommit = spawnSync('git', ['commit', '-m', 'shellcheck warning'], {
        cwd: dir,
        encoding: 'utf8',
        env: envWithPrependedPath(binDir),
      });
      assert.notEqual(shCommit.status, 0);
      const shOut = `${shCommit.stdout}\n${shCommit.stderr}`;
      assert.match(shOut, /QUALITY:shellcheck/);
      assert.match(shOut, /SC2086/);

      execFileSync('git', ['reset', '--hard', 'HEAD'], { cwd: dir, stdio: 'pipe' });

      writeFileSync(join(dir, 'unused.py'), 'import os\n\ndef ok():\n    return 1\n');
      execFileSync('git', ['add', 'unused.py'], { cwd: dir, stdio: 'pipe' });

      const pyCommit = spawnSync('git', ['commit', '-m', 'ruff violation'], {
        cwd: dir,
        encoding: 'utf8',
        env: envWithPrependedPath(binDir),
      });
      assert.notEqual(pyCommit.status, 0);
      const pyOut = `${pyCommit.stdout}\n${pyCommit.stderr}`;
      assert.match(pyOut, /QUALITY:python-ruff/);
      assert.match(pyOut, /F401/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(binDir, { recursive: true, force: true });
    }
  });
});

describe('script linter quality guards (ShellCheck and Ruff)', () => {
  it('resolveRuffCommand prefers local ruff on PATH over pipx', () => {
    const binDir = mkdtempSync(join(tmpdir(), 'smile-ruff-resolve-'));
    try {
      const ruffPath = writeStubExecutable(binDir, 'ruff', 'process.exit(0);\n');
      writeStubExecutable(binDir, 'pipx', 'process.exit(0);\n');

      const resolved = resolveRuffCommand({ env: { PATH: binDir } });
      assert.ok(resolved);
      assert.equal(resolved.viaPipx, false);
      assert.equal(resolved.command.toLowerCase(), ruffPath.toLowerCase());
      assert.deepEqual(resolved.prefixArgs, ['check']);
    } finally {
      rmSync(binDir, { recursive: true, force: true });
    }
  });

  it('resolveRuffCommand falls back to pipx run --spec ruff==0.17.6 ruff check when ruff is absent', () => {
    const binDir = mkdtempSync(join(tmpdir(), 'smile-pipx-resolve-'));
    try {
      const pipxPath = writeStubExecutable(binDir, 'pipx', 'process.exit(0);\n');

      const resolved = resolveRuffCommand({ env: { PATH: binDir } });
      assert.ok(resolved);
      assert.equal(resolved.viaPipx, true);
      assert.equal(resolved.command.toLowerCase(), pipxPath.toLowerCase());
      assert.deepEqual(resolved.prefixArgs, ['run', '--spec', RUFF_PIPX_SPEC, 'ruff', 'check']);
    } finally {
      rmSync(binDir, { recursive: true, force: true });
    }
  });

  it('resolveRuffCommand returns null when neither ruff nor pipx is on PATH', () => {
    const emptyDir = mkdtempSync(join(tmpdir(), 'smile-empty-bin-'));
    try {
      assert.equal(resolveBinaryOnPath('ruff', { env: { PATH: emptyDir } }), null);
      assert.equal(resolveRuffCommand({ env: { PATH: emptyDir } }), null);
    } finally {
      rmSync(emptyDir, { recursive: true, force: true });
    }
  });

  it('invokes pipx fallback for staged .py files when ruff is absent and passes clean scripts', () => {
    const dir = mkdtempSync(join(tmpdir(), 'smile-script-guard-'));
    try {
      writeFileSync(join(dir, 'clean.sh'), '#!/usr/bin/env bash\necho "ok"\n');
      writeFileSync(join(dir, 'clean.py'), 'def ok():\n    return 1\n');

      const calls = [];
      const failures = runQualityChecks(['clean.sh', 'clean.py'], dir, {
        resolveBinary: (name) => {
          if (name === 'shellcheck') return '/fake/bin/shellcheck';
          if (name === 'pipx') return '/fake/bin/pipx';
          return null;
        },
        execFn: (cmd, args, opts) => {
          calls.push({ cmd, args, cwd: opts?.cwd });
          return '';
        },
      });

      assert.deepEqual(failures, []);
      assert.deepEqual(
        calls.filter((c) => c.cmd === '/fake/bin/shellcheck' || c.cmd === '/fake/bin/pipx'),
        [
          { cmd: '/fake/bin/shellcheck', args: ['clean.sh'], cwd: dir },
          {
            cmd: '/fake/bin/pipx',
            args: ['run', '--spec', RUFF_PIPX_SPEC, 'ruff', 'check', 'clean.py'],
            cwd: dir,
          },
        ],
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails closed with actionable install hints when shellcheck or ruff/pipx are missing', () => {
    const dir = mkdtempSync(join(tmpdir(), 'smile-missing-linters-'));
    const emptyDir = mkdtempSync(join(tmpdir(), 'smile-empty-path-'));
    try {
      writeFileSync(join(dir, 'clean.sh'), '#!/usr/bin/env bash\necho "ok"\n');
      writeFileSync(join(dir, 'clean.py'), 'def ok():\n    return 1\n');

      const failures = runQualityChecks(['clean.sh', 'clean.py'], dir, {
        env: { PATH: emptyDir },
      });

      assert.equal(failures.length, 2);

      const shFailure = failures.find((f) => f.check === 'shellcheck');
      assert.ok(shFailure, 'Expected shellcheck failure');
      assert.equal(shFailure.file, 'clean.sh');
      assert.match(shFailure.message, /shellcheck/i);
      assert.match(shFailure.message, /install/i);

      const pyFailure = failures.find((f) => f.check === 'python-ruff');
      assert.ok(pyFailure, 'Expected python-ruff failure');
      assert.equal(pyFailure.file, 'clean.py');
      assert.match(pyFailure.message, /ruff/i);
      assert.match(pyFailure.message, /pipx/i);
      assert.match(pyFailure.message, /install/i);
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(emptyDir, { recursive: true, force: true });
    }
  });

  it('reports full diagnostic output on ShellCheck and Ruff linter failures', () => {
    const dir = mkdtempSync(join(tmpdir(), 'smile-linter-diag-'));
    try {
      writeFileSync(join(dir, 'warn.sh'), '#!/usr/bin/env bash\nFOO=bar\necho $FOO\n');
      writeFileSync(join(dir, 'unused.py'), 'import os\n');

      const failures = runQualityChecks(['warn.sh', 'unused.py'], dir, {
        resolveBinary: (name) => `/fake/bin/${name}`,
        execFn: (cmd) => {
          if (cmd === '/fake/bin/shellcheck') {
            const err = new Error('shellcheck failed');
            err.stdout = 'In warn.sh line 3:\necho $FOO\n     ^--^ SC2086 (info): Double quote.';
            throw err;
          }
          if (cmd === '/fake/bin/ruff') {
            const err = new Error('ruff failed');
            err.stdout = 'unused.py:1:8: F401 [*] `os` imported but unused';
            throw err;
          }
          return '';
        },
      });

      assert.equal(failures.length, 2);
      assert.equal(failures[0].check, 'shellcheck');
      assert.match(failures[0].message, /SC2086/);
      assert.equal(failures[1].check, 'python-ruff');
      assert.match(failures[1].message, /F401/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('skips ShellCheck and Ruff completely when no .sh or .py files are staged', () => {
    const dir = mkdtempSync(join(tmpdir(), 'smile-non-script-'));
    try {
      writeFileSync(join(dir, 'README.md'), '# Hello\n');
      const failures = runQualityChecks(['README.md'], dir, {
        resolveBinary: () => {
          throw new Error('resolveBinary should not be called for non-script files');
        },
      });
      assert.deepEqual(failures, []);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('client accessibility lint quality guard', () => {
  const REAL_LINT_A11Y = join(REPO_ROOT, 'client', 'scripts', 'lint-a11y.mjs');
  const REPO_NODE_MODULES = join(REPO_ROOT, 'node_modules');

  function makeTempClientWorkspace({ withNodeModules }) {
    const dir = mkdtempSync(join(tmpdir(), 'smile-a11y-guard-test-'));
    mkdirSync(join(dir, 'client', 'scripts'), { recursive: true });
    mkdirSync(join(dir, 'client', 'src'), { recursive: true });

    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ name: 'tmp-smile', private: true, workspaces: ['client'] }, null, 2),
    );
    writeFileSync(
      join(dir, 'client', 'package.json'),
      JSON.stringify(
        {
          name: 'tmp-smile-client',
          private: true,
          type: 'module',
          scripts: {
            'lint:a11y': 'node scripts/lint-a11y.mjs',
            typecheck: 'node -e ""',
          },
        },
        null,
        2,
      ),
    );

    if (withNodeModules && existsSync(REPO_NODE_MODULES)) {
      symlinkSync(REPO_NODE_MODULES, join(dir, 'node_modules'), 'junction');
      copyFileSync(REAL_LINT_A11Y, join(dir, 'client', 'scripts', 'lint-a11y.mjs'));
    } else {
      if (withNodeModules) {
        mkdirSync(join(dir, 'node_modules'), { recursive: true });
      }
      writeFileSync(
        join(dir, 'client', 'scripts', 'lint-a11y.mjs'),
        [
          "import { readFileSync } from 'node:fs';",
          "const src = readFileSync(new URL('../src/Fixture.tsx', import.meta.url), 'utf8');",
          "if (!src.includes('aria-label')) {",
          "  console.error('lint:a11y violation: unlabeled input');",
          '  process.exit(1);',
          '}',
          "console.log('lint:a11y — clean.');",
        ].join('\n'),
      );
    }

    return dir;
  }

  it('skips client-lint-a11y cleanly when node_modules is absent', () => {
    const dir = makeTempClientWorkspace({ withNodeModules: false });
    try {
      writeFileSync(
        join(dir, 'client', 'src', 'Fixture.tsx'),
        'export function Fixture() {\n  return <input type="text" />;\n}\n',
      );
      const failures = runQualityChecks(['client/src/Fixture.tsx'], dir);
      assert.deepEqual(failures, []);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('blocks staged client accessibility violations when node_modules is present and passes once fixed', () => {
    const dir = makeTempClientWorkspace({ withNodeModules: true });
    try {
      const fixturePath = join(dir, 'client', 'src', 'Fixture.tsx');
      writeFileSync(
        fixturePath,
        'export function Fixture() {\n  return <input type="text" />;\n}\n',
      );

      const failures = runQualityChecks(['client/src/Fixture.tsx'], dir);
      assert.equal(failures.length, 1);
      assert.equal(failures[0].check, 'client-lint-a11y');
      assert.equal(failures[0].file, 'client/');
      assert.ok(failures[0].message.length > 0);

      writeFileSync(
        fixturePath,
        'export function Fixture() {\n  return <input type="text" aria-label="Search" />;\n}\n',
      );
      const cleanFailures = runQualityChecks(['client/src/Fixture.tsx'], dir);
      assert.deepEqual(cleanFailures, []);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('biome node: import protocol quality guard', () => {
  const REPO_NODE_MODULES = join(REPO_ROOT, 'node_modules');
  const BIOME_BIN_NAME = process.platform === 'win32' ? 'biome.cmd' : 'biome';

  function makeTempBiomeWorkspace({ mode }) {
    const dir = mkdtempSync(join(tmpdir(), 'smile-biome-guard-test-'));
    mkdirSync(join(dir, 'scripts'), { recursive: true });

    if (mode === 'partial') {
      mkdirSync(join(dir, 'node_modules'), { recursive: true });
    } else if (mode === 'installed') {
      const repoBiomeBin = join(REPO_NODE_MODULES, '.bin', BIOME_BIN_NAME);
      if (existsSync(repoBiomeBin)) {
        symlinkSync(REPO_NODE_MODULES, join(dir, 'node_modules'), 'junction');
        writeFileSync(
          join(dir, 'biome.json'),
          JSON.stringify(
            {
              linter: {
                enabled: true,
                rules: {
                  style: {
                    useNodejsImportProtocol: 'error',
                  },
                },
              },
            },
            null,
            2,
          ),
        );
      } else {
        const binDir = join(dir, 'node_modules', '.bin');
        mkdirSync(binDir, { recursive: true });
        writeFileSync(
          join(dir, 'stub-biome.mjs'),
          [
            "import { readFileSync } from 'node:fs';",
            'const args = process.argv.slice(2);',
            "const files = args.slice(args[0] === 'lint' ? 1 : 0).filter((arg) => !arg.startsWith('-'));",
            'for (const file of files) {',
            "  const src = readFileSync(file, 'utf8');",
            '  if (/from\\s+[\'"]fs[\'"]/.test(src)) {',
            "    console.error(file + ': use node:fs instead of fs');",
            '    process.exit(1);',
            '  }',
            '}',
          ].join('\n'),
        );
        if (process.platform === 'win32') {
          writeFileSync(
            join(binDir, 'biome.cmd'),
            '@echo off\r\nnode "%~dp0..\\..\\stub-biome.mjs" %*\r\n',
          );
        } else {
          const stubBin = join(binDir, 'biome');
          writeFileSync(
            stubBin,
            '#!/bin/sh\nexec node "$(dirname "$0")/../../stub-biome.mjs" "$@"\n',
          );
          chmodSync(stubBin, 0o755);
        }
      }
    }

    return dir;
  }

  it('skips biome-nodejs-import-protocol cleanly when node_modules exists without Biome', () => {
    const dir = makeTempBiomeWorkspace({ mode: 'partial' });
    try {
      writeFileSync(
        join(dir, 'scripts', 'sample.mjs'),
        "import { existsSync } from 'fs';\nexport const ok = existsSync('.');\n",
      );
      const failures = runQualityChecks(['scripts/sample.mjs'], dir);
      assert.deepEqual(failures, []);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('blocks bare Node.js built-in imports when Biome is installed and passes once fixed', () => {
    const dir = makeTempBiomeWorkspace({ mode: 'installed' });
    try {
      const samplePath = join(dir, 'scripts', 'sample.mjs');
      writeFileSync(
        samplePath,
        "import { existsSync } from 'fs';\nexport const ok = existsSync('.');\n",
      );

      const failures = runQualityChecks(['scripts/sample.mjs'], dir);
      assert.equal(failures.length, 1);
      assert.equal(failures[0].check, 'biome-import-rules');
      assert.equal(failures[0].file, 'scripts/sample.mjs');
      assert.ok(failures[0].message.length > 0);

      writeFileSync(
        samplePath,
        "import { existsSync } from 'node:fs';\nexport const ok = existsSync('.');\n",
      );
      const cleanFailures = runQualityChecks(['scripts/sample.mjs'], dir);
      assert.deepEqual(cleanFailures, []);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
