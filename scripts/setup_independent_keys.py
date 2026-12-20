#!/usr/bin/env python3
"""
setup_independent_keys.py — Configure asymmetric RSA 4096 keypair for independent backups.

Key Isolation Architecture:
  - Private Key: stored exclusively on the Proxmox Host at /etc/smile-security/independent_backup_private.key
    (chmod 600, owned by root). NEVER copied into the LXC container.
  - Public Certificate: stored inside LXC 115 at /etc/smile/independent_backup.cert.pem
    (readable by smile:smile).
  - Storage: /var/backups/smile-independent/ on Proxmox host receives synced off-host encrypted archives.
"""
import base64
import binascii
import os
import re
import sys

sys.path.insert(0, os.path.dirname(__file__))
sys.stdout.reconfigure(encoding='utf-8')
sys.stderr.reconfigure(encoding='utf-8')
from ssh_utils import (
    connect_proxmox_ssh,
    exec_lxc_script,
    exec_ssh_command,
    load_proxmox_config,
)

config = load_proxmox_config()
CID = config.container_id

_STRICT_BASE64_RE = re.compile(r'[A-Za-z0-9+/=]+', re.ASCII)


def _validate_base64_payload(payload: str) -> str:
    """Validate that ``payload`` is a non-empty, strictly valid base64 string."""
    if _STRICT_BASE64_RE.fullmatch(payload) is None:
        raise ValueError("Invalid base64 output from LXC encryption check")
    try:
        base64.b64decode(payload, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ValueError("Invalid base64 output from LXC encryption check") from exc
    return payload

def run_host(client, cmd):
    rc, raw_out, raw_err = exec_ssh_command(client, cmd, timeout=30)
    out = raw_out.strip()
    err = raw_err.strip()
    if rc != 0:
        raise RuntimeError(f"Host command failed ({rc}): {cmd}\n{err or out}")
    return out

def run_lxc(client, script, container_id=CID):
    rc, raw_out, raw_err = exec_lxc_script(client, container_id, script, timeout=30)
    out = raw_out.strip()
    err = raw_err.strip()
    if rc != 0:
        raise RuntimeError(f"LXC command failed ({rc}):\n{err or out}")
    return out

def main():
    active_config = load_proxmox_config()
    print("Setting up asymmetric key isolation for independent backups...")
    client = connect_proxmox_ssh(active_config)

    try:
        # Step 1: Ensure directory on Proxmox host
        run_host(client, "mkdir -p /etc/smile-security /var/backups/smile-independent")
        run_host(client, "chmod 700 /etc/smile-security /var/backups/smile-independent")

        # Step 2: Generate RSA 4096 keypair on Proxmox host if not exists
        check_key = run_host(client, "test -f /etc/smile-security/independent_backup_private.key && echo exists || echo missing")
        if check_key != "exists":
            print("Generating new RSA-4096 private key and X.509 certificate on Proxmox host...")
            gen_cmd = """
            openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:4096 -out /etc/smile-security/independent_backup_private.key 2>/dev/null
            chmod 600 /etc/smile-security/independent_backup_private.key
            openssl req -new -x509 -key /etc/smile-security/independent_backup_private.key -out /etc/smile-security/independent_backup.cert.pem -days 3650 -subj "/CN=SMILE-Independent-Offsite-Backup" 2>/dev/null
            chmod 644 /etc/smile-security/independent_backup.cert.pem
            """
            run_host(client, gen_cmd)
            print("✓ RSA-4096 keypair created on Proxmox host.")
        else:
            print("✓ Existing RSA-4096 keypair found on Proxmox host.")

        # Step 3: Copy ONLY the public certificate into LXC 115
        cert_content = run_host(client, "cat /etc/smile-security/independent_backup.cert.pem")
        cert_b64 = base64.b64encode(cert_content.encode()).decode()

        install_cert_script = f"""
        set -euo pipefail
        mkdir -p /etc/smile /var/backups/smile-independent
        echo "{cert_b64}" | base64 -d > /etc/smile/independent_backup.cert.pem
        chown smile:smile /etc/smile/independent_backup.cert.pem
        chmod 644 /etc/smile/independent_backup.cert.pem

        chown smile:smile /var/backups/smile-independent
        chmod 700 /var/backups/smile-independent
        """
        run_lxc(client, install_cert_script, container_id=active_config.container_id)
        print(f"✓ Public certificate installed inside LXC {active_config.container_id} at /etc/smile/independent_backup.cert.pem")
        print("✓ Private key securely isolated on Proxmox host at /etc/smile-security/independent_backup_private.key (NOT inside LXC)")

        # Step 4: Verify roundtrip encryption between LXC (public key) and Proxmox Host (private key)
        print("Verifying asymmetric encryption roundtrip across host boundary...")
        test_enc = r"""
        set -euo pipefail
        echo "Boundary security check payload" | openssl cms -encrypt -aes-256-cbc -binary /etc/smile/independent_backup.cert.pem | base64 | tr -d '\n'
        """
        enc_b64 = _validate_base64_payload(
            run_lxc(client, test_enc, container_id=active_config.container_id)
        )

        decrypt_test_host = f"""
        set -euo pipefail
        echo "{enc_b64}" | base64 -d | openssl cms -decrypt -inkey /etc/smile-security/independent_backup_private.key
        """
        decrypted = run_host(client, decrypt_test_host)
        if "Boundary security check payload" in decrypted:
            print("✓ Boundary roundtrip verification: SUCCESS! Encryption inside LXC matches private decryption on Host.")
        else:
            raise RuntimeError("Decryption verification failed!")

        # Step 5: Setup off-host sync cron on Proxmox Host to pull independent backups automatically
        sync_script = r"""
        cat > /usr/local/bin/smile-sync-independent-backups.sh << 'EOF_SYNC'
#!/bin/bash
set -euo pipefail

DEST_DIR="/var/backups/smile-independent"
mkdir -p "$DEST_DIR"
chmod 700 "$DEST_DIR"

pct status 115 2>/dev/null | grep -q "status: running" || exit 0

while IFS= read -r -d '' f; do
  [ -n "$f" ] || continue
  fname=$(basename -- "$f")
  if [[ ! "$fname" =~ ^smile_db_[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{4}\.independent\.enc$ ]]; then
    echo "Skipping unexpected backup filename: $fname" >&2
    continue
  fi
  if [ ! -f "$DEST_DIR/$fname" ]; then
    pct pull 115 "/var/backups/smile-independent/$fname" "$DEST_DIR/$fname"
    chmod 600 -- "$DEST_DIR/$fname"
    echo "Pulled $fname to host $DEST_DIR"
  fi
done < <(pct exec 115 -- find /var/backups/smile-independent -maxdepth 1 -type f -name "smile_db_*.independent.enc" -print0 2>/dev/null || true)

# Prune files older than 14 days on host
find "$DEST_DIR" -type f -name "*.independent.enc" -mtime +14 -delete 2>/dev/null || true
EOF_SYNC
        chmod 755 /usr/local/bin/smile-sync-independent-backups.sh
        # Daily cron on host at 20:00 (after 19:30 container backup)
        echo "0 20 * * * root /usr/local/bin/smile-sync-independent-backups.sh" > /etc/cron.d/smile-sync-independent
        chmod 644 /etc/cron.d/smile-sync-independent
        """
        run_host(client, sync_script)
        print("✓ Proxmox host off-host sync cron installed at /etc/cron.d/smile-sync-independent")

    finally:
        client.close()

    print("\n✓ Independent backup security architecture is fully configured and verified.")

if __name__ == '__main__':
    main()
