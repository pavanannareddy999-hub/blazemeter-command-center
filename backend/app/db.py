from contextlib import contextmanager

from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session, sessionmaker

from .models import Base, Meta


class Database:
    def __init__(self, url: str):
        kwargs = {"connect_args": {"check_same_thread": False, "timeout": 30}} if url.startswith("sqlite") else {}
        self.engine = create_engine(url, **kwargs)
        if url.startswith("sqlite"):
            @event.listens_for(self.engine, "connect")
            def _pragmas(dbapi_conn, _):  # better concurrency for reads while a sync writes
                cur = dbapi_conn.cursor()
                cur.execute("PRAGMA journal_mode=WAL")
                cur.execute("PRAGMA synchronous=NORMAL")
                cur.close()
        Base.metadata.create_all(self.engine)
        self._migrate()
        self._sessions = sessionmaker(self.engine, expire_on_commit=False)

    def _migrate(self):
        """create_all never alters existing tables, so add columns introduced after a database was first created."""
        from sqlalchemy import inspect, text
        insp = inspect(self.engine)
        wanted = {"runs": [("area", "VARCHAR DEFAULT 'performance'")],
                  "tests": [("area", "VARCHAR DEFAULT 'performance'"), ("kind", "VARCHAR")]}
        with self.engine.begin() as c:
            for table, cols in wanted.items():
                have = {x["name"] for x in insp.get_columns(table)}
                for name, ddl in cols:
                    if name not in have:
                        c.execute(text(f"ALTER TABLE {table} ADD COLUMN {name} {ddl}"))

    @contextmanager
    def session(self):
        s: Session = self._sessions()
        try:
            yield s
            s.commit()
        except Exception:
            s.rollback()
            raise
        finally:
            s.close()

    def save_cache(self, model, key, data):
        """Store a cached row. Several requests can fetch the same run at once; the loser of that race must not fail,
        because the winner already stored identical data."""
        from sqlalchemy.exc import IntegrityError
        try:
            with self.session() as s:
                s.merge(model(**{model.__table__.primary_key.columns.keys()[0]: key, "data": data}))
        except IntegrityError:
            pass

    def meta_get(self, key, default=None):
        with self.session() as s:
            row = s.get(Meta, key)
            return row.value if row else default

    def meta_set(self, key, value):
        with self.session() as s:
            row = s.get(Meta, key)
            if row:
                row.value = value
            else:
                s.add(Meta(key=key, value=value))
