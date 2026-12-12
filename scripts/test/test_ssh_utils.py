import base64
import os
import sys
import unittest
from unittest.mock import MagicMock, patch

import paramiko

# Add parent directory (scripts) to sys.path
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..')))

import deploy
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


if __name__ == '__main__':
    unittest.main()
