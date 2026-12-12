#!/usr/bin/env python3
"""
Regression tests for scripts/prepare_ios_signing.py security hardening:
- Owner-only directory (0o700) and sensitive file (0o600) permissions under umask 0022
- Encrypted PKCS8 private key at rest
- Rejection of CLI positional password arguments
- Clean failure on legacy unencrypted keys, wrong passphrases, and empty passphrases
"""

import datetime
import os
import stat
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.hazmat.primitives.serialization import pkcs12
from cryptography.x509.oid import NameOID

SCRIPT_PATH = Path(__file__).resolve().parent.parent / "prepare_ios_signing.py"


def _run_script(args: list[str], cwd: Path, env_overrides: dict[str, str] | None = None) -> subprocess.CompletedProcess:
    env = os.environ.copy()
    env.pop("SMILE_KEY_PASSWORD", None)
    env.pop("SMILE_P12_PASSWORD", None)
    env["USERPROFILE"] = str(cwd)
    env["HOME"] = str(cwd)
    if env_overrides:
        env.update(env_overrides)

    kwargs: dict = {
        "cwd": str(cwd),
        "env": env,
        "capture_output": True,
        "text": True,
    }
    if os.name == "posix":
        kwargs["preexec_fn"] = lambda: os.umask(0o022)

    return subprocess.run([sys.executable, str(SCRIPT_PATH), *args], check=False, **kwargs)


def _create_self_signed_cer(private_key, output_path: Path) -> None:
    subject = issuer = x509.Name(
        [
            x509.NameAttribute(NameOID.COMMON_NAME, "SMILE Test Distribution"),
            x509.NameAttribute(NameOID.COUNTRY_NAME, "AT"),
        ]
    )
    now = datetime.datetime.now(datetime.UTC)
    cert = (
        x509.CertificateBuilder()
        .subject_name(subject)
        .issuer_name(issuer)
        .public_key(private_key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - datetime.timedelta(minutes=5))
        .not_valid_after(now + datetime.timedelta(days=30))
        .sign(private_key, hashes.SHA256())
    )
    output_path.write_bytes(cert.public_bytes(serialization.Encoding.DER))


class TestPrepareIosSigning(unittest.TestCase):
    def test_generate_csr_and_bundle_p12_permissions_and_encryption(self):
        key_pw = "test-key-passphrase-123!"
        p12_pw = "test-p12-export-456!"

        with tempfile.TemporaryDirectory() as tmp:
            workdir = Path(tmp)

            # 1. Run generate-csr under umask 0022
            res = _run_script(["generate-csr"], workdir, {"SMILE_KEY_PASSWORD": key_pw})
            self.assertEqual(res.returncode, 0, msg=f"stderr: {res.stderr}\nstdout: {res.stdout}")

            signing_dir = workdir / "ios_signing"
            key_path = signing_dir / "smile_distribution.key"
            csr_path = workdir / "Downloads" / "CertificateSigningRequest.certSigningRequest"

            self.assertTrue(signing_dir.is_dir())
            self.assertTrue(key_path.is_file())
            self.assertTrue(csr_path.is_file())

            if os.name == "posix":
                self.assertEqual(stat.S_IMODE(signing_dir.stat().st_mode), 0o700)
                self.assertEqual(stat.S_IMODE(key_path.stat().st_mode), 0o600)

            key_bytes = key_path.read_bytes()
            self.assertIn(b"-----BEGIN ENCRYPTED " + b"PRIVATE KEY-----", key_bytes)
            with self.assertRaises(TypeError):
                serialization.load_pem_private_key(key_bytes, password=None)

            private_key = serialization.load_pem_private_key(key_bytes, password=key_pw.encode("utf-8"))

            # 2. Create matching DER certificate and run bundle-p12 under umask 0022
            cer_path = workdir / "Downloads" / "distribution.cer"
            _create_self_signed_cer(private_key, cer_path)

            res = _run_script(
                ["bundle-p12"],
                workdir,
                {"SMILE_KEY_PASSWORD": key_pw, "SMILE_P12_PASSWORD": p12_pw},
            )
            self.assertEqual(res.returncode, 0, msg=f"stderr: {res.stderr}\nstdout: {res.stdout}")

            p12_path = signing_dir / "smile_distribution.p12"
            secrets_path = signing_dir / "github_secrets_to_add.txt"
            self.assertTrue(p12_path.is_file())
            self.assertTrue(secrets_path.is_file())

            if os.name == "posix":
                self.assertEqual(stat.S_IMODE(signing_dir.stat().st_mode), 0o700)
                self.assertEqual(stat.S_IMODE(p12_path.stat().st_mode), 0o600)
                self.assertEqual(stat.S_IMODE(secrets_path.stat().st_mode), 0o600)

            # Verify .p12 decrypts with SMILE_P12_PASSWORD
            loaded_key, loaded_cert, _ = pkcs12.load_key_and_certificates(
                p12_path.read_bytes(), p12_pw.encode("utf-8")
            )
            self.assertIsNotNone(loaded_key)
            self.assertIsNotNone(loaded_cert)

            secrets_text = secrets_path.read_text(encoding="utf-8")
            self.assertIn(f"P12_PASSWORD:\n{p12_pw}", secrets_text)

    @unittest.skipUnless(os.name == "posix", "POSIX permission bits are only enforced on POSIX systems")
    def test_tightens_preexisting_loose_permissions(self):
        key_pw = "tighten-key-pw!"
        p12_pw = "tighten-p12-pw!"

        with tempfile.TemporaryDirectory() as tmp:
            workdir = Path(tmp)
            signing_dir = workdir / "ios_signing"
            signing_dir.mkdir(mode=0o755)
            os.chmod(signing_dir, 0o755)

            key_path = signing_dir / "smile_distribution.key"
            p12_path = signing_dir / "smile_distribution.p12"
            secrets_path = signing_dir / "github_secrets_to_add.txt"
            for p in (key_path, p12_path, secrets_path):
                p.write_bytes(b"stale")
                os.chmod(p, 0o644)

            res = _run_script(["generate-csr"], workdir, {"SMILE_KEY_PASSWORD": key_pw})
            self.assertEqual(res.returncode, 0, msg=res.stderr)
            self.assertEqual(stat.S_IMODE(signing_dir.stat().st_mode), 0o700)
            self.assertEqual(stat.S_IMODE(key_path.stat().st_mode), 0o600)

            private_key = serialization.load_pem_private_key(
                key_path.read_bytes(), password=key_pw.encode("utf-8")
            )
            _create_self_signed_cer(private_key, signing_dir / "distribution.cer")

            # Loosen directory again before bundle-p12 to confirm bundle-p12 also enforces 0o700
            os.chmod(signing_dir, 0o755)
            res = _run_script(
                ["bundle-p12"],
                workdir,
                {"SMILE_KEY_PASSWORD": key_pw, "SMILE_P12_PASSWORD": p12_pw},
            )
            self.assertEqual(res.returncode, 0, msg=res.stderr)
            self.assertEqual(stat.S_IMODE(signing_dir.stat().st_mode), 0o700)
            self.assertEqual(stat.S_IMODE(p12_path.stat().st_mode), 0o600)
            self.assertEqual(stat.S_IMODE(secrets_path.stat().st_mode), 0o600)

    def test_rejects_cli_positional_password_arguments(self):
        with tempfile.TemporaryDirectory() as tmp:
            workdir = Path(tmp)

            res_bundle = _run_script(["bundle-p12", "CANARY_PW"], workdir)
            self.assertNotEqual(res_bundle.returncode, 0)
            self.assertIn("not supported", res_bundle.stderr.lower())

            res_csr = _run_script(["generate-csr", "CANARY_PW"], workdir)
            self.assertNotEqual(res_csr.returncode, 0)
            self.assertIn("not supported", res_csr.stderr.lower())

    def test_rejects_empty_passphrases(self):
        with tempfile.TemporaryDirectory() as tmp:
            workdir = Path(tmp)

            res_csr = _run_script(["generate-csr"], workdir, {"SMILE_KEY_PASSWORD": ""})
            self.assertNotEqual(res_csr.returncode, 0)
            self.assertIn("must not be empty", res_csr.stderr.lower())

            res_bundle = _run_script(["bundle-p12"], workdir, {"SMILE_P12_PASSWORD": ""})
            self.assertNotEqual(res_bundle.returncode, 0)
            self.assertIn("must not be empty", res_bundle.stderr.lower())

    def test_bundle_p12_fails_cleanly_on_wrong_key_password(self):
        with tempfile.TemporaryDirectory() as tmp:
            workdir = Path(tmp)
            res = _run_script(["generate-csr"], workdir, {"SMILE_KEY_PASSWORD": "correct-key-pw"})
            self.assertEqual(res.returncode, 0, msg=res.stderr)

            key_path = workdir / "ios_signing" / "smile_distribution.key"
            private_key = serialization.load_pem_private_key(
                key_path.read_bytes(), password=b"correct-key-pw"
            )
            _create_self_signed_cer(private_key, workdir / "ios_signing" / "distribution.cer")

            res = _run_script(
                ["bundle-p12"],
                workdir,
                {"SMILE_KEY_PASSWORD": "wrong-key-pw", "SMILE_P12_PASSWORD": "p12-pw"},
            )
            self.assertNotEqual(res.returncode, 0)
            self.assertIn("failed to decrypt", res.stderr.lower())

    def test_bundle_p12_fails_cleanly_on_legacy_unencrypted_key(self):
        with tempfile.TemporaryDirectory() as tmp:
            workdir = Path(tmp)
            signing_dir = workdir / "ios_signing"
            signing_dir.mkdir(mode=0o700)

            legacy_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
            legacy_pem = legacy_key.private_bytes(
                encoding=serialization.Encoding.PEM,
                format=serialization.PrivateFormat.PKCS8,
                encryption_algorithm=serialization.NoEncryption(),
            )
            (signing_dir / "smile_distribution.key").write_bytes(legacy_pem)
            _create_self_signed_cer(legacy_key, signing_dir / "distribution.cer")

            res = _run_script(
                ["bundle-p12"],
                workdir,
                {"SMILE_KEY_PASSWORD": "some-key-pw", "SMILE_P12_PASSWORD": "p12-pw"},
            )
            self.assertNotEqual(res.returncode, 0)
            self.assertIn("unencrypted", res.stderr.lower())


if __name__ == "__main__":
    unittest.main()
