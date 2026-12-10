#!/usr/bin/env python3
import base64
import json
import os
import re
import shlex
import sys
from urllib.parse import urlparse

try:
    from playwright.sync_api import sync_playwright
except ImportError:  # pragma: no cover - allows unit testing without Playwright installed
    sync_playwright = None

sys.path.insert(0, os.path.join(os.path.dirname(__file__)))
from ssh_utils import create_ssh_client

DEFAULT_TARGET_URL = 'https://172.16.1.11'
TOKEN_TTL_SECONDS = 300
USERNAME_RE = re.compile(r'^[A-Za-z0-9._-]{1,64}$')
LOOPBACK_HOSTS = {'127.0.0.1', 'localhost', '::1'}

# Static remote Python snippet: never interpolate untrusted values into this source.
REMOTE_TOKEN_PYTHON = """
import base64
import hashlib
import hmac
import json
import os
import sys
import time
import psycopg2


def b64url(b):
    return base64.urlsafe_b64encode(b).decode('utf-8').rstrip('=')


username = os.environ['SMILE_CAPTURE_USERNAME']
conn = psycopg2.connect(os.environ['DATABASE_URL'])
try:
    cur = conn.cursor()
    try:
        cur.execute(
            'SELECT id, username, role, teacher_id, session_version, must_change_password '
            'FROM users WHERE username = %s',
            (username,),
        )
        row = cur.fetchone()
    finally:
        cur.close()
finally:
    conn.close()

if not row:
    sys.stderr.write(f"Account '{username}' was not found.\\n")
    sys.exit(1)

uid, uname, role, tid, sversion, must_change_password = row
if must_change_password:
    sys.stderr.write(
        f"Account '{uname}' has must_change_password=true. "
        "Refusing to mutate production user state; use a dedicated read-only demo account "
        "or the local client/demo.html harness instead.\\n"
    )
    sys.exit(2)

now = int(time.time())
header = b64url(json.dumps({'alg': 'HS256', 'typ': 'JWT'}).encode('utf-8'))
payload = b64url(json.dumps({
    'id': str(uid),
    'username': uname,
    'role': role,
    'teacherId': tid,
    'sessionVersion': sversion,
    'mustChangePassword': False,
    'iat': now,
    'exp': now + 300,
}).encode('utf-8'))

sig = b64url(
    hmac.new(
        os.environ['JWT_SECRET'].encode('utf-8'),
        f'{header}.{payload}'.encode('utf-8'),
        hashlib.sha256,
    ).digest()
)
print(f'{header}.{payload}.{sig}')
""".strip()


def validate_username(username: str) -> str:
    if not isinstance(username, str) or not USERNAME_RE.fullmatch(username):
        raise ValueError(
            f"Invalid username {username!r}: expected 1-64 characters matching [A-Za-z0-9._-]"
        )
    return username


def resolve_target_url(raw_url: str | None = None):
    url = (raw_url if raw_url is not None else os.environ.get('SMILE_BASE_URL', DEFAULT_TARGET_URL)).strip()
    parsed = urlparse(url)
    scheme = parsed.scheme.lower()
    hostname = parsed.hostname

    if not hostname:
        raise ValueError(f"Invalid target URL {url!r}: missing hostname")

    if scheme == 'https':
        return url, hostname, True

    if scheme == 'http' and hostname in LOOPBACK_HOSTS:
        return url, hostname, False

    raise ValueError(
        f"Refusing insecure target URL {url!r}: HTTPS is required for non-loopback targets "
        "(http:// is only allowed for 127.0.0.1, localhost, or ::1)."
    )


def build_remote_token_script(username: str) -> str:
    quoted_username = shlex.quote(username)
    quoted_python = shlex.quote(REMOTE_TOKEN_PYTHON)
    return (
        "set -e\n"
        "export DATABASE_URL=$(grep -E \"^DATABASE_URL=\" /opt/smile/.env | cut -d= -f2- | tr -d '\"' | tr -d '\\r')\n"
        "export JWT_SECRET=$(grep -E \"^JWT_SECRET=\" /opt/smile/.env | cut -d= -f2- | tr -d '\"' | tr -d '\\r')\n"
        f"export SMILE_CAPTURE_USERNAME={quoted_username}\n\n"
        f"python3 -c {quoted_python}\n"
    )


def get_real_token(username='ofj'):
    username = validate_username(username)
    host = os.environ.get('PROXMOX_HOST', '172.16.1.54')
    user = os.environ.get('PROXMOX_USER', 'root')
    password = os.environ.get('PROXMOX_PASSWORD')
    ssh = create_ssh_client()
    key_file = os.path.expanduser('~/.ssh/id_ed25519')
    if password:
        ssh.connect(host, username=user, password=password, timeout=10)
    elif os.path.exists(key_file):
        ssh.connect(host, username=user, key_filename=key_file, timeout=10)
    else:
        raise ValueError("PROXMOX_PASSWORD or SSH key ~/.ssh/id_ed25519 must be present")

    try:
        script = build_remote_token_script(username)
        b64 = base64.b64encode(script.encode('utf-8')).decode('ascii')
        cmd = f'pct exec 115 -- bash -c "echo {b64} | base64 -d | bash"'
        _stdin, stdout, stderr = ssh.exec_command(cmd)
        token = stdout.read().decode('utf-8').strip()
        stderr_text = stderr.read().decode('utf-8', errors='replace').strip()
        channel = getattr(stdout, 'channel', None)
        exit_status = (
            channel.recv_exit_status()
            if channel is not None and hasattr(channel, 'recv_exit_status')
            else 0
        )
    finally:
        ssh.close()

    if exit_status != 0 or not token or token == 'NO_USER':
        raise RuntimeError(stderr_text or f"Failed to mint session token for account '{username}'")
    return token


def capture_screenshots(username: str | None = None, base_url: str | None = None):
    if sync_playwright is None:
        raise ImportError("playwright is required to run capture_screenshots()")

    account = validate_username(
        username if username is not None else os.environ.get('SMILE_CAPTURE_USERNAME', 'ofj')
    )
    target_url, cookie_domain, is_https = resolve_target_url(base_url)
    token = get_real_token(account)
    img_dir = os.path.abspath('docs/screenshots')
    os.makedirs(img_dir, exist_ok=True)

    with sync_playwright() as p:
        browser = p.chromium.launch(channel='msedge', headless=True)
        context = browser.new_context(
            viewport={'width': 1480, 'height': 920},
            ignore_https_errors=False,
        )
        context.add_cookies([{
            'name': 'smile_session',
            'value': token,
            'domain': cookie_domain,
            'path': '/',
            'httpOnly': True,
            'secure': is_https,
            'sameSite': 'Strict'
        }])
        page = context.new_page()
        tour_key = json.dumps(f'smile_tour_seen_{account}')
        page.add_init_script(f"""
            localStorage.setItem({tour_key}, 'true');
            localStorage.setItem('smile-theme', 'dark');
        """)

        page.goto(target_url, wait_until='networkidle')
        page.wait_for_timeout(2000)
        
        # 1. Full interface overview (Full page, uncropped with generous margins)
        page.screenshot(path=os.path.join(img_dir, '1_overview.png'))
        page.screenshot(path=os.path.join(img_dir, '1_bewertung_overview.png'))
        print("Captured 1_overview.png & 1_bewertung_overview.png")
        
        # 2. Klassen Navigation (With generous context: Top header + Class Bar + Top of pupil view)
        page.screenshot(
            path=os.path.join(img_dir, '2_klassen_nav.png'),
            clip={'x': 0, 'y': 0, 'width': 1480, 'height': 320}
        )
        page.screenshot(
            path=os.path.join(img_dir, '2_klassen_navigation.png'),
            clip={'x': 0, 'y': 0, 'width': 1480, 'height': 320}
        )
        print("Captured 2_klassen_nav.png & 2_klassen_navigation.png")
        
        # 3. Schülerliste (Left column in full height with class navigation and right column context)
        page.screenshot(
            path=os.path.join(img_dir, '3_schuelerliste.png'),
            clip={'x': 0, 'y': 60, 'width': 780, 'height': 820}
        )
        print("Captured 3_schuelerliste.png")
        
        # 4. Quick Rating & Pupil Header (Entire right observation panel in context)
        page.screenshot(
            path=os.path.join(img_dir, '4_quick_rating.png'),
            clip={'x': 340, 'y': 70, 'width': 1130, 'height': 560}
        )
        page.screenshot(
            path=os.path.join(img_dir, '3_quick_rating.png'),
            clip={'x': 340, 'y': 70, 'width': 1130, 'height': 560}
        )
        print("Captured 4_quick_rating.png")
        
        # 5. Open Beobachtungsbogen accordion and capture criteria with full breathing room
        chevron = page.locator('button:has-text("Beobachtungsbogen")').first
        if chevron.is_visible():
            chevron.click()
            page.wait_for_timeout(1000)
        
        # Full page with open accordion
        page.screenshot(path=os.path.join(img_dir, '4_beobachtungsbogen_open.png'))
        print("Captured 4_beobachtungsbogen_open.png")
        
        # Detailed raster with header and ample space around
        page.screenshot(
            path=os.path.join(img_dir, '5_kriterien_raster.png'),
            clip={'x': 340, 'y': 150, 'width': 1130, 'height': 750}
        )
        print("Captured 5_kriterien_raster.png")
        
        # 6. Switch to class 2B (which has multiple subjects: D, BFUR, BFUD, BUB)
        btn_2b = page.locator('button:has-text("2B")').first
        if btn_2b.is_visible():
            btn_2b.click()
            page.wait_for_timeout(2000)
            page.screenshot(
                path=os.path.join(img_dir, '6_multi_subject_2b.png'),
                clip={'x': 0, 'y': 0, 'width': 1480, 'height': 520}
            )
            print("Captured 6_multi_subject_2b.png")

        browser.close()

if __name__ == '__main__':
    capture_screenshots()
