#!/usr/bin/env python3
"""
Interactive helper to authorize Microsoft 365 OneDrive via rclone,
query the tenant's drive_id & drive_type from Graph API,
and generate the exact /etc/smile/rclone.conf configuration.
"""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.parse
import urllib.request
import webbrowser

LOCALHOST_HOSTS = frozenset({"localhost", "127.0.0.1", "::1"})
SENSITIVE_TOKEN_MARKERS = ("access_token", "refresh_token", "id_token")
URL_PATTERN = re.compile(r'https?://[^\s"\'<>]+')


def parse_args(argv=None):
    parser = argparse.ArgumentParser(
        description=(
            "Authorize Microsoft 365 OneDrive via rclone and write a "
            "0600-protected rclone.conf outside the repository."
        )
    )
    parser.add_argument(
        "-o",
        "--output",
        help=(
            "Destination path for the generated rclone.conf "
            "(defaults to a user-private config directory outside the repo)."
        ),
    )
    parser.add_argument(
        "--print-secrets",
        action="store_true",
        help="Print the raw rclone.conf (including OAuth tokens) to stdout.",
    )
    return parser.parse_args(argv)


def find_rclone_binary():
    rclone_paths = [
        os.path.expandvars(
            r"%LOCALAPPDATA%\Microsoft\WinGet\Packages\Rclone.Rclone_Microsoft.Winget.Source_8wekyb3d8bbwe\rclone-v1.75.1-windows-amd64\rclone.exe"
        ),
        shutil.which("rclone"),
    ]
    for path in rclone_paths:
        if path and os.path.exists(path):
            return path
    return None


def is_valid_auth_url(url: str) -> bool:
    """Return True only for http(s) localhost authorization URLs."""
    if not url or any(ord(ch) <= 0x20 or ch in "\"'<>" for ch in url):
        return False

    try:
        parsed = urllib.parse.urlparse(url)
        # Access .port to validate port syntax/range if present.
        _ = parsed.port
    except ValueError:
        return False

    if parsed.scheme not in ("http", "https"):
        return False
    if parsed.username is not None or parsed.password is not None:
        return False
    hostname = (parsed.hostname or "").lower()
    return hostname in LOCALHOST_HOSTS


def should_redact_line(line: str, in_token_block: bool):
    """Determine whether a streamed rclone output line should be redacted."""
    if "paste the following" in line.lower() and "--->" in line:
        return False, True
    if "<---end paste" in line.lower():
        return False, False
    if in_token_block:
        return True, True
    lowered = line.lower()
    if any(marker in lowered for marker in SENSITIVE_TOKEN_MARKERS):
        return True, False
    return False, False


def get_default_output_path() -> str:
    """Return a user-private path outside the repository for the generated config."""
    if sys.platform == "win32":
        base_dir = (
            os.environ.get("LOCALAPPDATA")
            or os.environ.get("USERPROFILE")
            or os.path.expanduser("~")
        )
    else:
        base_dir = os.environ.get("XDG_CONFIG_HOME") or os.path.join(
            os.path.expanduser("~"), ".config"
        )
    return os.path.join(base_dir, "smile", "generated_rclone.conf")


def write_secure_config(path: str, content: str) -> str:
    """Write rclone configuration atomically with owner-only 0o600 permissions."""
    resolved_path = os.path.abspath(os.path.expanduser(path))
    parent_dir = os.path.dirname(resolved_path)
    if parent_dir:
        os.makedirs(parent_dir, mode=0o700, exist_ok=True)

    flags = os.O_WRONLY | os.O_CREAT | os.O_TRUNC | getattr(os, "O_NOFOLLOW", 0)
    fd = os.open(resolved_path, flags, 0o600)
    try:
        if hasattr(os, "fchmod"):
            os.fchmod(fd, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            fd = None
            f.write(content)
    finally:
        if fd is not None:
            os.close(fd)

    os.chmod(resolved_path, 0o600)
    return resolved_path


def main(argv=None) -> int:
    if sys.platform == "win32":
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")

    args = parse_args(argv)
    rclone_bin = find_rclone_binary()
    if not rclone_bin:
        print("Error: rclone executable not found.", file=sys.stderr, flush=True)
        return 1

    print(f"Using rclone binary: {rclone_bin}", flush=True)
    print("Starting 'rclone authorize onedrive'...", flush=True)

    # Spawn process with line-by-line streaming
    proc = subprocess.Popen(
        [rclone_bin, "authorize", "onedrive"],
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        bufsize=1,
    )

    all_output = []
    token_blob = None
    url_opened = False
    in_token_block = False

    assert proc.stdout is not None
    for line in iter(proc.stdout.readline, ""):
        line_clean = line.rstrip()
        all_output.append(line_clean)

        redact, in_token_block = should_redact_line(line_clean, in_token_block)
        if redact:
            print("[REDACTED OAuth token output]", flush=True)
        else:
            print(line_clean, flush=True)

        # Detect localhost authorization URL and open in browser
        if not url_opened:
            for candidate_url in URL_PATTERN.findall(line_clean):
                if not is_valid_auth_url(candidate_url):
                    continue
                print(
                    f"\n[ACTION REQUIRED] Opening browser at:\n{candidate_url}\n",
                    flush=True,
                )
                url_opened = True
                try:
                    opened = webbrowser.open(candidate_url)
                    if not opened:
                        print(
                            "Could not open browser automatically. "
                            "Please open the authorization URL above manually.",
                            flush=True,
                        )
                except (webbrowser.Error, OSError) as e:
                    print(
                        f"Could not open browser automatically ({e}). "
                        "Please open the authorization URL above manually.",
                        flush=True,
                    )
                break

        # Detect token JSON
        if (
            line_clean.startswith("{")
            and line_clean.endswith("}")
            and "access_token" in line_clean
        ):
            token_blob = line_clean

    proc.stdout.close()
    return_code = proc.wait()

    if return_code != 0:
        print(
            f"\nrclone authorize exited with code {return_code}",
            file=sys.stderr,
            flush=True,
        )
        return return_code

    if not token_blob:
        # Try reconstructing from all output lines
        joined = "\n".join(all_output)
        match = re.search(r'(\{[\s\S]*?"access_token"[\s\S]*?\})', joined)
        if match:
            token_blob = match.group(1).replace("\n", " ").strip()

    if not token_blob:
        print(
            "Error: Could not extract access token JSON from rclone output.",
            file=sys.stderr,
            flush=True,
        )
        return 1

    print("\n--- Step 1/2: OAuth authorization succeeded! ---", flush=True)

    try:
        token_data = json.loads(token_blob)
        access_token = token_data.get("access_token")
    except (json.JSONDecodeError, AttributeError, ValueError) as e:
        print(f"Failed to parse token JSON: {e}", file=sys.stderr, flush=True)
        return 1

    print(
        "--- Step 2/2: Querying Microsoft Graph API for drive_id & drive_type ---",
        flush=True,
    )
    req = urllib.request.Request(
        "https://graph.microsoft.com/v1.0/me/drive",
        headers={"Authorization": f"Bearer {access_token}"},
    )

    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            drive_info = json.loads(resp.read().decode("utf-8"))
    except (urllib.error.URLError, json.JSONDecodeError, ValueError, OSError) as e:
        print(
            f"Warning: Failed to query /me/drive via Graph API: {e}",
            file=sys.stderr,
            flush=True,
        )
        drive_info = {}

    drive_id = drive_info.get("id", "")
    drive_type = drive_info.get("driveType", "business")
    user_email = drive_info.get("owner", {}).get("user", {}).get(
        "email"
    ) or drive_info.get("owner", {}).get("user", {}).get("displayName", "")

    print(f"\nAccount confirmed: {user_email}")
    print(f"Drive ID: {drive_id}")
    print(f"Drive Type: {drive_type}")

    config_text = f"""[m365]
type = onedrive
token = {token_blob}
drive_id = {drive_id}
drive_type = {drive_type}
"""

    target_path = args.output or get_default_output_path()
    out_config_path = write_secure_config(target_path, config_text)

    print(f"\nConfiguration successfully saved (mode 0600) to: {out_config_path}")

    print("\nTesting connection with 'rclone lsd m365:'...")
    test_res = subprocess.run(
        [rclone_bin, "lsd", "m365:", "--config", out_config_path, "--timeout", "30s"],
        capture_output=True,
        text=True,
        check=False,
    )

    if test_res.returncode == 0:
        print("Connection test successful! Folders found on OneDrive:")
        print(test_res.stdout.strip())
    else:
        print(f"Connection test warning:\n{test_res.stderr.strip()}", file=sys.stderr)

    print("\n" + "=" * 60)
    print("READY FOR /etc/smile/rclone.conf ON LXC 115:")
    print("=" * 60)
    if args.print_secrets:
        print(config_text.strip())
    else:
        print(f"Config file saved securely at: {out_config_path}")
        print(
            "Copy this file to /etc/smile/rclone.conf on LXC 115 and ensure "
            "permissions are 0600 (e.g. chmod 600 /etc/smile/rclone.conf)."
        )
        print(
            "OAuth tokens were omitted from stdout. Re-run with --print-secrets "
            "only if you explicitly need the raw config printed."
        )
    print("=" * 60)
    return 0


if __name__ == "__main__":
    sys.exit(main())
