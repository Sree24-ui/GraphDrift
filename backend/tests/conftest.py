"""Shared pytest fixtures for GraphDrift backend tests."""

from __future__ import annotations

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db import Base
from app.detection import fusion


@pytest.fixture(autouse=True)
def _forget_last_cycle(monkeypatch):
    """Scores cached by one test's cycle must not answer another test's query."""
    monkeypatch.setattr(fusion, "_last_fused", None)


@pytest.fixture()
def db_session():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    Session = sessionmaker(bind=engine)
    session = Session()
    try:
        yield session
    finally:
        session.close()
        engine.dispose()
