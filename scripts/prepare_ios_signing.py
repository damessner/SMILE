"""
Helper script to generate iOS distribution signing keys and package .p12 certificates
without needing a Mac.

Usage:
  uv run --with cryptography python scripts/prepare_ios_signing.py generate-csr
  uv run --with cryptography python scripts/prepare_ios_signing.py bundle-p12

Passphrases are read from SMILE_KEY_PASSWORD / SMILE_P12_PASSWORD environment
variables or prompted securely via getpass (never passed as CLI arguments).
"""

import os
import sys
import base64
import getpass
from pathlib import Path

try:
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.serialization import pkcs12
    from cryptography import x509
    from cryptography.x509.oid import NameOID
except ImportError:
    print("Error: cryptography library not found. Run with:")
    print("  uv run --with cryptography python scripts/prepare_ios_signing.py ...")
    sys.exit(1)

SIGNING_DIR = Path("ios_signing")
KEY_PATH = SIGNING_DIR / "smile_distribution.key"
USER_DOWNLOADS = Path(os.environ.get("USERPROFILE") or Path.home()) / "Downloads"


def _ensure_signing_dir() -> None:
    SIGNING_DIR.mkdir(mode=0o700, parents=True, exist_ok=True)
    if os.name == "posix":
        os.chmod(SIGNING_DIR, 0o700)


def _write_sensitive_bytes(path: Path, data: bytes) -> None:
    flags = os.O_WRONLY | os.O_CREAT | os.O_TRUNC
    if hasattr(os, "O_BINARY"):
        flags |= os.O_BINARY
    fd = os.open(path, flags, 0o600)
    try:
        if os.name == "posix":
            os.fchmod(fd, 0o600)
        with os.fdopen(fd, "wb") as f:
            fd = -1
            f.write(data)
    finally:
        if fd != -1:
            os.close(fd)
    if os.name == "posix":
        os.chmod(path, 0o600)


def _write_sensitive_text(path: Path, text: str) -> None:
    _write_sensitive_bytes(path, text.encode("utf-8"))


def _read_secret(env_var: str, prompt: str, label: str) -> str:
    if env_var in os.environ:
        secret = os.environ[env_var]
    else:
        secret = getpass.getpass(prompt)
    if not secret:
        print(f"Error: {label} must not be empty.", file=sys.stderr)
        sys.exit(1)
    return secret


_PEM_PRIVATE_KEY_HEADER = b"-----BEGIN " + b"PRIVATE KEY-----"
_PEM_RSA_PRIVATE_KEY_HEADER = b"-----BEGIN RSA " + b"PRIVATE KEY-----"


def _is_unencrypted_pem_key(key_bytes: bytes) -> bool:
    if _PEM_PRIVATE_KEY_HEADER in key_bytes:
        return True
    if _PEM_RSA_PRIVATE_KEY_HEADER in key_bytes and b"ENCRYPTED" not in key_bytes:
        return True
    return False


def generate_csr(key_password: str | None = None):
    if key_password is None:
        key_password = _read_secret(
            "SMILE_KEY_PASSWORD",
            "Enter private key encryption passphrase: ",
            "Private key passphrase",
        )
    elif not key_password:
        print("Error: Private key passphrase must not be empty.", file=sys.stderr)
        sys.exit(1)

    _ensure_signing_dir()

    print("[1/2] Generating 2048-bit RSA Private Key...")
    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)

    encrypted_key_bytes = private_key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.BestAvailableEncryption(key_password.encode("utf-8")),
    )
    _write_sensitive_bytes(KEY_PATH, encrypted_key_bytes)
    print(f"  -> Saved encrypted private key to: {KEY_PATH}")

    print("[2/2] Generating Certificate Signing Request (CSR)...")
    csr = (
        x509.CertificateSigningRequestBuilder()
        .subject_name(
            x509.Name(
                [
                    x509.NameAttribute(NameOID.COMMON_NAME, "David Messner (SMILE)"),
                    x509.NameAttribute(NameOID.ORGANIZATION_NAME, "Mittelschule Telfs Dr. Aloys Weissenbach"),
                    x509.NameAttribute(NameOID.COUNTRY_NAME, "AT"),
                ]
            )
        )
        .sign(private_key, hashes.SHA256())
    )

    csr_path = USER_DOWNLOADS / "CertificateSigningRequest.certSigningRequest"
    csr_path.parent.mkdir(parents=True, exist_ok=True)
    with open(csr_path, "wb") as f:
        f.write(csr.public_bytes(serialization.Encoding.PEM))

    print(f"  -> Saved CSR to: {csr_path}")
    print("\nSUCCESS! CSR created.")
    print("Next steps:")
    print("1. Open https://developer.apple.com/account/resources/certificates/add")
    print("2. Choose 'Apple Distribution' and click Continue.")
    print("3. Upload the file from your Downloads folder:")
    print(f"   {csr_path.name}")
    print("4. Click Continue, then Download the certificate (distribution.cer).")
    print("5. Once downloaded, run:")
    print("   uv run --with cryptography python scripts/prepare_ios_signing.py bundle-p12")


def bundle_p12(password: str, key_password: str | None = None):
    if not password:
        print("Error: P12 export password must not be empty.", file=sys.stderr)
        sys.exit(1)
    if not KEY_PATH.exists():
        print(f"Error: {KEY_PATH} not found. Run generate-csr first!", file=sys.stderr)
        sys.exit(1)

    _ensure_signing_dir()

    cer_candidates = list(USER_DOWNLOADS.glob("*.cer")) + list(SIGNING_DIR.glob("*.cer"))
    if not cer_candidates:
        print(f"Error: No .cer file found in {USER_DOWNLOADS} or {SIGNING_DIR}.", file=sys.stderr)
        print("Please download 'distribution.cer' from developer.apple.com first.", file=sys.stderr)
        sys.exit(1)

    cer_path = sorted(cer_candidates, key=lambda p: p.stat().st_mtime, reverse=True)[0]
    print(f"Using certificate: {cer_path}")

    key_bytes = KEY_PATH.read_bytes()
    if _is_unencrypted_pem_key(key_bytes):
        print(
            f"Error: {KEY_PATH} is an unencrypted legacy private key. "
            "Refusing to load unencrypted key material; re-run 'generate-csr' to generate an encrypted key.",
            file=sys.stderr,
        )
        sys.exit(1)

    if key_password is None:
        key_password = _read_secret(
            "SMILE_KEY_PASSWORD",
            "Enter private key passphrase: ",
            "Private key passphrase",
        )
    elif not key_password:
        print("Error: Private key passphrase must not be empty.", file=sys.stderr)
        sys.exit(1)

    try:
        private_key = serialization.load_pem_private_key(
            key_bytes,
            password=key_password.encode("utf-8"),
        )
    except TypeError:
        print(
            f"Error: {KEY_PATH} is not encrypted with a passphrase. "
            "Re-run 'generate-csr' to generate an encrypted key.",
            file=sys.stderr,
        )
        sys.exit(1)
    except ValueError:
        print(
            f"Error: Failed to decrypt {KEY_PATH}. Check SMILE_KEY_PASSWORD or the entered passphrase.",
            file=sys.stderr,
        )
        sys.exit(1)

    cer_data = cer_path.read_bytes()
    try:
        cert = x509.load_der_x509_certificate(cer_data)
    except Exception:
        cert = x509.load_pem_x509_certificate(cer_data)

    p12_data = pkcs12.serialize_key_and_certificates(
        name=b"SMILE Distribution",
        key=private_key,
        cert=cert,
        cas=None,
        encryption_algorithm=serialization.BestAvailableEncryption(password.encode("utf-8")),
    )

    p12_path = SIGNING_DIR / "smile_distribution.p12"
    _write_sensitive_bytes(p12_path, p12_data)
    print(f"  -> Generated .p12 certificate: {p12_path}")

    p12_b64 = base64.b64encode(p12_data).decode("ascii")

    # Look for provisioning profile
    profile_candidates = list(USER_DOWNLOADS.glob("*.mobileprovision")) + list(SIGNING_DIR.glob("*.mobileprovision"))
    profile_b64 = None
    if profile_candidates:
        profile_path = sorted(profile_candidates, key=lambda p: p.stat().st_mtime, reverse=True)[0]
        print(f"Using provisioning profile: {profile_path}")
        profile_b64 = base64.b64encode(profile_path.read_bytes()).decode("ascii")
    else:
        print("Note: No .mobileprovision file found yet in Downloads.")

    # Look for AuthKey_*.p8
    p8_candidates = list(USER_DOWNLOADS.glob("AuthKey_*.p8")) + list(SIGNING_DIR.glob("*.p8"))
    p8_content = None
    key_id = None
    if p8_candidates:
        p8_path = sorted(p8_candidates, key=lambda p: p.stat().st_mtime, reverse=True)[0]
        print(f"Using App Store Connect API Key: {p8_path.name}")
        p8_content = p8_path.read_text(encoding="utf-8")
        if "_" in p8_path.stem:
            key_id = p8_path.stem.split("_")[1]

    # Save summary of secrets to a local text file for easy copy/paste
    secrets_summary_path = SIGNING_DIR / "github_secrets_to_add.txt"
    summary_lines = [
        "=== GITHUB SECRETS FOR SMILE IOS BUILD ===\n",
        "Add these at: https://github.com/damessner/SMILE/settings/secrets/actions\n\n",
    ]
    if key_id:
        summary_lines.append(f"1. APP_STORE_CONNECT_KEY_ID:\n{key_id}\n\n")
    summary_lines.append("2. APP_STORE_CONNECT_ISSUER_ID:\n[Copy Issuer ID from App Store Connect Keys page]\n\n")
    if p8_content:
        summary_lines.append(f"3. APP_STORE_CONNECT_PRIVATE_KEY:\n{p8_content}\n\n")
    summary_lines.append(f"4. BUILD_CERTIFICATE_BASE64:\n{p12_b64}\n\n")
    summary_lines.append(f"5. P12_PASSWORD:\n{password}\n\n")
    if profile_b64:
        summary_lines.append(f"6. BUILD_PROVISION_PROFILE_BASE64:\n{profile_b64}\n\n")

    _write_sensitive_text(secrets_summary_path, "".join(summary_lines))

    print(f"\n[OK] Summary of GitHub Secrets written to: {secrets_summary_path}")
    print("Keep this file secret. It will not be committed to git.")


def main(argv: list[str] | None = None) -> None:
    args = sys.argv if argv is None else argv
    if len(args) < 2:
        print("Usage: prepare_ios_signing.py [generate-csr|bundle-p12]", file=sys.stderr)
        sys.exit(1)

    cmd = args[1]
    if len(args) > 2:
        print(
            "Error: Passing passwords or extra positional arguments on the command line is not supported.",
            file=sys.stderr,
        )
        print(
            "Use SMILE_KEY_PASSWORD / SMILE_P12_PASSWORD environment variables or omit them to be prompted securely.",
            file=sys.stderr,
        )
        sys.exit(1)

    if cmd == "generate-csr":
        generate_csr()
    elif cmd == "bundle-p12":
        pw = _read_secret(
            "SMILE_P12_PASSWORD",
            "Enter P12 export password: ",
            "P12 export password",
        )
        bundle_p12(pw)
    else:
        print(f"Unknown command: {cmd}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
