"""
SSH connection utilities with strict host key verification and shared Proxmox helpers.
"""
from __future__ import annotations

import base64
import getpass
import os
import re
import shlex
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    import paramiko
else:
    try:
        import paramiko
    except ImportError:  # pragma: no cover - optional for local dry-run without SSH
        paramiko = None  # type: ignore[assignment]

DEFAULT_PROXMOX_HOST = '172.16.1.54'
DEFAULT_PROXMOX_USER = 'root'
DEFAULT_LXC_CONTAINER_ID = '115'
DEFAULT_SSH_KEY_PATH = '~/.ssh/id_ed25519'
DEFAULT_SSH_TIMEOUT = 20

_CONTAINER_ID_RE = re.compile(r'[0-9]+', re.ASCII)
_PCT_SUBCOMMAND_RE = re.compile(r'[a-z][a-z0-9-]*', re.ASCII)


class SSHConfigurationError(ValueError):
    """Raised when required Proxmox SSH authentication credentials are missing."""


def validate_container_id(container_id: str) -> str:
    """Validate that ``container_id`` is a non-empty ASCII-digit LXC container ID."""
    if not isinstance(container_id, str) or _CONTAINER_ID_RE.fullmatch(container_id) is None:
        raise ValueError(
            f'Invalid LXC_CONTAINER_ID {container_id!r}: '
            'must be a non-empty ASCII integer (digits 0-9 only)'
        )
    return container_id


@dataclass(frozen=True)
class ProxmoxConfig:
    host: str
    user: str
    password: str | None
    container_id: str
    key_file: str

    def __post_init__(self) -> None:
        validate_container_id(self.container_id)


def load_proxmox_config(
    env: Mapping[str, str] | None = None,
    *,
    key_file: str | None = None,
) -> ProxmoxConfig:
    """Load Proxmox host, user, password, container ID, and SSH key path defaults."""
    source = os.environ if env is None else env
    container_id = validate_container_id(
        source.get('LXC_CONTAINER_ID', DEFAULT_LXC_CONTAINER_ID)
    )
    return ProxmoxConfig(
        host=source.get('PROXMOX_HOST', DEFAULT_PROXMOX_HOST),
        user=source.get('PROXMOX_USER', DEFAULT_PROXMOX_USER),
        password=source.get('PROXMOX_PASSWORD'),
        container_id=container_id,
        key_file=os.path.expanduser(key_file or DEFAULT_SSH_KEY_PATH),
    )


def _require_paramiko():
    if paramiko is None:
        raise ModuleNotFoundError(
            'paramiko is required for SSH operations',
            name='paramiko',
        )
    return paramiko


def create_ssh_client(known_hosts_file: str | None = None) -> paramiko.SSHClient:
    """
    Create a Paramiko SSHClient configured with strict host key verification.
    
    Loads system host keys (~/.ssh/known_hosts), optional custom host keys file,
    or the path specified by the SSH_KNOWN_HOSTS environment variable.
    Enforces RejectPolicy to reject unknown host keys.
    """
    pm = _require_paramiko()
    client = pm.SSHClient()
    client.load_system_host_keys()

    custom_hosts = known_hosts_file or os.environ.get('SSH_KNOWN_HOSTS')
    if custom_hosts and os.path.exists(custom_hosts):
        client.load_host_keys(custom_hosts)

    client.set_missing_host_key_policy(pm.RejectPolicy())
    return client


def connect_proxmox_ssh(
    config: ProxmoxConfig | None = None,
    *,
    timeout: int | float = DEFAULT_SSH_TIMEOUT,
    known_hosts_file: str | None = None,
    interactive_fallback: bool = False,
    password_prompt: Callable[[str], str] | None = None,
) -> paramiko.SSHClient:
    """
    Open a strictly verified SSH connection to the configured Proxmox host.

    Authenticates with ``PROXMOX_PASSWORD`` when provided, otherwise falls back to
    ``~/.ssh/id_ed25519`` (or ``config.key_file``). When ``interactive_fallback`` is
    enabled and SSH key authentication is rejected, prompts for a password via
    ``getpass.getpass`` (or ``password_prompt``) and reconnects.
    """
    cfg = config if config is not None else load_proxmox_config()
    has_key = os.path.exists(cfg.key_file)
    if not cfg.password and not has_key:
        raise SSHConfigurationError(
            f'PROXMOX_PASSWORD not set and {DEFAULT_SSH_KEY_PATH} not found'
        )

    connect_kwargs: dict[str, object] = {'timeout': timeout}
    if cfg.password:
        connect_kwargs['password'] = cfg.password
    else:
        connect_kwargs['key_filename'] = cfg.key_file

    pm = _require_paramiko()
    client = create_ssh_client(known_hosts_file=known_hosts_file)
    try:
        client.connect(cfg.host, username=cfg.user, **connect_kwargs)
        return client
    except pm.AuthenticationException:
        client.close()
        if not interactive_fallback or cfg.password or not has_key:
            raise
        prompt_fn = password_prompt or getpass.getpass
        prompted_password = prompt_fn(
            f'SSH key authentication failed. Enter SSH password for {cfg.user}@{cfg.host}: '
        )
        retry_client = create_ssh_client(known_hosts_file=known_hosts_file)
        try:
            retry_client.connect(
                cfg.host,
                username=cfg.user,
                password=prompted_password,
                timeout=timeout,
            )
            return retry_client
        except Exception:
            retry_client.close()
            raise
    except Exception:
        client.close()
        raise


def exec_ssh_command(
    client: paramiko.SSHClient,
    cmd: str,
    *,
    timeout: int | float | None = 60,
) -> tuple[int, str, str]:
    """Execute a command on the SSH host and return ``(exit_code, stdout, stderr)``."""
    _, stdout, stderr = client.exec_command(cmd, timeout=timeout)
    out = stdout.read().decode('utf-8', errors='replace')
    err = stderr.read().decode('utf-8', errors='replace')
    rc = stdout.channel.recv_exit_status()
    return rc, out, err


def build_pct_command(subcommand: str, container_id: str, *args: str) -> str:
    """Build a safely quoted ``pct <subcommand> <container_id> [args...]`` command."""
    if not isinstance(subcommand, str) or _PCT_SUBCOMMAND_RE.fullmatch(subcommand) is None:
        raise ValueError(
            f'Invalid pct subcommand {subcommand!r}: '
            'must be a lowercase ASCII subcommand name'
        )
    validated_id = validate_container_id(container_id)
    return shlex.join(['pct', subcommand, validated_id, *args])


def build_pct_exec_command(container_id: str, script: str) -> str:
    """Build a base64-encoded ``pct exec`` command that runs ``script`` via bash."""
    validated_id = validate_container_id(container_id)
    b64 = base64.b64encode(script.encode('utf-8')).decode('ascii')
    return f'pct exec {validated_id} -- bash -c "echo {b64} | base64 -d | bash"'


def exec_lxc_script(
    client: paramiko.SSHClient,
    container_id: str,
    script: str,
    *,
    timeout: int | float | None = 60,
) -> tuple[int, str, str]:
    """Execute a bash script inside an LXC container using base64-encoded ``pct exec``."""
    cmd = build_pct_exec_command(container_id, script)
    return exec_ssh_command(client, cmd, timeout=timeout)

