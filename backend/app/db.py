from collections.abc import Generator

from dotenv import load_dotenv
from sqlalchemy import create_engine, event, inspect
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.config import load_runtime_config

load_dotenv()

DATABASE_URL = load_runtime_config().database_url

connect_args = {"check_same_thread": False} if DATABASE_URL.startswith("sqlite") else {}

engine = create_engine(DATABASE_URL, connect_args=connect_args)

if DATABASE_URL.startswith("sqlite"):

    @event.listens_for(engine, "connect")
    def _tune_sqlite(connection, _record) -> None:
        # WAL: the detection loop's writes and everyone's reads stop blocking
        # each other, and a commit no longer waits for the disk.
        connection.execute("PRAGMA journal_mode=WAL")
        connection.execute("PRAGMA synchronous=NORMAL")


SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


class Base(DeclarativeBase):
    pass


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def init_db() -> None:
    # Import models so they are registered with Base.metadata before create_all.
    from app import models  # noqa: F401

    existed = inspect(engine).has_table("alerts")
    Base.metadata.create_all(bind=engine)
    if not existed:
        # Nothing to migrate, so skip importing the whole detector to find out.
        return

    from app.detection.fusion import ensure_db_schema

    with SessionLocal() as db:
        ensure_db_schema(db)
