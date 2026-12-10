#!/usr/bin/env python3
"""Determine precisely whether migrations have been applied, and whether
re-running the migration would be a no-op or would fail."""
import base64
import os
import sys

if sys.platform == "win32":
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')

HOST = os.environ.get('PROXMOX_HOST', '172.16.1.54')
USER = os.environ.get('PROXMOX_USER', 'root')
PASSWORD = os.environ.get('PROXMOX_PASSWORD')
CID = os.environ.get('LXC_CONTAINER_ID', '115')

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from pg_env_helper import pg_env_prelude

CHECKS = [
    (
        'A. find ANY drizzle migration table, in any schema',
        '''psql "$PG_URI" -tAc "
          SELECT table_schema||'.'||table_name FROM information_schema.tables
           WHERE table_name LIKE '%drizzle%' OR table_name LIKE '%migration%'
           ORDER BY 1" 2>&1''',
    ),
    (
        'B. count tables in public (expected 17 after migration)',
        '''psql "$PG_URI" -tAc "SELECT count(*) FROM pg_tables WHERE schemaname='public'" 2>&1''',
    ),
    (
        'C. the four new unique indexes from the migration',
        '''psql "$PG_URI" -tAc "
          SELECT indexname FROM pg_indexes
           WHERE schemaname='public' AND indexname IN (
             'evaluations_round_pupil_class_subject_uidx',
             'evaluation_items_evaluation_item_uidx',
             'final_ranks_round_pupil_uidx',
             'timeout_escalations_pupil_milestone_uidx')
           ORDER BY 1" 2>&1''',
    ),
    (
        'D. columns that only the new schema defines',
        '''psql "$PG_URI" -tAc "
          SELECT table_name||'.'||column_name FROM information_schema.columns
           WHERE table_schema='public' AND (
             (table_name='users'    AND column_name='must_change_password') OR
             (table_name='evaluations' AND column_name='is_submitted')    OR
             (table_name='final_ranks'  AND column_name='votes_yes'))
           ORDER BY 1" 2>&1''',
    ),
    (
        'E. RUN_MIGRATIONS value in .env (decides if migrate() runs on boot)',
        '''grep -E '^RUN_MIGRATIONS=' /opt/smile/.env || echo "RUN_MIGRATIONS not set -> defaults to running migrations"''',
    ),
    (
        'F. is the container running as root? (file ownership check)',
        '''ls -ld /opt/smile; id -un''',
    ),
]


def build_script(inner):
    return (
        "set -e\n"
        + pg_env_prelude('/opt/smile/.env')
        + "export PGCONNECT_TIMEOUT=5\n"
        + "export LC_ALL=C\n"
        + f"{inner}\n"
    )


def main():
    key_file = os.path.expanduser('~/.ssh/id_ed25519')
    if not PASSWORD and not os.path.exists(key_file):
        print('PROXMOX_PASSWORD not set and ~/.ssh/id_ed25519 not found', file=sys.stderr)
        sys.exit(1)

    from ssh_utils import create_ssh_client

    ssh = create_ssh_client()
    connect_kwargs = {'timeout': 20}
    if PASSWORD:
        connect_kwargs['password'] = PASSWORD
    elif os.path.exists(key_file):
        connect_kwargs['key_filename'] = key_file
    ssh.connect(HOST, username=USER, **connect_kwargs)

    def run(label, inner, timeout=180):
        print(f'\n=== {label} ===')
        script = build_script(inner)
        b64 = base64.b64encode(script.encode('utf-8')).decode('ascii')
        cmd = f'pct exec {CID} -- bash -c "echo {b64} | base64 -d | bash"'
        _stdin, stdout, stderr = ssh.exec_command(cmd, timeout=timeout)
        rc = stdout.channel.recv_exit_status()
        out = stdout.read().decode('utf-8', errors='replace')
        err = stderr.read().decode('utf-8', errors='replace')
        print(out.strip())
        if rc != 0 and err.strip():
            print('[stderr]', err.strip()[:1500])
        print(f'[exit {rc}]')

    try:
        for label, inner in CHECKS:
            run(label, inner)
    finally:
        ssh.close()
        print('\n[done]')


if __name__ == '__main__':
    main()