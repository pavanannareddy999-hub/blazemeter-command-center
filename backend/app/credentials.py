"""Optional on-disk storage of the API key, encrypted with a local key file (Fernet)."""
import json
import os
from pathlib import Path

from cryptography.fernet import Fernet, InvalidToken


class CredentialStore:
    def __init__(self, data_dir: Path):
        data_dir.mkdir(parents=True, exist_ok=True)
        self.key_path = data_dir / ".secret.key"
        self.file = data_dir / "credentials.enc"

    def _fernet(self) -> Fernet:
        if not self.key_path.exists():
            self.key_path.write_bytes(Fernet.generate_key())
            try:
                os.chmod(self.key_path, 0o600)
            except OSError:
                pass
        return Fernet(self.key_path.read_bytes())

    def save(self, key: str, secret: str):
        self.file.write_bytes(self._fernet().encrypt(json.dumps({"key": key, "secret": secret}).encode()))
        try:
            os.chmod(self.file, 0o600)
        except OSError:
            pass

    def load(self) -> tuple[str, str] | None:
        if not self.file.exists() or not self.key_path.exists():
            return None
        try:
            d = json.loads(self._fernet().decrypt(self.file.read_bytes()))
            return d["key"], d["secret"]
        except (InvalidToken, KeyError, ValueError):
            return None

    # the API Monitoring token is a separate credential, stored the same way
    @property
    def apim_file(self) -> Path:
        return self.file.with_name("apim.enc")

    def save_apim(self, token: str):
        self.apim_file.write_bytes(self._fernet().encrypt(json.dumps({"token": token}).encode()))
        try:
            os.chmod(self.apim_file, 0o600)
        except OSError:
            pass

    def load_apim(self) -> str | None:
        if not self.apim_file.exists() or not self.key_path.exists():
            return None
        try:
            return json.loads(self._fernet().decrypt(self.apim_file.read_bytes()))["token"]
        except (InvalidToken, KeyError, ValueError):
            return None

    def forget_apim(self):
        self.apim_file.unlink(missing_ok=True)

    def forget(self):
        self.file.unlink(missing_ok=True)
        self.forget_apim()

    @property
    def exists(self) -> bool:
        return self.file.exists()
