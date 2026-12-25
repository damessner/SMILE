#!/usr/bin/env python3
"""
Safely reset production LXC 115 database to defaults:
- Pre-reset backup (pg_dump) taken before any modification
- Truncate all ratings, evaluations, final ranks, locks, cards, and timeouts
- Reset all teacher accounts to initial bootstrap password with mustChangePassword=true
- Keep master data (teachers, pupils, classes, assignments, rubrics, timetable) intact
- Restart smile.service and verify health

Usage:
  python scripts/reset_lxc_defaults.py --yes
"""
import os
import shlex
import sys
import time

if sys.platform == "win32":
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    sys.stderr.reconfigure(encoding='utf-8', errors='replace')

sys.path.insert(0, os.path.dirname(__file__))
from ssh_utils import (
    SSHConfigurationError,
    build_pct_command,
    connect_proxmox_ssh,
    exec_lxc_script,
    exec_ssh_command,
    load_proxmox_config,
)


def build_backup_dir_command(container_id: str) -> str:
    return build_pct_command(
        "exec",
        container_id,
        "--",
        "bash",
        "-c",
        "umask 077 && mkdir -p /var/backups/smile && chown postgres:postgres /var/backups/smile && chmod 700 /var/backups/smile",
    )


def build_pg_dump_command(container_id: str, backup_file: str) -> str:
    quoted_backup_file = shlex.quote(backup_file)
    dump_cmd = (
        f"umask 077 && pg_dump -Fc smile_db -f {quoted_backup_file}"
        f" && chmod 600 {quoted_backup_file}"
    )
    return build_pct_command(
        "exec",
        container_id,
        "--",
        "sudo",
        "-u",
        "postgres",
        "bash",
        "-c",
        dump_cmd,
    )


def main() -> None:
    import paramiko

    config = load_proxmox_config()
    host = config.host
    user = config.user
    cid = config.container_id

    if '--yes' not in sys.argv:
        print(
            "REFUSING: this truncates evaluations, cards, timeouts and audit_logs on the\n"
            "configured LXC and resets every non-admin password. Re-run with --yes after\n"
            "confirming PROXMOX_HOST and LXC_CONTAINER_ID point at the intended system.",
            file=sys.stderr,
        )
        sys.exit(2)

    try:
        ssh = connect_proxmox_ssh(config, interactive_fallback=True)
    except (SSHConfigurationError, paramiko.AuthenticationException, paramiko.SSHException) as exc:
        raise SystemExit(
            f"SSH authentication to {user}@{host} failed. Set PROXMOX_PASSWORD or "
            f"install the SSH key at {config.key_file}."
        ) from exc

    def run(cmd, timeout=60):
        rc, out, err = exec_ssh_command(ssh, cmd, timeout=timeout)
        return rc, out.strip(), err.strip()

    def run_lxc(script, timeout=60):
        rc, out, err = exec_lxc_script(ssh, cid, script, timeout=timeout)
        return rc, out.strip(), err.strip()

    try:
        print(f"=== SMILE LXC {cid} Reset to Default ===")

        # 1. Verify container status
        rc, out, err = run(build_pct_command("status", cid))
        if rc != 0 or "status: running" not in out:
            print(f"Error: Container {cid} is not running: {out} {err}")
            sys.exit(1)
        print(f"✓ Container {cid} is running.")

        # 2. Safety Backup
        backup_file = f"/var/backups/smile/smile_db_pre_reset_{time.strftime('%Y%m%d_%H%M%S')}.dump"
        print(f"Creating safety database backup inside container: {backup_file}...")
        rc, out, err = run(build_backup_dir_command(cid))
        if rc != 0:
            print(f"Error: Could not prepare backup directory: {err}")
            sys.exit(1)
        rc, out, err = run(build_pg_dump_command(cid, backup_file))
        if rc != 0:
            print(f"Error: Database backup failed: {err}")
            sys.exit(1)
        print(f"✓ Safety backup created: {backup_file}")

        # 3. Execute reset script inside container using Node.js and .env
        print("Executing database reset inside container...")
        reset_script = r"""
set -euo pipefail
cd /opt/smile

node -e '
const fs = require("fs");
const bcrypt = require("bcryptjs");
const { Client } = require("pg");

const envContent = fs.readFileSync(".env", "utf8");
let databaseUrl = "";
let initialPassword = "";

for (const line of envContent.split("\n")) {
  const trimmed = line.trim();
  if (trimmed.startsWith("DATABASE_URL=")) {
    databaseUrl = trimmed.substring("DATABASE_URL=".length).replace(/^["\x27]|["\x27]$/g, "");
  }
  if (trimmed.startsWith("INITIAL_USER_PASSWORD=")) {
    initialPassword = trimmed.substring("INITIAL_USER_PASSWORD=".length).replace(/^["\x27]|["\x27]$/g, "");
  }
}

if (!databaseUrl) {
  console.error("DATABASE_URL not found in .env");
  process.exit(1);
}
if (!initialPassword) {
  console.error("INITIAL_USER_PASSWORD not found in .env");
  process.exit(1);
}

async function reset() {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  console.log("Connected to database.");

  const hash = await bcrypt.hash(initialPassword, 12);

  await client.query("BEGIN");
  try {
    // Truncate all rating, conference, card, and timeout data
    await client.query(`
      TRUNCATE
        evaluation_items,
        evaluations,
        final_ranks,
        class_round_locks,
        behavior_cards,
        pupil_behavior_actions,
        timeout_escalations,
        timeout_incidents,
        password_resets,
        audit_logs
      RESTART IDENTITY CASCADE;
    `);

    // Unlock observation rounds
    await client.query("UPDATE observation_rounds SET is_locked = false;");

    // Reset all teacher accounts to initial bootstrap password & mustChangePassword
    const userRes = await client.query(
      "UPDATE users SET password_hash = $1, must_change_password = true, password_issued_at = now(), session_version = session_version + 1 WHERE role != \x27admin\x27 RETURNING username;",
      [hash]
    );

    await client.query("COMMIT");
    console.log(`Reset ${userRes.rowCount} teacher accounts to initial password.`);
    console.log("All evaluations, items, final ranks, cards, timeouts, and logs truncated.");
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("Reset failed, rolled back:", err);
    process.exit(1);
  } finally {
    await client.end();
  }
}

reset();
'
"""
        rc, out, err = run_lxc(reset_script)
        if rc != 0:
            print(f"Error executing reset:\n{out}\n{err}")
            sys.exit(1)
        print(out)

        # 4. Restart smile.service
        print("Restarting smile.service...")
        rc, out, err = run(build_pct_command("exec", cid, "--", "systemctl", "restart", "smile.service"))
        if rc != 0:
            print(f"Warning: systemctl restart returned {rc}: {err}")

        time.sleep(2)
        rc, out, err = run(build_pct_command("exec", cid, "--", "systemctl", "is-active", "smile.service"))
        print(f"Service status: {out}")

        # 5. Verification counts
        print("\nVerifying database state...")
        verify_script = """
su - postgres -c 'psql -d smile_db -tAc "
SELECT
  (SELECT count(*) FROM evaluations) AS evals,
  (SELECT count(*) FROM final_ranks) AS ranks,
  (SELECT count(*) FROM behavior_cards) AS cards,
  (SELECT count(*) FROM timeout_incidents) AS timeouts,
  (SELECT count(*) FROM users WHERE must_change_password = false AND role != \x27admin\x27) AS logged_in_teachers,
  (SELECT count(*) FROM users WHERE role != \x27admin\x27) AS total_teachers,
  (SELECT count(*) FROM pupils) AS pupils,
  (SELECT count(*) FROM school_classes) AS classes;
"'
"""
        rc, out, err = run_lxc(verify_script)
        if rc == 0 and out:
            parts = [p.strip() for p in out.split('|')]
            if len(parts) >= 8:
                print(f"  - Evaluations: {parts[0]}")
                print(f"  - Final Ranks: {parts[1]}")
                print(f"  - Behavior Cards: {parts[2]}")
                print(f"  - Timeouts: {parts[3]}")
                print(f"  - Logged-in Teachers: {parts[4]} (expected 0)")
                print(f"  - Total Teacher Accounts (reset): {parts[5]}")
                print(f"  - Preserved Pupils: {parts[6]}")
                print(f"  - Preserved Classes: {parts[7]}")

        print(f"\n✓ Production LXC {cid} reset completed successfully!")

    finally:
        ssh.close()


if __name__ == '__main__':
    main()
