#!/usr/bin/env python3
"""Unit tests for scripts/deploy.py hardening (SHA-256 verification and npm ci)."""
import hashlib
import io
import os
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import MagicMock, patch

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..')))
import deploy


class TestDeployHardening(unittest.TestCase):
    def test_sha256_file_streams_and_matches_hashlib(self):
        # Larger than the default 64 KiB chunk size to exercise streaming reads.
        payload = (b'smile-release-archive-chunk-' * 5000) + b'tail'
        expected = hashlib.sha256(payload).hexdigest()
        with tempfile.NamedTemporaryFile(delete=False) as tmp:
            tmp.write(payload)
            tmp_path = tmp.name
        try:
            digest = deploy.sha256_file(tmp_path)
            self.assertEqual(digest, expected)
            self.assertRegex(digest, r'^[0-9a-f]{64}$')
            self.assertEqual(deploy.sha256_file(tmp_path, chunk_size=1024), expected)
        finally:
            os.remove(tmp_path)

    def test_sha256_file_detects_tampered_archive(self):
        with tempfile.NamedTemporaryFile(suffix='.tar.gz', delete=False) as tmp:
            tmp_path = tmp.name
        try:
            with tarfile.open(tmp_path, 'w:gz') as tar:
                data = b'original-content'
                info = tarfile.TarInfo('VERSION')
                info.size = len(data)
                tar.addfile(info, io.BytesIO(data))
            original_digest = deploy.sha256_file(tmp_path)

            with open(tmp_path, 'ab') as f:
                f.write(b'\x00')
            tampered_digest = deploy.sha256_file(tmp_path)
            self.assertNotEqual(tampered_digest, original_digest)
        finally:
            os.remove(tmp_path)

    def test_npm_sh_uses_npm_ci_omit_dev(self):
        rendered = deploy.render(deploy.NPM_SH, STAMP='20261209-120000')
        self.assertIn('npm ci --omit=dev --ignore-scripts --no-fund --no-audit', rendered)
        self.assertNotIn('npm install', rendered)
        proc = subprocess.run(['bash', '-n'], input=rendered, text=True, capture_output=True, check=False)
        self.assertEqual(proc.returncode, 0, proc.stderr)

    def test_extract_sh_verifies_sha256_before_tar(self):
        fake_sha = 'a' * 64
        rendered = deploy.render(deploy.EXTRACT_SH, STAMP='20261209-120000', SHA256=fake_sha)
        self.assertNotIn('/tmp/smile_update-', rendered)
        self.assertIn('STAGE=/opt/smile-releases/.stage-$STAMP', rendered)
        self.assertIn('TARBALL=$STAGE/bundle.tar.gz', rendered)
        self.assertIn(fake_sha, rendered)
        self.assertIn('sha256sum -c', rendered)
        sha_idx = rendered.index('sha256sum -c')
        tar_idx = rendered.index('tar -xzf "$TARBALL"')
        self.assertLess(sha_idx, tar_idx, 'sha256sum check must run before tar -xzf')
        proc = subprocess.run(['bash', '-n'], input=rendered, text=True, capture_output=True, check=False)
        self.assertEqual(proc.returncode, 0, proc.stderr)

    def test_extract_sh_rejects_tampered_tarball_and_cleans_up(self):
        stamp = '20261209-120001'
        with tempfile.TemporaryDirectory() as tmpdir:
            releases_dir = os.path.join(tmpdir, 'releases')
            shared_dir = os.path.join(tmpdir, 'shared')
            stage_dir = os.path.join(releases_dir, f'.stage-{stamp}')
            os.makedirs(releases_dir)
            os.makedirs(shared_dir)
            os.makedirs(stage_dir, mode=0o700)
            tarball = os.path.join(stage_dir, 'bundle.tar.gz')

            with tarfile.open(tarball, 'w:gz') as tar:
                data = b'version=1\n'
                info = tarfile.TarInfo('VERSION')
                info.size = len(data)
                tar.addfile(info, io.BytesIO(data))

            expected_sha = deploy.sha256_file(tarball)
            # Tamper with the tarball after computing its expected checksum.
            with open(tarball, 'ab') as f:
                f.write(b'corrupted')

            script = deploy.render(deploy.EXTRACT_SH, STAMP=stamp, SHA256=expected_sha)
            self.assertNotIn('/tmp/smile_update-', script)
            script = script.replace('/opt/smile-releases', releases_dir)
            script = script.replace('/opt/smile-shared', shared_dir)

            proc = subprocess.run(['bash', '-c', script], text=True, capture_output=True, check=False)
            self.assertNotEqual(proc.returncode, 0)
            self.assertFalse(os.path.exists(tarball), 'corrupted tarball must be removed')
            self.assertFalse(os.path.exists(stage_dir), 'container staging directory must be removed on checksum failure')
            self.assertFalse(
                os.path.exists(os.path.join(releases_dir, f'.incoming-{stamp}')),
                'incoming extraction directory must be removed on checksum failure',
            )
            self.assertFalse(
                os.path.exists(os.path.join(releases_dir, stamp)),
                'release directory must not be created on checksum failure',
            )

    def test_extract_sh_extracts_from_stage_dir_and_removes_stage_before_release(self):
        stamp = '20261209-120004'
        with tempfile.TemporaryDirectory() as tmpdir:
            releases_dir = os.path.join(tmpdir, 'releases')
            shared_dir = os.path.join(tmpdir, 'shared')
            stage_dir = os.path.join(releases_dir, f'.stage-{stamp}')
            os.makedirs(releases_dir)
            os.makedirs(shared_dir)
            os.makedirs(stage_dir, mode=0o700)
            with open(os.path.join(shared_dir, '.env'), 'w', encoding='utf-8') as f:
                f.write('NODE_ENV=production\n')

            tarball = os.path.join(stage_dir, 'bundle.tar.gz')
            with tarfile.open(tarball, 'w:gz') as tar:
                for name in deploy.REQUIRED_IN_BUNDLE:
                    data = f'content-for-{name}\n'.encode()
                    info = tarfile.TarInfo(name)
                    info.size = len(data)
                    tar.addfile(info, io.BytesIO(data))

            expected_sha = deploy.sha256_file(tarball)
            script = deploy.render(deploy.EXTRACT_SH, STAMP=stamp, SHA256=expected_sha)
            script = script.replace('/opt/smile-releases', releases_dir)
            script = script.replace('/opt/smile-shared', shared_dir)

            proc = subprocess.run(['bash', '-c', script], text=True, capture_output=True, check=False)
            self.assertEqual(proc.returncode, 0, proc.stderr)
            release_dir = os.path.join(releases_dir, stamp)
            self.assertTrue(os.path.isdir(release_dir))
            self.assertFalse(os.path.exists(stage_dir), 'staging directory must be removed after extraction')
            self.assertFalse(os.path.exists(os.path.join(release_dir, 'bundle.tar.gz')))
            self.assertEqual(os.readlink(os.path.join(release_dir, '.env')), os.path.join(shared_dir, '.env'))

    def test_host_checksum_mismatch_aborts_before_pct_push(self):
        stamp = '20261209-120002'
        fake_sha = 'b' * 64
        host_stage_dir = '/tmp/smile-deploy.Ab12Cd'
        host_tarball = f'{host_stage_dir}/bundle.tar.gz'
        host_commands = []
        ex_commands = []

        mock_remote = MagicMock()
        mock_remote.ssh = MagicMock()
        mock_sftp = MagicMock()
        mock_remote.ssh.open_sftp.return_value = mock_sftp

        def fake_host(cmd, timeout=300, label=None, check=True):
            host_commands.append((cmd, label))
            if 'mktemp -d /tmp/smile-deploy.XXXXXX' in cmd:
                return 0, f'{host_stage_dir}\n', ''
            if 'sha256sum -c' in cmd:
                raise deploy.DeployError('2a. verify bundle sha256 on Proxmox host failed (exit 1)')
            return 0, '', ''

        def fake_ex(script, timeout=300, label=None, check=True):
            ex_commands.append((script, label))
            return 0, '0\n', ''

        mock_remote.host.side_effect = fake_host
        mock_remote.ex.side_effect = fake_ex

        with patch.object(deploy, 'Remote', return_value=mock_remote), self.assertRaises(deploy.DeployError) as cm:
            deploy.deploy('/tmp/fake.tar.gz', stamp, 'deadbeef', 'main', False, fake_sha)

        self.assertIn('verify bundle sha256 on Proxmox host', str(cm.exception))
        cmds = [cmd for cmd, _ in host_commands]
        self.assertTrue(
            any('mktemp -d /tmp/smile-deploy.XXXXXX' in cmd and 'chmod 700' in cmd for cmd in cmds),
            'host staging directory must be created with mktemp -d and chmod 700',
        )
        mock_sftp.put.assert_called_once_with('/tmp/fake.tar.gz', host_tarball)
        self.assertTrue(any('sha256sum -c' in cmd and host_tarball in cmd for cmd in cmds))
        self.assertFalse(any('/tmp/smile_update-' in cmd for cmd in cmds))
        self.assertFalse(any('/tmp/smile_update-' in script for script, _ in ex_commands))
        self.assertFalse(any(cmd.startswith('pct push ') for cmd in cmds))
        self.assertFalse(any('install -d -m 0700' in cmd for cmd in cmds))
        self.assertFalse(any(label and 'extract' in label for _, label in ex_commands))
        self.assertFalse(any(label and 'switch' in label for _, label in ex_commands))
        # Cleanup removes the 0700 host staging directory and releases the lock.
        self.assertIn(f'rm -rf -- {host_stage_dir}', cmds)
        self.assertIn(f'rmdir {deploy.RELEASES}/.deploy.lock', cmds)

    def test_package_lock_in_tracked_and_required_bundle(self):
        self.assertIn('package-lock.json', deploy.BUNDLE_TRACKED)
        self.assertIn('package-lock.json', deploy.REQUIRED_IN_BUNDLE)

    def test_backup_sh_uses_hyphenated_dump_name(self):
        rendered = deploy.render(deploy.BACKUP_SH, STAMP='20261209-120000')
        self.assertIn('f=/var/backups/smile/smile_db-$STAMP.dump', rendered)
        self.assertNotIn('smile_db_$STAMP.dump', rendered)
        proc = subprocess.run(['bash', '-n'], input=rendered, text=True, capture_output=True, check=False)
        self.assertEqual(proc.returncode, 0, proc.stderr)

    def test_prune_backups_sh_prunes_hyphenated_and_keeps_scheduled_dumps(self):
        proc_syntax = subprocess.run(
            ['bash', '-n'], input=deploy.PRUNE_BACKUPS_SH, text=True, capture_output=True, check=False
        )
        self.assertEqual(proc_syntax.returncode, 0, proc_syntax.stderr)

        with tempfile.TemporaryDirectory() as tmpdir:
            base_mtime = 1700000000
            deploy_dumps = []
            for idx in range(12):
                name = f'smile_db-20261209-1200{idx:02d}.dump'
                path = os.path.join(tmpdir, name)
                with open(path, 'wb') as f:
                    f.write(b'dump')
                mtime = base_mtime + idx * 60
                os.utime(path, (mtime, mtime))
                deploy_dumps.append(name)

            scheduled_dumps = [
                'smile_db_2026-12-09_1200.dump',
                'smile_db_2026-12-09_1210.dump',
            ]
            for idx, name in enumerate(scheduled_dumps):
                path = os.path.join(tmpdir, name)
                with open(path, 'wb') as f:
                    f.write(b'scheduled')
                mtime = base_mtime - (idx + 1) * 600
                os.utime(path, (mtime, mtime))

            safety_dump = 'pre-restore-safety-20261209-120000.dump'
            safety_path = os.path.join(tmpdir, safety_dump)
            with open(safety_path, 'wb') as f:
                f.write(b'safety')
            os.utime(safety_path, (base_mtime - 3600, base_mtime - 3600))

            script = deploy.PRUNE_BACKUPS_SH.replace('/var/backups/smile', tmpdir)
            proc = subprocess.run(['bash', '-c', script], text=True, capture_output=True, check=False)
            self.assertEqual(proc.returncode, 0, proc.stderr)

            remaining = set(os.listdir(tmpdir))
            for old_name in deploy_dumps[:2]:
                self.assertNotIn(old_name, remaining, f'expected {old_name} to be pruned')
            for kept_name in deploy_dumps[2:]:
                self.assertIn(kept_name, remaining, f'expected {kept_name} to be kept')
            for sched_name in scheduled_dumps:
                self.assertIn(sched_name, remaining, f'scheduled backup {sched_name} must not be pruned')
            self.assertIn(safety_dump, remaining, 'pre-restore safety dump must not be pruned')

    def test_deploy_finally_cleans_up_incoming_dir_inside_container(self):
        stamp = '20261209-120003'
        fake_sha = 'c' * 64
        host_stage_dir = '/tmp/smile-deploy.Xy98Zw'
        host_tarball = f'{host_stage_dir}/bundle.tar.gz'
        container_stage_dir = f'{deploy.RELEASES}/.stage-{stamp}'
        container_tarball = f'{container_stage_dir}/bundle.tar.gz'
        host_commands = []
        ex_commands = []

        mock_remote = MagicMock()
        mock_remote.ssh = MagicMock()
        mock_sftp = MagicMock()
        mock_remote.ssh.open_sftp.return_value = mock_sftp

        def fake_host(cmd, timeout=300, label=None, check=True):
            host_commands.append((cmd, label))
            if 'mktemp -d /tmp/smile-deploy.XXXXXX' in cmd:
                return 0, f'{host_stage_dir}\n', ''
            return 0, '', ''

        def fake_ex(script, timeout=300, label=None, check=True):
            ex_commands.append((script, label))
            if label and 'extract' in label:
                raise deploy.DeployError('3. extract bundle failed (exit 1)')
            return 0, '0\n', ''

        mock_remote.host.side_effect = fake_host
        mock_remote.ex.side_effect = fake_ex

        with (
            patch.object(deploy, 'Remote', return_value=mock_remote),
            self.assertRaises(deploy.DeployError),
        ):
            deploy.deploy('/tmp/fake.tar.gz', stamp, 'deadbeef', 'main', False, fake_sha)

        cmds = [cmd for cmd, _ in host_commands]
        expected_stage_create = (
            f'pct exec {deploy.CID} -- install -d -m 0700 -o root -g root {container_stage_dir}'
        )
        expected_pct_push = f'pct push {deploy.CID} {host_tarball} {container_tarball}'
        expected_container_stage_cleanup = f'pct exec {deploy.CID} -- rm -rf {container_stage_dir}'
        expected_container_cleanup = (
            f'pct exec {deploy.CID} -- rm -rf {deploy.RELEASES}/.incoming-{stamp}'
        )
        bare_host_cleanup = f'rm -rf {deploy.RELEASES}/.incoming-{stamp}'

        self.assertIn(expected_stage_create, cmds)
        self.assertIn(expected_pct_push, cmds)
        self.assertLess(
            cmds.index(expected_stage_create),
            cmds.index(expected_pct_push),
            '0700 container staging dir must be created before pct push',
        )
        self.assertIn(expected_container_stage_cleanup, cmds)
        self.assertIn(expected_container_cleanup, cmds)
        self.assertNotIn(bare_host_cleanup, cmds)
        self.assertIn(f'rm -rf -- {host_stage_dir}', cmds)
        self.assertIn(f'rmdir {deploy.RELEASES}/.deploy.lock', cmds)
        self.assertFalse(any('/tmp/smile_update-' in cmd for cmd in cmds))
        self.assertFalse(any('/tmp/smile_update-' in script for script, _ in ex_commands))

    def test_deploy_skips_host_stage_cleanup_when_failing_before_mktemp(self):
        stamp = '20261209-120005'
        fake_sha = 'd' * 64
        host_commands = []

        mock_remote = MagicMock()
        mock_remote.ssh = MagicMock()

        def fake_host(cmd, timeout=300, label=None, check=True):
            host_commands.append((cmd, label))
            if '.deploy.lock' in cmd:
                return 1, '', 'File exists'
            return 0, '', ''

        mock_remote.host.side_effect = fake_host
        mock_remote.ex.return_value = (0, '', '')

        with patch.object(deploy, 'Remote', return_value=mock_remote), self.assertRaises(deploy.DeployError):
            deploy.deploy('/tmp/fake.tar.gz', stamp, 'deadbeef', 'main', False, fake_sha)

        cmds = [cmd for cmd, _ in host_commands]
        self.assertFalse(any('/tmp/smile-deploy.' in cmd for cmd in cmds))
        self.assertFalse(any(f'{deploy.RELEASES}/.stage-{stamp}' in cmd for cmd in cmds))
        self.assertFalse(any('/tmp/smile_update-' in cmd for cmd in cmds))

    def test_timers_sh_creates_backup_env_with_mode_0600_from_first_byte(self):
        proc_syntax = subprocess.run(
            ['bash', '-n'],
            input=deploy.TIMERS_SH,
            text=True,
            capture_output=True,
            check=False,
        )
        self.assertEqual(proc_syntax.returncode, 0, proc_syntax.stderr)

        real_chmod = shutil.which('chmod')
        self.assertIsNotNone(real_chmod, 'chmod binary must be available on PATH')

        with tempfile.TemporaryDirectory() as tmpdir:
            etc_smile = os.path.join(tmpdir, 'etc', 'smile')
            backup_env = os.path.join(etc_smile, 'backup.env')
            shared_dir = os.path.join(tmpdir, 'opt', 'smile-shared')
            systemd_src = os.path.join(tmpdir, 'opt', 'smile', 'scripts', 'systemd')
            systemd_dst = os.path.join(tmpdir, 'etc', 'systemd', 'system')
            stub_bin = os.path.join(tmpdir, 'bin')
            hook_log = os.path.join(tmpdir, 'hook-modes.log')

            for directory in (shared_dir, systemd_src, systemd_dst, stub_bin):
                os.makedirs(directory, exist_ok=True)

            with open(os.path.join(shared_dir, '.env'), 'w', encoding='utf-8') as f:
                f.write('DATABASE_URL="postgres://smile_test:password@127.0.0.1:5432/smile_db_test"\n')

            for unit in ('smile-m365-backup', 'smile-restore-drill', 'smile-independent-backup'):
                for suffix in ('.service', '.timer'):
                    with open(os.path.join(systemd_src, f'{unit}{suffix}'), 'w', encoding='utf-8') as f:
                        f.write('[Unit]\nDescription=test\n')

            chown_stub = os.path.join(stub_bin, 'chown')
            with open(chown_stub, 'w', encoding='utf-8') as f:
                f.write(
                    '#!/usr/bin/env bash\n'
                    'set -euo pipefail\n'
                    'for arg in "$@"; do\n'
                    f'  if [ "$arg" = "{backup_env}" ]; then\n'
                    f'    mode=$(stat -c "%a" "{backup_env}")\n'
                    f'    echo "chown:$mode" >> "{hook_log}"\n'
                    '  fi\n'
                    'done\n'
                    'exit 0\n'
                )
            os.chmod(chown_stub, 0o755)

            chmod_stub = os.path.join(stub_bin, 'chmod')
            with open(chmod_stub, 'w', encoding='utf-8') as f:
                f.write(
                    '#!/usr/bin/env bash\n'
                    'set -euo pipefail\n'
                    'for arg in "$@"; do\n'
                    f'  if [ "$arg" = "{backup_env}" ]; then\n'
                    f'    mode=$(stat -c "%a" "{backup_env}")\n'
                    f'    echo "chmod:$mode" >> "{hook_log}"\n'
                    '  fi\n'
                    'done\n'
                    f'exec "{real_chmod}" "$@"\n'
                )
            os.chmod(chmod_stub, 0o755)

            for noop_cmd in ('systemctl', 'sudo'):
                stub_path = os.path.join(stub_bin, noop_cmd)
                with open(stub_path, 'w', encoding='utf-8') as f:
                    f.write('#!/usr/bin/env bash\nexit 0\n')
                os.chmod(stub_path, 0o755)

            script = deploy.TIMERS_SH
            script = script.replace('/opt/smile-shared', shared_dir)
            script = script.replace('/opt/smile/', os.path.join(tmpdir, 'opt', 'smile') + '/')
            script = script.replace('/etc/systemd/system', systemd_dst)
            script = script.replace('/etc/smile', etc_smile)
            script = script.replace('/var/backups/smile', os.path.join(tmpdir, 'var', 'backups', 'smile'))

            env = os.environ.copy()
            env['PATH'] = f"{stub_bin}:{env.get('PATH', '')}"

            proc = subprocess.run(
                ['bash', '-c', f'umask 022\n{script}'],
                text=True,
                capture_output=True,
                env=env,
                check=False,
            )
            self.assertEqual(proc.returncode, 0, f'stdout={proc.stdout}\nstderr={proc.stderr}')

            self.assertTrue(os.path.exists(backup_env), 'backup.env must be created')
            final_mode = stat.S_IMODE(os.stat(backup_env).st_mode)
            self.assertEqual(final_mode, 0o600)

            with open(backup_env, encoding='utf-8') as f:
                env_contents = f.read()
            self.assertIn('DATABASE_URL="postgres://smile_test:password@127.0.0.1:5432/smile_db_test"', env_contents)
            self.assertIn('BACKUP_ENCRYPTION_PASSPHRASE="', env_contents)

            with open(hook_log, encoding='utf-8') as f:
                recorded = [line.strip() for line in f if line.strip()]

            self.assertEqual(recorded, ['chown:600', 'chmod:600'])
            for entry in recorded:
                _, mode_str = entry.split(':', 1)
                self.assertEqual(
                    int(mode_str, 8) & 0o077,
                    0,
                    f'backup.env had group/other bits set before {entry}',
                )


if __name__ == '__main__':
    unittest.main()
