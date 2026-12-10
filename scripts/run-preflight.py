#!/usr/bin/env python3
"""
Run docs/PREFLIGHT-admin-actor.sql against LXC 115 database.
Read-only inspection: changes nothing.
"""
import os
import sys

if sys.platform == "win32":
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')

sys.path.insert(0, os.path.dirname(__file__))
from ssh_utils import (
    SSHConfigurationError,
    connect_proxmox_ssh,
    exec_lxc_script,
    load_proxmox_config,
)

config = load_proxmox_config()
CID = config.container_id

try:
    ssh = connect_proxmox_ssh(config)
except SSHConfigurationError as exc:
    print(str(exc), file=sys.stderr)
    sys.exit(1)

try:
    sql_path = os.path.join(os.path.dirname(__file__), '..', 'docs', 'PREFLIGHT-admin-actor.sql')
    with open(sql_path, 'r', encoding='utf-8') as f:
        sql_content = f.read()

    script = f"""set -e
export DATABASE_URL=$(grep -E '^DATABASE_URL=' /opt/smile/.env | cut -d= -f2- | tr -d '"')
export PGCONNECT_TIMEOUT=5
export LC_ALL=C
psql "$DATABASE_URL" << 'SQL_PREFLIGHT_EOF'
{sql_content}
SQL_PREFLIGHT_EOF
"""
    
    print('=== Executing PREFLIGHT-admin-actor.sql on LXC 115 ===\n')
    rc, out, err = exec_lxc_script(ssh, CID, script, timeout=60)
    
    if out.strip():
        print(out.strip())
    if rc != 0 and err.strip():
        print('[stderr]', err.strip())
    print(f'\n[preflight exit code: {rc}]')

finally:
    ssh.close()
