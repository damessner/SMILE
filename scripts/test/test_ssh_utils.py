import base64
import importlib.util
import io
import os
import re
import stat
import subprocess
import sys
import unittest
from contextlib import redirect_stderr, redirect_stdout
from unittest.mock import MagicMock, mock_open, patch

import paramiko

# Add parent directory (scripts) to sys.path
SCRIPTS_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
sys.path.insert(0, SCRIPTS_DIR)

import deploy
import setup_independent_keys
import ssh_utils


def _make_exec_streams(stdout_bytes: bytes, stderr_bytes: bytes, exit_code: int):
    stdout = MagicMock()
    stdout.read.return_value = stdout_bytes
    stdout.channel.recv_exit_status.return_value = exit_code

    stderr = MagicMock()
    stderr.read.return_value = stderr_bytes

    return MagicMock(), stdout, stderr


class TestProxmoxConfig(unittest.TestCase):
    def test_load_proxmox_config_defaults(self):
        cfg = ssh_utils.load_proxmox_config(env={})
        self.assertEqual(cfg.host, '172.16.1.54')
        self.assertEqual(cfg.user, 'root')
        self.assertIsNone(cfg.password)
        self.assertEqual(cfg.container_id, '115')
        self.assertEqual(cfg.key_file, os.path.expanduser('~/.ssh/id_ed25519'))

    def test_load_proxmox_config_env_overrides(self):
        cfg = ssh_utils.load_proxmox_config(
            env={
                'PROXMOX_HOST': '10.0.0.99',
                'PROXMOX_USER': 'admin',
                'PROXMOX_PASSWORD': 'secret',
                'LXC_CONTAINER_ID': '205',
            },
            key_file='/tmp/custom_key',
        )
        self.assertEqual(cfg.host, '10.0.0.99')
        self.assertEqual(cfg.user, 'admin')
        self.assertEqual(cfg.password, 'secret')
        self.assertEqual(cfg.container_id, '205')
        self.assertEqual(cfg.key_file, '/tmp/custom_key')

    def test_import_ssh_utils_and_deploy_without_paramiko(self):
        script_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
        code = (
            'import sys\n'
            'sys.modules["paramiko"] = None\n'
            f'sys.path.insert(0, {script_dir!r})\n'
            'import ssh_utils\n'
            'import deploy\n'
            'cfg = ssh_utils.load_proxmox_config(env={})\n'
            'assert cfg.container_id == "115"\n'
            'assert deploy.HOST == cfg.host\n'
        )
        result = subprocess.run(
            [sys.executable, '-c', code],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(result.returncode, 0, msg=result.stderr)

    @unittest.skipIf(os.name != 'posix', 'POSIX executable bits are not enforced on non-POSIX platforms')
    def test_ssh_utils_module_is_not_executable(self):
        module_path = os.path.join(SCRIPTS_DIR, 'ssh_utils.py')
        mode = stat.S_IMODE(os.stat(module_path).st_mode)
        exec_bits = stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH
        self.assertEqual(
            mode & exec_bits,
            0,
            f'scripts/ssh_utils.py must not be executable (found mode {oct(mode)})',
        )


class TestConnectProxmoxSsh(unittest.TestCase):
    @patch('ssh_utils.create_ssh_client')
    def test_connect_with_password_uses_default_20s_timeout(self, mock_factory):
        mock_client = MagicMock()
        mock_factory.return_value = mock_client
        cfg = ssh_utils.ProxmoxConfig(
            host='172.16.1.54',
            user='root',
            password='pw',
            container_id='115',
            key_file='/nonexistent/id_ed25519',
        )

        client = ssh_utils.connect_proxmox_ssh(cfg)

        self.assertIs(client, mock_client)
        mock_factory.assert_called_once_with(known_hosts_file=None)
        mock_client.connect.assert_called_once_with(
            '172.16.1.54',
            username='root',
            timeout=20,
            password='pw',
        )

    @patch('ssh_utils.os.path.exists', return_value=True)
    @patch('ssh_utils.create_ssh_client')
    def test_connect_falls_back_to_ed25519_key(self, mock_factory, _mock_exists):
        mock_client = MagicMock()
        mock_factory.return_value = mock_client
        cfg = ssh_utils.ProxmoxConfig(
            host='172.16.1.54',
            user='root',
            password=None,
            container_id='115',
            key_file='/home/op/.ssh/id_ed25519',
        )

        client = ssh_utils.connect_proxmox_ssh(cfg, timeout=35)

        self.assertIs(client, mock_client)
        mock_client.connect.assert_called_once_with(
            '172.16.1.54',
            username='root',
            timeout=35,
            key_filename='/home/op/.ssh/id_ed25519',
        )

    @patch('ssh_utils.os.path.exists', return_value=False)
    @patch('ssh_utils.create_ssh_client')
    def test_connect_raises_configuration_error_when_credentials_missing(
        self, mock_factory, _mock_exists
    ):
        cfg = ssh_utils.ProxmoxConfig(
            host='172.16.1.54',
            user='root',
            password=None,
            container_id='115',
            key_file='/missing/id_ed25519',
        )

        with self.assertRaises(ssh_utils.SSHConfigurationError) as ctx:
            ssh_utils.connect_proxmox_ssh(cfg)

        self.assertIsInstance(ctx.exception, ValueError)
        mock_factory.assert_not_called()

    def test_create_ssh_client_raises_when_paramiko_missing(self):
        with (
            patch.object(ssh_utils, 'paramiko', None),
            self.assertRaises(ModuleNotFoundError) as ctx,
        ):
            ssh_utils.create_ssh_client()
        self.assertIn('paramiko', str(ctx.exception))

    @patch('ssh_utils.os.path.exists', return_value=True)
    @patch('ssh_utils.create_ssh_client')
    def test_interactive_fallback_prompts_when_key_rejected(
        self, mock_factory, _mock_exists
    ):
        first_client = MagicMock()
        first_client.connect.side_effect = paramiko.AuthenticationException('key rejected')
        second_client = MagicMock()
        mock_factory.side_effect = [first_client, second_client]
        prompt = MagicMock(return_value='typed-secret')

        cfg = ssh_utils.ProxmoxConfig(
            host='172.16.1.54',
            user='root',
            password=None,
            container_id='115',
            key_file='/home/op/.ssh/id_ed25519',
        )

        client = ssh_utils.connect_proxmox_ssh(
            cfg,
            interactive_fallback=True,
            password_prompt=prompt,
        )

        self.assertIs(client, second_client)
        first_client.close.assert_called_once()
        prompt.assert_called_once()
        second_client.connect.assert_called_once_with(
            '172.16.1.54',
            username='root',
            password='typed-secret',
            timeout=20,
        )

    @patch('ssh_utils.os.path.exists', return_value=True)
    @patch('ssh_utils.create_ssh_client')
    def test_no_interactive_prompt_when_disabled(self, mock_factory, _mock_exists):
        mock_client = MagicMock()
        mock_client.connect.side_effect = paramiko.AuthenticationException('key rejected')
        mock_factory.return_value = mock_client
        prompt = MagicMock()

        cfg = ssh_utils.ProxmoxConfig(
            host='172.16.1.54',
            user='root',
            password=None,
            container_id='115',
            key_file='/home/op/.ssh/id_ed25519',
        )

        with self.assertRaises(paramiko.AuthenticationException):
            ssh_utils.connect_proxmox_ssh(
                cfg,
                interactive_fallback=False,
                password_prompt=prompt,
            )

        prompt.assert_not_called()
        mock_client.close.assert_called_once()

    @patch('ssh_utils.create_ssh_client')
    def test_no_interactive_prompt_when_password_already_provided(self, mock_factory):
        mock_client = MagicMock()
        mock_client.connect.side_effect = paramiko.AuthenticationException('bad password')
        mock_factory.return_value = mock_client
        prompt = MagicMock()

        cfg = ssh_utils.ProxmoxConfig(
            host='172.16.1.54',
            user='root',
            password='wrong',
            container_id='115',
            key_file='/home/op/.ssh/id_ed25519',
        )

        with self.assertRaises(paramiko.AuthenticationException):
            ssh_utils.connect_proxmox_ssh(
                cfg,
                interactive_fallback=True,
                password_prompt=prompt,
            )

        prompt.assert_not_called()
        mock_client.close.assert_called_once()

    @patch('ssh_utils.os.path.exists', return_value=True)
    @patch('ssh_utils.create_ssh_client')
    def test_no_interactive_prompt_on_host_key_rejection(self, mock_factory, _mock_exists):
        mock_client = MagicMock()
        mock_client.connect.side_effect = paramiko.SSHException('Server not found in known_hosts')
        mock_factory.return_value = mock_client
        prompt = MagicMock()

        cfg = ssh_utils.ProxmoxConfig(
            host='172.16.1.54',
            user='root',
            password=None,
            container_id='115',
            key_file='/home/op/.ssh/id_ed25519',
        )

        with self.assertRaises(paramiko.SSHException):
            ssh_utils.connect_proxmox_ssh(
                cfg,
                interactive_fallback=True,
                password_prompt=prompt,
            )

        prompt.assert_not_called()
        mock_client.close.assert_called_once()


class TestRemoteCommandHelpers(unittest.TestCase):
    def test_exec_ssh_command_decodes_utf8_with_replacement(self):
        client = MagicMock()
        client.exec_command.return_value = _make_exec_streams(
            b'ok \xff\n',
            b'warn \xfe\n',
            0,
        )

        rc, out, err = ssh_utils.exec_ssh_command(client, 'pct status 115', timeout=45)

        client.exec_command.assert_called_once_with('pct status 115', timeout=45)
        self.assertEqual(rc, 0)
        self.assertEqual(out, 'ok \ufffd\n')
        self.assertEqual(err, 'warn \ufffd\n')

    def test_build_pct_exec_command_encodes_script_as_base64(self):
        script = "echo 'hello world'\npsql \"$DATABASE_URL\" -c \"SELECT 'ü'\"\n"
        cmd = ssh_utils.build_pct_exec_command('115', script)

        self.assertTrue(cmd.startswith('pct exec 115 -- bash -c "echo '))
        self.assertTrue(cmd.endswith(' | base64 -d | bash"'))
        encoded = cmd.split('echo ', 1)[1].split(' | base64 -d', 1)[0]
        self.assertEqual(base64.b64decode(encoded).decode('utf-8'), script)

    def test_exec_lxc_script_delegates_to_exec_ssh_command(self):
        client = MagicMock()
        client.exec_command.return_value = _make_exec_streams(b'running\n', b'', 0)
        script = 'systemctl is-active smile.service'

        rc, out, err = ssh_utils.exec_lxc_script(client, '115', script, timeout=90)

        expected_cmd = ssh_utils.build_pct_exec_command('115', script)
        client.exec_command.assert_called_once_with(expected_cmd, timeout=90)
        self.assertEqual((rc, out, err), (0, 'running\n', ''))


class TestDeployRemoteDelegation(unittest.TestCase):
    @patch('deploy.connect_proxmox_ssh')
    def test_remote_connect_wraps_configuration_error_in_deploy_error(self, mock_connect):
        mock_connect.side_effect = ssh_utils.SSHConfigurationError('missing creds')
        remote = deploy.Remote()

        with self.assertRaises(deploy.DeployError):
            remote.connect()

    @patch('deploy.getpass.getpass', return_value='interactive-pw')
    @patch('deploy.connect_proxmox_ssh')
    def test_remote_reconnect_reuses_prompted_password(self, mock_connect, _mock_getpass):
        first_ssh = MagicMock()
        first_transport = MagicMock()
        first_transport.is_active.return_value = False
        first_ssh.get_transport.return_value = first_transport

        second_ssh = MagicMock()
        second_transport = MagicMock()
        second_transport.is_active.return_value = True
        second_ssh.get_transport.return_value = second_transport

        def fake_connect(config, *, interactive_fallback=False, password_prompt=None, **_):
            if interactive_fallback and password_prompt is not None:
                password_prompt('Enter password: ')
                return first_ssh
            return second_ssh

        mock_connect.side_effect = fake_connect

        remote = deploy.Remote()
        remote.password = None
        remote.connect()
        self.assertEqual(remote.password, 'interactive-pw')
        first_transport.set_keepalive.assert_called_once_with(5)

        remote._ensure()
        self.assertIs(remote.ssh, second_ssh)
        second_call_config = mock_connect.call_args_list[1].args[0]
        self.assertEqual(second_call_config.password, 'interactive-pw')
        self.assertFalse(mock_connect.call_args_list[1].kwargs['interactive_fallback'])

    def test_remote_connect_raises_when_paramiko_missing(self):
        remote = deploy.Remote()
        remote.password = 'pw'
        with (
            patch.object(ssh_utils, 'paramiko', None),
            self.assertRaises(ModuleNotFoundError) as ctx,
        ):
            remote.connect()
        self.assertIn('paramiko', str(ctx.exception))
        self.assertEqual(ctx.exception.name, 'paramiko')

    def test_create_ssh_client_raises_when_paramiko_missing(self):
        with (
            patch.object(ssh_utils, 'paramiko', None),
            self.assertRaises(ModuleNotFoundError) as ctx,
        ):
            ssh_utils.create_ssh_client()
        self.assertIn('paramiko', str(ctx.exception))
        self.assertEqual(ctx.exception.name, 'paramiko')


class TestContainerIdValidation(unittest.TestCase):
    INVALID_IDS = (
        '',
        '   ',
        '115 ',
        ' 115',
        '115\n',
        '-115',
        'abc',
        '115; echo CANARY_MARKER #',
        '115 && id',
        '$(id)',
        '115|cat /etc/shadow',
        '²',
        '115²',
        '\u0661\u0661\u0665',
        '\uff11\uff11\uff15',
    )

    def test_validate_container_id_accepts_ascii_digits(self):
        for valid_id in ('0', '115', '205', '999999'):
            with self.subTest(container_id=valid_id):
                self.assertEqual(ssh_utils.validate_container_id(valid_id), valid_id)

    def test_validate_container_id_rejects_invalid_strings_and_non_strings(self):
        for bad_id in [*self.INVALID_IDS, None, 115]:
            with (
                self.subTest(container_id=bad_id),
                self.assertRaises(ValueError),
            ):
                ssh_utils.validate_container_id(bad_id)  # type: ignore[arg-type]

    def test_proxmox_config_post_init_rejects_invalid_container_id(self):
        for bad_id in self.INVALID_IDS:
            with (
                self.subTest(container_id=bad_id),
                self.assertRaises(ValueError),
            ):
                ssh_utils.ProxmoxConfig(
                    host='172.16.1.54',
                    user='root',
                    password='pw',
                    container_id=bad_id,
                    key_file='/nonexistent/id_ed25519',
                )

    def test_load_proxmox_config_rejects_invalid_container_id(self):
        for bad_id in self.INVALID_IDS:
            with (
                self.subTest(container_id=bad_id),
                self.assertRaises(ValueError),
            ):
                ssh_utils.load_proxmox_config(env={'LXC_CONTAINER_ID': bad_id})

    def test_build_pct_command_validates_container_id_and_subcommand(self):
        self.assertEqual(
            ssh_utils.build_pct_command('status', '115'),
            'pct status 115',
        )
        self.assertEqual(
            ssh_utils.build_pct_command('push', '205', '/tmp/a.tar.gz', '/tmp/b.tar.gz'),
            'pct push 205 /tmp/a.tar.gz /tmp/b.tar.gz',
        )
        self.assertEqual(
            ssh_utils.build_pct_command('exec', '115', '--', 'systemctl', 'is-active', 'smile.service'),
            'pct exec 115 -- systemctl is-active smile.service',
        )

        with self.assertRaises(ValueError):
            ssh_utils.build_pct_command('status', '115; echo CANARY_MARKER #')
        with self.assertRaises(ValueError):
            ssh_utils.build_pct_command('status; id', '115')
        with self.assertRaises(ValueError):
            ssh_utils.build_pct_command('', '115')

    def test_build_pct_exec_command_and_exec_lxc_script_fail_closed(self):
        inert_input = '115; echo CANARY_MARKER #'
        mock_client = MagicMock()

        with self.assertRaises(ValueError):
            ssh_utils.build_pct_exec_command(inert_input, 'true')

        with self.assertRaises(ValueError):
            ssh_utils.exec_lxc_script(mock_client, inert_input, 'true')

        mock_client.exec_command.assert_not_called()

    def test_deploy_main_rejects_unicode_digits_and_injection(self):
        for bad_id in ('²', '115; echo CANARY_MARKER #', ''):
            with (
                self.subTest(container_id=bad_id),
                patch.object(deploy, 'CID', bad_id),
            ):
                rc = deploy.main(['--dry-run'])
                self.assertEqual(rc, 1)

    def test_all_operational_scripts_fail_closed_on_invalid_container_id(self):
        scripts = [
            'setup_independent_keys.py',
            'reset_lxc_defaults.py',
            'lxc-inspect.py',
            'lxc-migration-check.py',
            'lxc-predeploy.py',
            'run-preflight.py',
            'deploy.py',
        ]
        for script_name in scripts:
            script_path = os.path.join(SCRIPTS_DIR, script_name)
            for bad_id in ('115; echo CANARY_MARKER #', '²', ''):
                with self.subTest(script=script_name, container_id=bad_id):
                    env = dict(os.environ)
                    env['LXC_CONTAINER_ID'] = bad_id
                    env['PROXMOX_PASSWORD'] = 'dummy'
                    args = [sys.executable, script_path]
                    if script_name == 'deploy.py':
                        args.append('--dry-run')
                    elif script_name == 'reset_lxc_defaults.py':
                        args.append('--yes')
                    proc = subprocess.run(
                        args,
                        env=env,
                        capture_output=True,
                        text=True,
                        timeout=15,
                        check=False,
                    )
                    self.assertNotEqual(
                        proc.returncode,
                        0,
                        f'{script_name} unexpectedly succeeded for {bad_id!r}',
                    )
                    combined = proc.stdout + proc.stderr
                    self.assertIn('ValueError', combined)
                    self.assertIn('Invalid LXC_CONTAINER_ID', combined)


class TestLazyParamikoImport(unittest.TestCase):
    def test_ssh_utils_imports_without_paramiko_and_fails_only_when_connecting(self):
        import builtins
        import importlib

        original_import = builtins.__import__

        def block_paramiko(name, *args, **kwargs):
            if name == 'paramiko' or name.startswith('paramiko.'):
                raise ModuleNotFoundError("No module named 'paramiko'")
            return original_import(name, *args, **kwargs)

        saved_paramiko = sys.modules.pop('paramiko', None)
        saved_ssh_utils = sys.modules.pop('ssh_utils', None)
        try:
            with patch.object(builtins, '__import__', side_effect=block_paramiko):
                mod = importlib.import_module('ssh_utils')
                self.assertIsNone(mod.paramiko)
                cfg = mod.load_proxmox_config(env={})
                self.assertEqual(cfg.container_id, '115')
                with self.assertRaises(ModuleNotFoundError):
                    mod.create_ssh_client()
        finally:
            if saved_paramiko is not None:
                sys.modules['paramiko'] = saved_paramiko
            if saved_ssh_utils is not None:
                sys.modules['ssh_utils'] = saved_ssh_utils
            else:
                sys.modules.pop('ssh_utils', None)


def _load_script_module(name: str, filename: str):
    scripts_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
    path = os.path.join(scripts_dir, filename)
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class TestLxcScriptsSshUtilsDelegation(unittest.TestCase):
    def _sample_config(self):
        return ssh_utils.ProxmoxConfig(
            host='10.0.0.10',
            user='root',
            password='pw',
            container_id='205',
            key_file='/tmp/id_ed25519',
        )

    def test_run_preflight_delegates_to_ssh_utils(self):
        mod = _load_script_module('run_preflight_delegation', 'run-preflight.py')
        cfg = self._sample_config()
        mock_ssh = MagicMock()

        with (
            patch.object(mod, 'load_proxmox_config', return_value=cfg) as mock_load,
            patch.object(mod, 'connect_proxmox_ssh', return_value=mock_ssh) as mock_connect,
            patch.object(mod, 'exec_lxc_script', return_value=(0, 'ok\n', '')) as mock_exec,
            patch('builtins.open', mock_open(read_data='SELECT 1;\n')),
            redirect_stdout(io.StringIO()) as stdout_buf,
        ):
            mod.main()

        mock_load.assert_called_once_with()
        mock_connect.assert_called_once_with(cfg)
        mock_exec.assert_called_once()
        args, kwargs = mock_exec.call_args
        self.assertIs(args[0], mock_ssh)
        self.assertEqual(args[1], '205')
        self.assertIn('SQL_PREFLIGHT_EOF', args[2])
        self.assertIn('SELECT 1;', args[2])
        self.assertEqual(kwargs, {'timeout': 60})
        mock_ssh.close.assert_called_once_with()
        self.assertIn('[preflight exit code: 0]', stdout_buf.getvalue())

    def test_run_preflight_exits_cleanly_on_config_error(self):
        mod = _load_script_module('run_preflight_cfg_err', 'run-preflight.py')
        cfg = self._sample_config()

        with (
            patch.object(mod, 'load_proxmox_config', return_value=cfg),
            patch.object(
                mod,
                'connect_proxmox_ssh',
                side_effect=ssh_utils.SSHConfigurationError('missing credentials'),
            ),
            redirect_stderr(io.StringIO()) as stderr_buf,
            self.assertRaises(SystemExit) as ctx,
        ):
            mod.main()

        self.assertEqual(ctx.exception.code, 1)
        self.assertIn('missing credentials', stderr_buf.getvalue())

    def test_lxc_migration_check_delegates_to_ssh_utils(self):
        mod = _load_script_module('lxc_migration_check_delegation', 'lxc-migration-check.py')
        cfg = self._sample_config()
        mock_ssh = MagicMock()

        with (
            patch.object(mod, 'load_proxmox_config', return_value=cfg) as mock_load,
            patch.object(mod, 'connect_proxmox_ssh', return_value=mock_ssh) as mock_connect,
            patch.object(mod, 'exec_lxc_script', return_value=(0, 'ok\n', '')) as mock_exec,
            redirect_stdout(io.StringIO()),
        ):
            mod.main()

        mock_load.assert_called_once_with()
        mock_connect.assert_called_once_with(cfg)
        self.assertEqual(mock_exec.call_count, len(mod.CHECKS))
        for call in mock_exec.call_args_list:
            self.assertIs(call.args[0], mock_ssh)
            self.assertEqual(call.args[1], '205')
            self.assertEqual(call.kwargs, {'timeout': 180})
        mock_ssh.close.assert_called_once_with()

    def test_lxc_migration_check_exits_cleanly_on_config_error(self):
        mod = _load_script_module('lxc_migration_check_cfg_err', 'lxc-migration-check.py')
        cfg = self._sample_config()

        with (
            patch.object(mod, 'load_proxmox_config', return_value=cfg),
            patch.object(
                mod,
                'connect_proxmox_ssh',
                side_effect=ssh_utils.SSHConfigurationError('missing credentials'),
            ),
            redirect_stderr(io.StringIO()) as stderr_buf,
            self.assertRaises(SystemExit) as ctx,
        ):
            mod.main()

        self.assertEqual(ctx.exception.code, 1)
        self.assertIn('missing credentials', stderr_buf.getvalue())

    def test_lxc_predeploy_delegates_to_ssh_utils(self):
        mod = _load_script_module('lxc_predeploy_delegation', 'lxc-predeploy.py')
        cfg = self._sample_config()
        mock_ssh = MagicMock()

        with (
            patch.object(mod, 'load_proxmox_config', return_value=cfg) as mock_load,
            patch.object(mod, 'connect_proxmox_ssh', return_value=mock_ssh) as mock_connect,
            patch.object(mod, 'exec_ssh_command', return_value=(0, 'cmd-ok\n', '')) as mock_cmd,
            redirect_stdout(io.StringIO()),
        ):
            mod.main()

        mock_load.assert_called_once_with()
        mock_connect.assert_called_once_with(cfg)
        self.assertEqual(mock_cmd.call_count, 6)
        for call in mock_cmd.call_args_list:
            self.assertIs(call.args[0], mock_ssh)
            self.assertTrue(call.args[1].startswith('pct exec 205 -- bash -c "echo '))
            self.assertTrue(call.args[1].endswith(' | base64 -d | bash"'))
            self.assertEqual(call.kwargs, {'timeout': 180})

        mock_ssh.close.assert_called_once_with()

    def test_lxc_predeploy_exits_cleanly_on_config_error(self):
        mod = _load_script_module('lxc_predeploy_cfg_err', 'lxc-predeploy.py')
        cfg = self._sample_config()

        with (
            patch.object(mod, 'load_proxmox_config', return_value=cfg),
            patch.object(
                mod,
                'connect_proxmox_ssh',
                side_effect=ssh_utils.SSHConfigurationError('missing credentials'),
            ),
            redirect_stderr(io.StringIO()) as stderr_buf,
            self.assertRaises(SystemExit) as ctx,
        ):
            mod.main()

        self.assertEqual(ctx.exception.code, 1)
        self.assertIn('missing credentials', stderr_buf.getvalue())


class TestSetupIndependentKeysStep4(unittest.TestCase):
    class _StubSshClient:
        def __init__(self, enc_stdout: bytes):
            self.enc_stdout = enc_stdout
            self.host_commands: list[str] = []
            self.lxc_scripts: list[str] = []
            self.closed = False

        def exec_command(self, cmd: str, timeout=None):
            match = re.match(
                r'^pct exec \d+ -- bash -c "echo ([A-Za-z0-9+/=]+) \| base64 -d \| bash"$',
                cmd,
            )
            if match:
                script = base64.b64decode(match.group(1)).decode('utf-8')
                self.lxc_scripts.append(script)
                if 'openssl cms -encrypt' in script:
                    return _make_exec_streams(self.enc_stdout, b'', 0)
                return _make_exec_streams(b'', b'', 0)

            self.host_commands.append(cmd)
            if 'test -f /etc/smile-security/independent_backup_private.key' in cmd:
                return _make_exec_streams(b'exists\n', b'', 0)
            if 'cat /etc/smile-security/independent_backup.cert.pem' in cmd:
                return _make_exec_streams(b'-----BEGIN CERTIFICATE-----\nFAKE\n-----END CERTIFICATE-----\n', b'', 0)
            if 'openssl cms -decrypt' in cmd:
                return _make_exec_streams(b'Boundary security check payload\n', b'', 0)
            return _make_exec_streams(b'', b'', 0)

        def close(self):
            self.closed = True

    def test_step4_streams_cms_encryption_via_stdout_base64_without_tmp_file(self):
        expected_b64 = base64.b64encode(b'\x30\x82\x01\x02binary-cms-der-payload\xff\xfe').decode('ascii')
        stub_client = self._StubSshClient(enc_stdout=(expected_b64 + '\n').encode('ascii'))
        cfg = ssh_utils.ProxmoxConfig(
            host='172.16.1.54',
            user='root',
            password='pw',
            container_id='115',
            key_file='/nonexistent/id_ed25519',
        )

        with (
            patch.object(setup_independent_keys, 'load_proxmox_config', return_value=cfg),
            patch.object(setup_independent_keys, 'connect_proxmox_ssh', return_value=stub_client),
        ):
            setup_independent_keys.main()

        self.assertTrue(stub_client.closed)
        enc_scripts = [s for s in stub_client.lxc_scripts if 'openssl cms -encrypt' in s]
        self.assertEqual(len(enc_scripts), 1)
        step4_script = enc_scripts[0]

        self.assertIn('set -euo pipefail', step4_script)
        self.assertIsNone(re.search(r'/tmp/[A-Za-z0-9._-]+', step4_script))
        self.assertNotIn('-out ', step4_script)
        self.assertIn('base64', step4_script)

        decrypt_cmds = [c for c in stub_client.host_commands if 'openssl cms -decrypt' in c]
        self.assertEqual(len(decrypt_cmds), 1)
        self.assertIn('set -euo pipefail', decrypt_cmds[0])
        self.assertIn(f'echo "{expected_b64}" | base64 -d | openssl cms -decrypt', decrypt_cmds[0])

    def test_step4_rejects_invalid_base64_before_host_decryption(self):
        cfg = ssh_utils.ProxmoxConfig(
            host='172.16.1.54',
            user='root',
            password='pw',
            container_id='115',
            key_file='/nonexistent/id_ed25519',
        )

        for bad_output in (b'', b'not-valid-base64! $(id)\n', b'QUJD"; id #\n', b'====\n'):
            with self.subTest(bad_output=bad_output):
                stub_client = self._StubSshClient(enc_stdout=bad_output)
                with (
                    patch.object(setup_independent_keys, 'load_proxmox_config', return_value=cfg),
                    patch.object(setup_independent_keys, 'connect_proxmox_ssh', return_value=stub_client),
                    self.assertRaises(ValueError),
                ):
                    setup_independent_keys.main()

                self.assertTrue(stub_client.closed)
                decrypt_cmds = [c for c in stub_client.host_commands if 'openssl cms -decrypt' in c]
                self.assertEqual(decrypt_cmds, [])


if __name__ == '__main__':
    unittest.main()
