#!/usr/bin/env python3
"""
Run docs/PREFLIGHT-admin-actor.sql against LXC 115 database.
Read-only inspection: changes nothing.
"""
import os
import sys

if sys.platform == "win32":
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from pg_env_helper import pg_env_prelude


def build_preflight_script(sql_content):
    return (
        "set -e\n"
        + pg_env_prelude('/opt/smile/.env')
        + "export PGCONNECT_TIMEOUT=5\n"
        + "export LC_ALL=C\n"
        + 'psql "$PG_URI" << \'SQL_PREFLIGHT_EOF\'\n'
        + f"{sql_content}\n"
        + "SQL_PREFLIGHT_EOF\n"
    )


def main():
    from ssh_utils import (
        SSHConfigurationError,
        connect_proxmox_ssh,
        exec_lxc_script,
        load_proxmox_config,
    )

    config = load_proxmox_config()
    try:
        ssh = connect_proxmox_ssh(config)
    except SSHConfigurationError as exc:
        print(str(exc), file=sys.stderr)
        sys.exit(1)

    try:
        sql_path = os.path.join(os.path.dirname(__file__), '..', 'docs', 'PREFLIGHT-admin-actor.sql')
        with open(sql_path, 'r', encoding='utf-8') as f:
            sql_content = f.read()

        script = build_preflight_script(sql_content)

        print(f'=== Executing PREFLIGHT-admin-actor.sql on LXC {config.container_id} ===\n')
        rc, out, err = exec_lxc_script(ssh, config.container_id, script, timeout=60)

        if out.strip():
            print(out.strip())
        if rc != 0 and err.strip():
            print('[stderr]', err.strip())
        print(f'\n[preflight exit code: {rc}]')

    finally:
        ssh.close()


if __name__ == '__main__':
    main()
