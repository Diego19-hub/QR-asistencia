from __future__ import annotations

import hashlib
import io
import json
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from scripts.qr_testing_backup import (
    BackupError,
    PRODUCTION_REF,
    ROOT,
    TESTING_REF,
    decrypt_bytes,
    decrypt_stream,
    encrypt_stream,
    main,
    parse_database_url,
    postgres_environment,
    safe_output_dir,
    collect_restore_role_references,
    _scan_restore_role_stdin,
    _restricted_role_ddl,
    sanitized_pg_restore_diagnostic,
    validate_project,
    validate_disposable_restore_target,
    validate_ca_certificate,
    verify_artifact,
)


class BackupSafetyTests(unittest.TestCase):
    def test_restore_role_scanner_writes_only_private_metadata(self):
        with tempfile.TemporaryDirectory(prefix="qr-restore-role-scan-") as folder:
            output = Path(folder) / "refs.json"
            with patch("scripts.qr_testing_backup.sys.stdin", io.StringIO(
                'ALTER DEFAULT PRIVILEGES FOR ROLE "source_default" IN SCHEMA public GRANT SELECT ON TABLES TO custom_reader;\n'
            )):
                self.assertEqual(_scan_restore_role_stdin(output), 0)
            refs = json.loads(output.read_text(encoding="utf-8"))
            self.assertEqual(refs["acl_roles"], ["custom_reader", "source_default"])
            self.assertNotIn("GRANT", output.read_text(encoding="utf-8"))
            self.assertEqual(os.stat(output).st_mode & 0o777, 0o600)

    def test_restore_role_inventory_and_restricted_missing_acl_role(self):
        refs = collect_restore_role_references('''
ALTER TABLE public.sample OWNER TO source_owner;
ALTER DEFAULT PRIVILEGES FOR ROLE "default_owner" IN SCHEMA public GRANT SELECT ON TABLES TO authenticated;
GRANT USAGE ON SCHEMA public TO anon, "custom reader" WITH GRANT OPTION GRANTED BY acl_grantor;
REVOKE ALL ON FUNCTION public.f() FROM service_role;
CREATE POLICY synthetic_policy ON public.sample TO policy_reader, authenticated USING (true);
GRANT "membership source", membership_peer TO membership_target WITH ADMIN OPTION GRANTED BY acl_grantor;
REVOKE ADMIN OPTION FOR membership_peer FROM membership_target;
CREATE SCHEMA synthetic_acl;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
  GRANT SELECT ON TABLE body_text TO should_not_be_a_role;
''')
        self.assertEqual(refs["owner_roles"], ["source_owner"])
        self.assertEqual(refs["acl_roles"], ["acl_grantor", "anon", "authenticated", "custom reader", "default_owner", "membership source", "membership_peer", "membership_target", "policy_reader", "service_role"])
        self.assertEqual(refs["schemas"], ["synthetic_acl"])
        self.assertEqual(refs["extensions"], ["uuid-ossp"])
        ddl = _restricted_role_ddl("custom reader")
        for restriction in ("NOLOGIN", "NOINHERIT", "NOSUPERUSER", "NOCREATEDB", "NOCREATEROLE", "NOREPLICATION", "NOBYPASSRLS"):
            self.assertIn(restriction, ddl)
        with self.assertRaisesRegex(BackupError, "rol interno PostgreSQL"):
            _restricted_role_ddl("pg_read_all_data")
        with self.assertRaisesRegex(BackupError, "rol base de Supabase"):
            _restricted_role_ddl("anon")

    def test_pg_restore_diagnostic_is_categorized_without_echoing_sensitive_context(self):
        diagnostic = sanitized_pg_restore_diagnostic(
            b'ERROR: extension "private_ext" is not available; DETAIL: connection password=never-log; SQL state: 0A000; row=person@example.invalid'
        )
        self.assertEqual(diagnostic, "extension_unavailable;sqlstate=0a000")
        self.assertNotIn("private_ext", diagnostic)
        self.assertNotIn("never-log", diagnostic)
        self.assertNotIn("person@example.invalid", diagnostic)
        self.assertEqual(
            sanitized_pg_restore_diagnostic(b'ERROR: role "supabase_admin" does not exist'),
            "role_missing",
        )
        self.assertEqual(
            sanitized_pg_restore_diagnostic(b'ERROR: schema "auth" does not exist'),
            "schema_missing",
        )
        self.assertEqual(
            sanitized_pg_restore_diagnostic(
                b'ERROR: permission denied\nCommand was: ALTER DEFAULT PRIVILEGES FOR ROLE "supabase_admin" IN SCHEMA private_data GRANT SELECT ON TABLES TO authenticated;\nSQL state: 42501'
            ),
            "permission_denied;operation=alter_default_privileges;sqlstate=42501",
        )
        self.assertEqual(sanitized_pg_restore_diagnostic(b'unknown restore failure'), "pg_restore_failure")

    def test_default_is_simulation_and_never_invokes_external_commands(self):
        with patch("scripts.qr_testing_backup.subprocess.run", side_effect=AssertionError("external command invoked")):
            self.assertEqual(main([]), 0)

    def test_real_export_requires_external_approval_and_exact_testing_ref(self):
        with self.assertRaises(BackupError):
            validate_project(TESTING_REF, TESTING_REF, "", "", ci=False)
        with self.assertRaises(BackupError):
            validate_project(TESTING_REF, PRODUCTION_REF, "QR-003-APPROVAL-20261029", "YES")
        with self.assertRaises(BackupError):
            validate_project(PRODUCTION_REF, PRODUCTION_REF, "QR-003-APPROVAL-20261029", "YES")
        with self.assertRaises(BackupError):
            validate_project(TESTING_REF, TESTING_REF, "QR-003-APPROVAL-20261029", "YES", ci=True)
        validate_project(TESTING_REF, TESTING_REF, "QR-003-APPROVAL-20261029", "YES")

    def test_database_url_is_limited_to_local_or_exact_testing_endpoints(self):
        _, local = parse_database_url("postgresql://postgres:synthetic@127.0.0.1:54322/postgres", remote=False)
        self.assertEqual(local["PGHOST"], "127.0.0.1")
        with tempfile.TemporaryDirectory(prefix="qr-backup-ca-") as folder:
            certificate = Path(folder) / "supabase-ca.crt"
            subprocess.run([
                "openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes",
                "-keyout", str(Path(folder) / "ca.key"), "-out", str(certificate),
                "-days", "1", "-subj", "/CN=QR synthetic test CA",
                "-addext", "basicConstraints=critical,CA:TRUE",
            ], check=True, capture_output=True)
            testing = f"postgresql://postgres:synthetic@db.{TESTING_REF}.supabase.co:5432/postgres?sslmode=verify-full"
            parsed, remote = parse_database_url(testing, remote=True, ca_certificate=str(certificate))
            self.assertEqual(parsed.hostname, f"db.{TESTING_REF}.supabase.co")
            self.assertEqual(remote["PGSSLMODE"], "verify-full")
            self.assertEqual(remote["PGSSLROOTCERT"], str(certificate.resolve()))
            pooler_url = f"postgresql://postgres.{TESTING_REF}:synthetic@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=verify-full"
            pooler, session = parse_database_url(pooler_url, remote=True, ca_certificate=str(certificate))
            self.assertEqual(pooler.hostname, "aws-0-us-east-1.pooler.supabase.com")
            self.assertEqual(session["PGUSER"], f"postgres.{TESTING_REF}")
            self.assertEqual(session["PGPORT"], "5432")
            self.assertEqual(session["PGSSLMODE"], "verify-full")
            with self.assertRaises(BackupError):
                parse_database_url(f"postgresql://postgres:x@db.{PRODUCTION_REF}.supabase.co:5432/postgres?sslmode=verify-full", remote=True, ca_certificate=str(certificate))
            with self.assertRaises(BackupError):
                parse_database_url(f"postgresql://postgres:{TESTING_REF}:synthetic@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=verify-full", remote=True, ca_certificate=str(certificate))
            with self.assertRaises(BackupError):
                parse_database_url(f"postgresql://postgres.{TESTING_REF}:synthetic@aws-0-us-east-1.pooler.supabase.com:6543/postgres?sslmode=verify-full", remote=True, ca_certificate=str(certificate))
            with self.assertRaises(BackupError):
                parse_database_url(f"postgresql://postgres:x@db.{TESTING_REF}.supabase.co:5432/postgres?sslmode=require", remote=True, ca_certificate=str(certificate))
            with self.assertRaises(BackupError):
                parse_database_url("postgresql://postgres:x@example.invalid/postgres", remote=False)

    def test_remote_tls_fails_closed_for_missing_or_invalid_ca(self):
        url = f"postgresql://postgres:synthetic@db.{TESTING_REF}.supabase.co/postgres?sslmode=verify-full"
        with self.assertRaisesRegex(BackupError, "Falta el certificado CA"):
            parse_database_url(url, remote=True)
        with tempfile.TemporaryDirectory(prefix="qr-backup-invalid-ca-") as folder:
            invalid = Path(folder) / "invalid.crt"
            invalid.write_text("not a PEM certificate\n")
            with self.assertRaisesRegex(BackupError, "no es válido"):
                parse_database_url(url, remote=True, ca_certificate=str(invalid))

    def test_remote_tls_ca_must_be_outside_repository(self):
        with self.assertRaisesRegex(BackupError, "fuera del repositorio"):
            validate_ca_certificate(str(ROOT / "AGENTS.md"))

    def test_database_authentication_failure_does_not_echo_connection_details(self):
        secret = "synthetic-auth-secret-never-log"
        failed = subprocess.CompletedProcess(
            args=["psql"], returncode=2, stdout="", stderr=f"password={secret}: authentication failed")
        with tempfile.TemporaryDirectory(prefix="qr-backup-auth-fail-") as folder:
            with patch("scripts.qr_testing_backup.pg_binary", return_value="pg_dump"), \
                 patch("scripts.qr_testing_backup.subprocess.run", return_value=failed):
                with self.assertRaises(BackupError) as error:
                    from scripts.qr_testing_backup import create_database_backup
                    create_database_backup("postgresql://synthetic:secret@127.0.0.1/postgres", False,
                                           Path(folder), "synthetic-long-passphrase")
            self.assertNotIn(secret, str(error.exception))

    def test_validated_dsn_cannot_be_overridden_by_inherited_libpq_variables(self):
        with patch.dict(os.environ, {
            "PGHOSTADDR": "198.51.100.25", "PGSERVICE": "unexpected",
            "SUPABASE_PROJECT_REF": PRODUCTION_REF,
        }, clear=False):
            result = postgres_environment({"PGHOST": "127.0.0.1", "PGSSLMODE": "disable"})
        self.assertEqual(result["PGHOST"], "127.0.0.1")
        self.assertNotIn("PGHOSTADDR", result)
        self.assertNotIn("PGSERVICE", result)
        self.assertNotIn("SUPABASE_PROJECT_REF", result)

    def test_output_directory_must_be_outside_repository(self):
        with tempfile.TemporaryDirectory(prefix="qr-backup-outside-") as outside:
            target = safe_output_dir(outside)
            self.assertEqual(os.stat(target).st_mode & 0o777, 0o700)
            shared = Path(outside) / "shared"
            shared.mkdir(mode=0o755)
            os.chmod(shared, 0o755)
            with self.assertRaises(BackupError):
                safe_output_dir(str(shared))
            self.assertEqual(os.stat(shared).st_mode & 0o777, 0o755)
        with self.assertRaises(BackupError):
            safe_output_dir(str(ROOT))

    def test_restore_requires_nonce_matched_disposable_workdir(self):
        with tempfile.TemporaryDirectory(prefix="qr-backup-workdir-") as folder:
            workdir = Path(folder)
            config = workdir / "supabase" / "config.toml"
            config.parent.mkdir()
            config.write_text('project_id = "qr_backup_restore_0123456789abcdef"\n[db]\nport = 54322\n')
            target = "postgresql://postgres:synthetic@127.0.0.1:54322/postgres"
            with self.assertRaises(BackupError):
                validate_disposable_restore_target(target, str(workdir), "qr_restore_fedcba9876543210")
            config.write_text('project_id = "ordinary_local_project"\n[db]\nport = 54322\n')
            with self.assertRaises(BackupError):
                validate_disposable_restore_target(target, str(workdir), "qr_restore_0123456789abcdef")

    def test_artifact_hash_manifest_and_sidecar_are_checked_before_decrypt(self):
        with tempfile.TemporaryDirectory(prefix="qr-backup-verify-") as folder:
            artifact = Path(folder) / "synthetic.qr-testing-backup.gpg"
            ciphertext = b"synthetic encrypted bytes"
            artifact.write_bytes(ciphertext)
            ciphertext_hash = hashlib.sha256(ciphertext).hexdigest()
            plaintext_hash = hashlib.sha256(b"synthetic SQL archive").hexdigest()
            manifest = Path(str(artifact).removesuffix(".gpg") + ".json")
            manifest.write_text(json.dumps({
                "postgres_major": 17,
                "project_ref": "local-synthetic",
                "ciphertext_sha256": ciphertext_hash,
                "plaintext_sha256": plaintext_hash,
            }))
            Path(str(artifact) + ".sha256").write_text(f"{ciphertext_hash}  {artifact.name}\n")
            with patch("scripts.qr_testing_backup.pg_binary", return_value="pg_restore"), \
                 patch("scripts.qr_testing_backup.decrypt_stream", return_value={
                     "plaintext_sha256": plaintext_hash, "plaintext_bytes": 20,
                 }) as decrypt:
                self.assertEqual(verify_artifact(artifact, "synthetic-long-passphrase"), {
                    "plaintext_sha256": plaintext_hash, "plaintext_bytes": 20,
                })
                decrypt.assert_called_once()
            Path(str(artifact) + ".sha256").write_text("0" * 64 + "  artifact\n")
            with patch("scripts.qr_testing_backup.pg_binary") as pg_binary:
                with self.assertRaises(BackupError):
                    verify_artifact(artifact, "synthetic-long-passphrase")
                pg_binary.assert_not_called()

    def test_decrypt_stream_reports_consumer_format_failure_without_masking_gpg(self):
        with tempfile.TemporaryDirectory(prefix="qr-backup-pipe-") as folder:
            root = Path(folder)
            binary = root / "bin"
            binary.mkdir(mode=0o700)
            artifact = root / "synthetic.gpg"
            artifact.write_bytes(b"synthetic encrypted fixture")
            gpg = binary / "gpg"
            gpg.write_text(
                "#!/usr/bin/env python3\n"
                "import os,sys\n"
                "for _ in range(64): sys.stdout.buffer.write(b'x' * 65536)\n"
                "sys.stdout.flush()\n"
                "if os.getenv('QR_SYNTHETIC_GPG_FAIL') == '1':\n"
                " sys.stderr.write('synthetic authentication failure')\n"
                " raise SystemExit(2)\n",
                encoding="utf-8",
            )
            gpg.chmod(0o700)
            pg_restore = binary / "pg_restore"
            pg_restore.write_text(
                "#!/usr/bin/env python3\n"
                "import os,sys\n"
                "if os.getenv('QR_SYNTHETIC_PG_RESTORE_SUCCESS') == '1':\n"
                " sys.stdin.buffer.read(5)\n"
                " raise SystemExit(0)\n"
                "if os.getenv('QR_SYNTHETIC_PG_RESTORE_ROLE_FAIL') == '1':\n"
                " sys.stderr.write('pg_restore: error: ERROR: role \"private_role_never_log\" does not exist\\nCommand was: ALTER DEFAULT PRIVILEGES FOR ROLE \"private_role_never_log\" IN SCHEMA private_data GRANT SELECT ON TABLES TO authenticated;\\nSQL state: 42704\\npassword=never-log@example.invalid')\n"
                " raise SystemExit(1)\n"
                "sys.stderr.write('pg_restore: error: did not find magic string in file header')\n"
                "raise SystemExit(1)\n",
                encoding="utf-8",
            )
            pg_restore.chmod(0o700)
            with patch.dict(os.environ, {"PATH": f"{binary}:{os.environ.get('PATH', '')}"}, clear=False):
                with patch.dict(os.environ, {"QR_SYNTHETIC_PG_RESTORE_SUCCESS": "1"}, clear=False):
                    with self.assertRaisesRegex(BackupError, "CONSUMIDOR: el proceso cerró"):
                        decrypt_stream(artifact, "synthetic-long-passphrase", ["pg_restore", "--list"])
                    result = decrypt_stream(
                        artifact, "synthetic-long-passphrase", ["pg_restore", "--list"],
                        allow_consumer_early_exit=True,
                    )
                    expected = b"x" * (64 * 65536)
                    self.assertEqual(result["plaintext_bytes"], len(expected))
                    self.assertEqual(result["plaintext_sha256"], hashlib.sha256(expected).hexdigest())
                with self.assertRaisesRegex(BackupError, "FORMATO: pg_restore no reconoció"):
                    decrypt_stream(artifact, "synthetic-long-passphrase", ["pg_restore", "--list"])
                with patch.dict(os.environ, {"QR_SYNTHETIC_PG_RESTORE_ROLE_FAIL": "1"}, clear=False):
                    with self.assertRaisesRegex(BackupError, "causa=role_missing;operation=alter_default_privileges;sqlstate=42704") as error:
                        decrypt_stream(artifact, "synthetic-long-passphrase", ["pg_restore", "--list"])
                    self.assertNotIn("private_role_never_log", str(error.exception))
                    self.assertNotIn("never-log@example.invalid", str(error.exception))
                with patch.dict(os.environ, {"QR_SYNTHETIC_GPG_FAIL": "1"}, clear=False):
                    with self.assertRaisesRegex(BackupError, "DESCIFRADO: GnuPG"):
                        decrypt_stream(artifact, "synthetic-long-passphrase", ["pg_restore", "--list"])
            self.assertEqual(sorted(path.name for path in root.iterdir()), ["bin", "synthetic.gpg"])

    def test_gpg_encryption_round_trip_integrity_and_permissions(self):
        if not shutil.which("gpg"):
            self.skipTest("GnuPG is not installed")
        payload = (b"synthetic-only-test-archive\n" * 8192)
        phrase = "synthetic-test-passphrase-never-reuse-2026"
        with tempfile.TemporaryDirectory(prefix="qr-backup-unit-") as folder:
            root = Path(folder)
            artifact = root / "synthetic.gpg"
            try:
                hashes = encrypt_stream(io.BytesIO(payload), artifact, phrase)
            except BackupError as exc:
                if "agente GPG local no está disponible" in str(exc):
                    self.skipTest("sandbox denies the local GnuPG agent socket")
                raise
            decoded, decoded_hash = decrypt_bytes(artifact, phrase)
            self.assertEqual(decoded, payload)
            self.assertEqual(decoded_hash, hashlib.sha256(payload).hexdigest())
            self.assertEqual(hashes["plaintext_sha256"], decoded_hash)
            self.assertEqual(hashes["ciphertext_sha256"], hashlib.sha256(artifact.read_bytes()).hexdigest())
            self.assertEqual(os.stat(artifact).st_mode & 0o777, 0o600)
            self.assertFalse(artifact.read_bytes().startswith(b"PGDMP"))
            self.assertEqual([path.name for path in root.iterdir()], ["synthetic.gpg"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
