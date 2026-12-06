"""Session lifecycle and the startup schema patch."""

from __future__ import annotations

import pytest
from sqlalchemy import create_engine, inspect
from sqlalchemy.orm import Session, sessionmaker

from app import database
from tests.conftest import ON_POSTGRES


def test_get_db_yields_a_session_and_closes_it(monkeypatch):
    closed = []

    class Tracking(Session):
        def close(self):
            closed.append(True)
            super().close()

    monkeypatch.setattr(database, "SessionLocal", sessionmaker(bind=create_engine("sqlite://"), class_=Tracking))
    gen = database.get_db()
    session = next(gen)
    assert isinstance(session, Session) and not closed
    gen.close()
    assert closed == [True]


def test_ensure_schema_tolerates_databases_it_cannot_patch(monkeypatch):
    # SQLite has no "ADD COLUMN IF NOT EXISTS" / "::json"; fresh test databases get the columns from create_all.
    monkeypatch.setattr(database, "engine", create_engine("sqlite://"))
    database.ensure_schema()  # must not raise


@pytest.mark.skipif(not ON_POSTGRES, reason="needs PostgreSQL (TEST_DATABASE_URL)")
def test_ensure_schema_patches_postgres(monkeypatch, pg_engine):
    monkeypatch.setattr(database, "engine", pg_engine)
    database.ensure_schema()
    database.ensure_schema()  # idempotent
    cols = {c["name"] for c in inspect(pg_engine).get_columns("artifacts")}
    assert "effectivity" in cols
