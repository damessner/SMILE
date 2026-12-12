#!/usr/bin/env python3
"""
Read-only inspection of LXC 115 before deploying.

Deliberately does not modify anything: this script only reports.
The password is read from the environment and never written to disk.
"""
import os
import sys

if sys.platform == "win32":
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')

sys.path.insert(0, os.path.dirname(__file__))
from ssh_utils import (
    SSHConfigurationError,
    build_pct_command,
    build_pct_exec_command,
    connect_proxmox_ssh,
    exec_ssh_command,
    load_proxmox_config,
)

config = load_proxmox_config()
CID = config.container_id

try:
    ssh = connect_proxmox_ssh(config)
except SSHConfigurationError as exc:
    print(str(exc), file=sys.stderr)
    sys.exit(1)

def run(label, cmd, timeout=60):
    print(f'\n--- {label} ---')
    rc, raw_out, raw_err = exec_ssh_command(ssh, cmd, timeout=timeout)
    out = raw_out.strip()
    err = raw_err.strip()
    if out:
        print(out)
    if err:
        print('[stderr]', err)
    if rc != 0 and not out:
        print(f'[exit {rc}]')
    return rc, out

try:
    run('container status', build_pct_command('status', CID))
    run(
        'container resources (allocated)',
        f'{build_pct_command("config", CID)} | grep -E "^(cores|memory|swap|rootfs|hostname|ostype)"',
    )
    run('service status', build_pct_command('exec', CID, '--', 'systemctl', 'is-active', 'smile.service'))
    run(
        'service uptime / restart time',
        build_pct_command(
            'exec', CID, '--', 'systemctl', 'show', 'smile.service',
            '-p', 'ActiveEnterTimestamp', '-p', 'ExecMainStartTimestamp',
        ),
    )
    run('app directory', build_pct_exec_command(CID, 'ls -la /opt/smile | head -25'))
    run(
        'deployed .env presence + which keys (values redacted)',
        build_pct_exec_command(
            CID,
            """if [ -f /opt/smile/.env ]; then
  echo "  .env exists; keys present:"
  sed -E "s/=.*/=<redacted>/" /opt/smile/.env | sed "s/^/    /"
else
  echo "  NO .env at /opt/smile/.env"
fi""",
        ),
    )
    run(
        'migrations applied?',
        build_pct_exec_command(
            CID,
            """PGPASSWORD=$(grep -oP "(?<=^PGPASSWORD=).*" /etc/smile/backup.env 2>/dev/null || true)
if [ -f /opt/smile/.env ]; then
  export $(grep -E "^(DATABASE_URL)" /opt/smile/.env | xargs)
fi
psql -tAc "SELECT count(*) FROM pg_tables WHERE schemaname='public' AND tablename='__drizzle_migrations'" 2>&1 | head -3""",
        ),
    )
    run(
        'backup status: are the new backup units installed?',
        build_pct_exec_command(CID, "systemctl list-timers 'smile-*' --all --no-pager 2>&1 | head -10"),
    )
    run('rclone present?', build_pct_exec_command(CID, 'command -v rclone || echo rclone-not-installed'))
    run('disk space on container', build_pct_exec_command(CID, 'df -h / /opt 2>/dev/null | head -5'))
    run(
        'node + postgres versions in container',
        build_pct_exec_command(CID, 'node -v; pg_dump --version 2>/dev/null || echo no-pg-client'),
    )
finally:
    ssh.close()
    print('\n[inspection complete - nothing was modified]')