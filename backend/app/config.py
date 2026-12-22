"""Settings, read from environment variables (prefix BM_) or a .env file."""
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_prefix="BM_", extra="ignore")

    # BlazeMeter
    base_url: str = "https://a.blazemeter.com/api/v4"
    key_id: str | None = None
    key_secret: str | None = None

    # storage
    data_dir: Path = Path("data")
    database_url: str | None = None  # default: sqlite file in data_dir

    # TLS behind corporate proxies
    ca_bundle: str | None = None  # PEM with your company root CA
    strict_tls: bool = False  # keep Python 3.13's VERIFY_X509_STRICT on

    # behaviour
    demo: bool = False  # run on generated demo data (separate database file)
    sync_interval_minutes: int = 60  # background re-sync; 0 = manual sync only
    sla_p90_ms: float = 2000
    sla_error_pct: float = 2.0
    sv_base_url: str = "https://mock.blazemeter.com/api/v1"  # Service Virtualization
    apim_base_url: str = "https://api.runscope.com"  # API Monitoring
    apim_token: str | None = None  # API Monitoring access token (a shared one for a team deployment)
    apim_max_results: int = 100  # newest results kept per API Monitoring test
    app_password: str | None = None  # set to require HTTP Basic auth (any username)
    cors_origins: str = "http://localhost:5173"

    # alerts (all optional; leave blank to disable a channel)
    smtp_host: str | None = None
    smtp_port: int = 587
    smtp_user: str | None = None
    smtp_password: str | None = None
    smtp_starttls: bool = True
    alert_from: str | None = None
    alert_to: str | None = None  # comma-separated recipients
    alert_webhook_url: str | None = None  # Slack / Teams incoming webhook
    alert_on: str = "breach,regression"
    alert_regression_pct: float = 15.0
    public_url: str | None = None  # used for links inside alert messages, e.g. http://perf-dash:8000

    @property
    def db_url(self) -> str:
        if self.database_url:
            return self.database_url
        self.data_dir.mkdir(parents=True, exist_ok=True)
        name = "demo.db" if self.demo else "blazemeter.db"
        return f"sqlite:///{(self.data_dir / name).resolve()}"
