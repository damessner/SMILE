#!/usr/bin/env python3
"""
Unit tests for scripts/capture_guide_assets.py.

Uses local SSH, psycopg2, and Playwright stubs so the suite runs offline
without touching any remote Proxmox host or live database.
"""
import base64
import hashlib
import hmac
import io
import json
import os
import re
import shlex
import sys
import tempfile
import types
import unittest
from contextlib import redirect_stderr, redirect_stdout
from unittest.mock import MagicMock, patch

SCRIPTS_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
if SCRIPTS_DIR not in sys.path:
    sys.path.insert(0, SCRIPTS_DIR)

# Allow importing capture_guide_assets even when paramiko is not installed locally.
try:
    import paramiko  # noqa: F401
except ImportError:
    fake_paramiko = types.ModuleType('paramiko')
    fake_paramiko.SSHClient = MagicMock
    fake_paramiko.RejectPolicy = MagicMock
    fake_paramiko.AuthenticationException = type('AuthenticationException', (Exception,), {})
    sys.modules['paramiko'] = fake_paramiko

import capture_guide_assets as mod


def _decode_b64url_json(segment: str) -> dict:
    padding = '=' * (-len(segment) % 4)
    raw = base64.urlsafe_b64decode(segment + padding)
    return json.loads(raw.decode('utf-8'))


def _extract_remote_script(ssh_cmd: str) -> str:
    match = re.search(r'echo\s+([A-Za-z0-9+/=]+)\s*\|\s*base64 -d\s*\|\s*bash', ssh_cmd)
    if not match:
        raise AssertionError(f"Could not extract base64 script from SSH command: {ssh_cmd!r}")
    return base64.b64decode(match.group(1)).decode('utf-8')


def _extract_env_and_python(remote_bash_script: str) -> tuple[str, str]:
    username_line = None
    for line in remote_bash_script.splitlines():
        if line.startswith('export SMILE_CAPTURE_USERNAME='):
            username_line = line
            break
    py_idx = remote_bash_script.find('python3 -c ')
    if username_line is None or py_idx == -1:
        raise AssertionError(f"Unexpected remote bash script structure:\n{remote_bash_script}")

    _, raw_val = username_line.split('=', 1)
    exported_username = shlex.split(raw_val)[0]
    py_tokens = shlex.split(remote_bash_script[py_idx:])
    if len(py_tokens) < 3 or py_tokens[0] != 'python3' or py_tokens[1] != '-c':
        raise AssertionError(f"Unexpected python3 -c invocation: {remote_bash_script[py_idx:]!r}")
    return exported_username, py_tokens[2]


def _run_remote_python_with_stub_db(
    python_source: str,
    exported_username: str,
    row,
    jwt_secret: str = 'test-secret-for-unit-tests-only-1234567890',
):
    db_queries = []
    commit_called = {'count': 0}

    class FakeCursor:
        def execute(self, sql, params=None):
            db_queries.append({'sql': sql, 'params': params})

        def fetchone(self):
            return row

        def close(self):
            pass

    class FakeConn:
        def cursor(self):
            return FakeCursor()

        def commit(self):
            commit_called['count'] += 1

        def close(self):
            pass

    fake_psycopg2 = types.ModuleType('psycopg2')
    fake_psycopg2.connect = lambda dsn: FakeConn()

    stdout_buf = io.StringIO()
    stderr_buf = io.StringIO()
    exit_code = 0

    env_patch = {
        'DATABASE_URL': 'postgres://stub:dummy@127.0.0.1:5432/stub',
        'JWT_SECRET': jwt_secret,
        'SMILE_CAPTURE_USERNAME': exported_username,
    }
    with (
        patch.dict(sys.modules, {'psycopg2': fake_psycopg2}),
        patch.dict(os.environ, env_patch),
        redirect_stdout(stdout_buf),
        redirect_stderr(stderr_buf),
    ):
        try:
            exec(compile(python_source, '<remote_token_python>', 'exec'), {})
        except SystemExit as exc:
            exit_code = exc.code if isinstance(exc.code, int) else 1

    return exit_code, stdout_buf.getvalue(), stderr_buf.getvalue(), db_queries, commit_called['count']


class FakeChannel:
    def __init__(self, exit_status: int):
        self._exit_status = exit_status

    def recv_exit_status(self) -> int:
        return self._exit_status


class FakeStream:
    def __init__(self, text: str, exit_status: int = 0):
        self._data = text.encode('utf-8')
        self.channel = FakeChannel(exit_status)

    def read(self) -> bytes:
        return self._data


class TestCaptureGuideAssets(unittest.TestCase):
    def test_get_real_token_rejects_injection_username_before_ssh(self):
        with patch.object(mod, 'connect_proxmox_ssh') as mock_ssh:
            with self.assertRaises(ValueError):
                mod.get_real_token("ofj')#INERT_CANARY")
            mock_ssh.assert_not_called()

    def test_build_remote_token_script_does_not_interpolate_username_into_python(self):
        canary = "ofj')#INERT_CANARY"
        decoded_remote_script = mod.build_remote_token_script(canary)
        self.assertNotIn("('ofj')#INERT_CANARY',)", decoded_remote_script)

        exported_username, python_source = _extract_env_and_python(decoded_remote_script)
        self.assertEqual(exported_username, canary)
        self.assertNotIn(canary, python_source)
        self.assertIn("os.environ['SMILE_CAPTURE_USERNAME']", python_source)

    def test_get_real_token_is_read_only_and_mints_short_lived_jwt(self):
        jwt_secret = 'unit-test-jwt-secret-value-at-least-32-chars'
        captured_cmds = []
        db_queries_holder = []
        commit_holder = []

        class FakeSSH:
            def connect(self, *args, **kwargs):
                pass

            def exec_command(self, cmd, timeout=None):
                captured_cmds.append(cmd)
                remote_bash = _extract_remote_script(cmd)
                exported_username, python_source = _extract_env_and_python(remote_bash)
                exit_code, out, err, queries, commits = _run_remote_python_with_stub_db(
                    python_source,
                    exported_username,
                    row=(42, 'ofj', 'teacher', 7, 3, False),
                    jwt_secret=jwt_secret,
                )
                db_queries_holder.extend(queries)
                commit_holder.append(commits)
                return None, FakeStream(out, exit_status=exit_code), FakeStream(err, exit_status=exit_code)

            def close(self):
                pass

        with (
            patch.dict(os.environ, {'PROXMOX_PASSWORD': 'test-password'}),
            patch('ssh_utils.create_ssh_client', return_value=FakeSSH()),
        ):
            token = mod.get_real_token('ofj')

        self.assertEqual(len(captured_cmds), 1)
        self.assertFalse(any('UPDATE' in q['sql'].upper() for q in db_queries_holder))
        self.assertEqual(commit_holder, [0])
        self.assertEqual(len(db_queries_holder), 1)
        self.assertEqual(db_queries_holder[0]['params'], ('ofj',))

        parts = token.split('.')
        self.assertEqual(len(parts), 3)
        header = _decode_b64url_json(parts[0])
        jwt_payload = _decode_b64url_json(parts[1])

        self.assertEqual(header, {'alg': 'HS256', 'typ': 'JWT'})
        self.assertEqual(jwt_payload['username'], 'ofj')
        self.assertEqual(jwt_payload['id'], '42')
        self.assertEqual(jwt_payload['role'], 'teacher')
        self.assertEqual(jwt_payload['teacherId'], 7)
        self.assertEqual(jwt_payload['sessionVersion'], 3)
        self.assertIs(jwt_payload['mustChangePassword'], False)
        self.assertIn('iat', jwt_payload)
        self.assertIn('exp', jwt_payload)
        self.assertGreater(jwt_payload['exp'], jwt_payload['iat'])
        self.assertLessEqual(jwt_payload['exp'] - jwt_payload['iat'], 600)

        expected_sig = base64.urlsafe_b64encode(
            hmac.new(
                jwt_secret.encode('utf-8'),
                f'{parts[0]}.{parts[1]}'.encode(),
                hashlib.sha256,
            ).digest()
        ).decode('utf-8').rstrip('=')
        self.assertEqual(parts[2], expected_sig)

    def test_get_real_token_fails_clearly_when_must_change_password_is_true(self):
        db_queries_holder = []
        commit_holder = []

        class FakeSSH:
            def connect(self, *args, **kwargs):
                pass

            def exec_command(self, cmd, timeout=None):
                remote_bash = _extract_remote_script(cmd)
                exported_username, python_source = _extract_env_and_python(remote_bash)
                exit_code, out, err, queries, commits = _run_remote_python_with_stub_db(
                    python_source,
                    exported_username,
                    row=(42, 'ofj', 'teacher', 7, 3, True),
                )
                db_queries_holder.extend(queries)
                commit_holder.append(commits)
                return None, FakeStream(out, exit_status=exit_code), FakeStream(err, exit_status=exit_code)

            def close(self):
                pass

        with (
            patch.dict(os.environ, {'PROXMOX_PASSWORD': 'test-password'}),
            patch('ssh_utils.create_ssh_client', return_value=FakeSSH()),
            self.assertRaises(RuntimeError) as ctx,
        ):
            mod.get_real_token('ofj')

        msg = str(ctx.exception)
        self.assertIn('must_change_password', msg)
        self.assertIn('client/demo.html', msg)
        self.assertFalse(any('UPDATE' in q['sql'].upper() for q in db_queries_holder))
        self.assertEqual(commit_holder, [0])

    def test_get_real_token_honors_lxc_container_id(self):
        recorded = {'cmds': [], 'timeouts': [], 'closed': False}

        class FakeSSH:
            def connect(self, *args, **kwargs):
                pass

            def exec_command(self, cmd, timeout=None):
                recorded['cmds'].append(cmd)
                recorded['timeouts'].append(timeout)
                return None, FakeStream('hdr.pay.sig\n', exit_status=0), FakeStream('', exit_status=0)

            def close(self):
                recorded['closed'] = True

        env_overrides = {'PROXMOX_PASSWORD': 'test-password', 'LXC_CONTAINER_ID': '205'}
        with (
            patch.dict(os.environ, env_overrides),
            patch('ssh_utils.create_ssh_client', return_value=FakeSSH()),
        ):
            token = mod.get_real_token('ofj')

        self.assertEqual(token, 'hdr.pay.sig')
        self.assertEqual(len(recorded['cmds']), 1)
        self.assertTrue(recorded['cmds'][0].startswith('pct exec 205 -- bash -c "echo '))
        self.assertEqual(recorded['timeouts'], [60])
        self.assertTrue(recorded['closed'])

    def test_get_real_token_raises_value_error_when_credentials_missing(self):
        with patch.dict(os.environ, {}, clear=False):
            os.environ.pop('PROXMOX_PASSWORD', None)
            with (
                patch('ssh_utils.os.path.exists', return_value=False),
                patch('ssh_utils.create_ssh_client') as mock_factory,
            ):
                with self.assertRaises(ValueError):
                    mod.get_real_token('ofj')
                mock_factory.assert_not_called()

    def test_resolve_target_url_enforces_https_and_allows_loopback_http(self):
        with patch.dict(os.environ, {}, clear=False):
            os.environ.pop('SMILE_BASE_URL', None)
            url, host, is_https = mod.resolve_target_url()
            self.assertTrue(url.startswith('https://'))
            self.assertEqual(host, '172.16.1.11')
            self.assertTrue(is_https)

        url, host, is_https = mod.resolve_target_url('https://smile.schule.intern')
        self.assertEqual(url, 'https://smile.schule.intern')
        self.assertEqual(host, 'smile.schule.intern')
        self.assertTrue(is_https)

        for loopback_url, expected_host in (
            ('http://127.0.0.1:3000', '127.0.0.1'),
            ('http://localhost:3000', 'localhost'),
            ('http://[::1]:3000', '::1'),
        ):
            url, host, is_https = mod.resolve_target_url(loopback_url)
            self.assertEqual(url, loopback_url)
            self.assertEqual(host, expected_host)
            self.assertFalse(is_https)

        for rejected in (
            'http://172.16.1.11:3000',
            'http://smile.schule.intern',
            'http://localhost.evil.com',
            'ftp://172.16.1.11',
            'not-a-url',
        ):
            with self.assertRaises(ValueError, msg=f'Should reject {rejected}'):
                mod.resolve_target_url(rejected)

    def test_capture_screenshots_uses_https_and_secure_cookie(self):
        recorded = {
            'context_kwargs': None,
            'cookies': [],
            'goto_url': None,
            'screenshots': [],
        }

        class FakeLocator:
            def __init__(self):
                self.first = self

            def is_visible(self):
                return True

            def click(self):
                pass

        class FakePage:
            def add_init_script(self, script):
                recorded['init_script'] = script

            def goto(self, url, **kwargs):
                recorded['goto_url'] = url

            def wait_for_timeout(self, ms):
                pass

            def screenshot(self, path, clip=None):
                recorded['screenshots'].append((os.path.basename(path), clip))

            def locator(self, selector):
                return FakeLocator()

        class FakeContext:
            def add_cookies(self, cookies):
                recorded['cookies'].extend(cookies)

            def new_page(self):
                return FakePage()

        class FakeBrowser:
            def new_context(self, **kwargs):
                recorded['context_kwargs'] = kwargs
                return FakeContext()

            def close(self):
                pass

        class FakePlaywrightCM:
            def __enter__(self):
                pw = MagicMock()
                pw.chromium.launch.return_value = FakeBrowser()
                return pw

            def __exit__(self, exc_type, exc, tb):
                return False

        with tempfile.TemporaryDirectory() as tmpdir:
            orig_cwd = os.getcwd()
            os.chdir(tmpdir)
            try:
                with patch.dict(os.environ, {}, clear=False):
                    os.environ.pop('SMILE_BASE_URL', None)
                    with (
                        patch.object(mod, 'get_real_token', return_value='stub.jwt.token'),
                        patch.object(mod, 'sync_playwright', return_value=FakePlaywrightCM()),
                    ):
                        mod.capture_screenshots()
            finally:
                os.chdir(orig_cwd)

        self.assertEqual(recorded['context_kwargs'], {
            'viewport': {'width': 1480, 'height': 920},
            'ignore_https_errors': False,
        })
        self.assertEqual(len(recorded['cookies']), 1)
        cookie = recorded['cookies'][0]
        self.assertEqual(cookie['name'], 'smile_session')
        self.assertEqual(cookie['value'], 'stub.jwt.token')
        self.assertIs(cookie.get('secure'), True)
        self.assertIs(cookie.get('httpOnly'), True)
        self.assertEqual(cookie.get('sameSite'), 'Strict')
        self.assertTrue(recorded['goto_url'].startswith('https://'))
        self.assertEqual(
            [name for name, _ in recorded['screenshots']],
            [
                '1_overview.png',
                '1_bewertung_overview.png',
                '2_klassen_nav.png',
                '2_klassen_navigation.png',
                '3_schuelerliste.png',
                '4_quick_rating.png',
                '3_quick_rating.png',
                '4_beobachtungsbogen_open.png',
                '5_kriterien_raster.png',
                '6_multi_subject_2b.png',
            ],
        )

    def test_capture_screenshots_rejects_insecure_env_before_ssh(self):
        with (
            patch.dict(os.environ, {'SMILE_BASE_URL': 'http://172.16.1.11:3000'}),
            patch.object(mod, 'get_real_token') as mock_token,
        ):
            with (
                patch.object(mod, 'sync_playwright', return_value=MagicMock()),
                self.assertRaises(ValueError),
            ):
                mod.capture_screenshots()
            mock_token.assert_not_called()


if __name__ == '__main__':
    unittest.main()
