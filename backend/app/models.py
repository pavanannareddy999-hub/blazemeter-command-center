"""Database schema."""
from sqlalchemy import JSON, Boolean, Float, ForeignKey, Index, Integer, String
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    pass


class Project(Base):
    __tablename__ = "projects"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False)
    name: Mapped[str] = mapped_column(String)
    workspace_id: Mapped[int | None] = mapped_column(Integer, nullable=True)


class Test(Base):
    __tablename__ = "tests"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False)
    name: Mapped[str] = mapped_column(String)
    project_id: Mapped[int] = mapped_column(Integer, ForeignKey("projects.id"))
    tags: Mapped[list] = mapped_column(JSON, default=list)
    scenarios: Mapped[list] = mapped_column(JSON, default=list)
    area: Mapped[str] = mapped_column(String, default="performance", index=True)  # performance | functional
    kind: Mapped[str | None] = mapped_column(String, nullable=True)  # BlazeMeter configuration.type (taurus, jmeter, functionalGui, ...)


class Run(Base):
    """One BlazeMeter 'master' = one execution of a test."""

    __tablename__ = "runs"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False)
    project_id: Mapped[int] = mapped_column(Integer, ForeignKey("projects.id"), index=True)
    test_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    name: Mapped[str | None] = mapped_column(String, nullable=True)
    created: Mapped[float] = mapped_column(Float, index=True)  # epoch seconds
    ended: Mapped[float] = mapped_column(Float, default=0)
    status: Mapped[str] = mapped_column(String, default="unknown")  # passed|failed|error|running|unknown
    area: Mapped[str] = mapped_column(String, default="performance", index=True)  # performance | functional
    locations: Mapped[list] = mapped_column(JSON, default=list)
    scenarios: Mapped[list] = mapped_column(JSON, default=list)
    tags: Mapped[list] = mapped_column(JSON, default=list)
    users: Mapped[float] = mapped_column(Float, default=0)
    summarized: Mapped[bool] = mapped_column(Boolean, default=False)
    tries: Mapped[int] = mapped_column(Integer, default=0)
    hits: Mapped[float] = mapped_column(Float, default=0)
    failed: Mapped[float] = mapped_column(Float, default=0)
    avg: Mapped[float] = mapped_column(Float, default=0)
    p90: Mapped[float] = mapped_column(Float, default=0)
    p95: Mapped[float] = mapped_column(Float, default=0)
    p99: Mapped[float] = mapped_column(Float, default=0)
    min: Mapped[float] = mapped_column(Float, default=0)
    max: Mapped[float] = mapped_column(Float, default=0)
    tput: Mapped[float] = mapped_column(Float, default=0)
    duration: Mapped[float] = mapped_column(Float, default=0)
    bytes: Mapped[float] = mapped_column(Float, default=0)


Index("ix_runs_project_created", Run.project_id, Run.created)


class VirtualService(Base):
    """A Service Virtualization virtual service (mock.blazemeter.com 'service-mocks')."""

    __tablename__ = "virtual_services"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False)
    workspace_id: Mapped[int | None] = mapped_column(Integer, nullable=True, index=True)
    name: Mapped[str] = mapped_column(String)
    description: Mapped[str | None] = mapped_column(String, nullable=True)
    status: Mapped[str | None] = mapped_column(String, nullable=True)
    service_name: Mapped[str | None] = mapped_column(String, nullable=True)
    created: Mapped[float] = mapped_column(Float, default=0)  # epoch seconds
    updated: Mapped[float] = mapped_column(Float, default=0)
    created_by: Mapped[str | None] = mapped_column(String, nullable=True)
    updated_by: Mapped[str | None] = mapped_column(String, nullable=True)


class ApimTest(Base):
    """An API Monitoring test (lives in a bucket)."""

    __tablename__ = "apim_tests"
    id: Mapped[str] = mapped_column(String, primary_key=True)
    bucket_key: Mapped[str] = mapped_column(String, index=True)
    bucket_name: Mapped[str] = mapped_column(String)
    team: Mapped[str | None] = mapped_column(String, nullable=True)
    name: Mapped[str] = mapped_column(String)
    description: Mapped[str | None] = mapped_column(String, nullable=True)


class ApimResult(Base):
    """One API Monitoring test run."""

    __tablename__ = "apim_results"
    id: Mapped[str] = mapped_column(String, primary_key=True)  # test_run_id
    test_id: Mapped[str] = mapped_column(String, index=True)
    bucket_key: Mapped[str] = mapped_column(String, index=True)
    started: Mapped[float] = mapped_column(Float, index=True)  # epoch seconds
    finished: Mapped[float] = mapped_column(Float, default=0)
    status: Mapped[str] = mapped_column(String, default="unknown")  # passed|failed|other
    assertions_defined: Mapped[int] = mapped_column(Integer, default=0)
    assertions_passed: Mapped[int] = mapped_column(Integer, default=0)
    assertions_failed: Mapped[int] = mapped_column(Integer, default=0)
    requests: Mapped[int] = mapped_column(Integer, default=0)
    region: Mapped[str | None] = mapped_column(String, nullable=True)
    environment: Mapped[str | None] = mapped_column(String, nullable=True)


class RunLabels(Base):
    """Cached per-transaction (label) statistics for a run."""

    __tablename__ = "run_labels"
    run_id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False)
    data: Mapped[list] = mapped_column(JSON)


class RunTimeline(Base):
    """Cached in-run time series (response-time stats, users, hits, errors) for a run."""

    __tablename__ = "run_timeline"
    run_id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False)
    data: Mapped[dict] = mapped_column(JSON)


class SlaRule(Base):
    """SLA thresholds for one test ('test:<projectId>|<name>') or one tag ('tag:<name>'). A null value disables that metric."""

    __tablename__ = "sla_rules"
    key: Mapped[str] = mapped_column(String, primary_key=True)
    rules: Mapped[dict] = mapped_column(JSON, default=dict)


class SavedView(Base):
    __tablename__ = "saved_views"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String)
    state: Mapped[dict] = mapped_column(JSON)
    created: Mapped[float] = mapped_column(Float)


class Meta(Base):
    __tablename__ = "meta"
    key: Mapped[str] = mapped_column(String, primary_key=True)
    value: Mapped[dict | list | str | float | None] = mapped_column(JSON, nullable=True)


class RunErrors(Base):
    """Cached error report rows (message, code, transaction, count) for a run."""

    __tablename__ = "run_errors"
    run_id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False)
    data: Mapped[list] = mapped_column(JSON)


class Watch(Base):
    """A pinned transaction: alert when it leaves its normal range for `metric`."""

    __tablename__ = "watchlist"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    scn_key: Mapped[str] = mapped_column(String)
    label: Mapped[str] = mapped_column(String)
    metric: Mapped[str] = mapped_column(String, default="p90")
    status: Mapped[str] = mapped_column(String, default="unknown")  # unknown | ok | bad
    created: Mapped[float] = mapped_column(Float)
