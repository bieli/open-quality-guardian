"""Shared fixtures: an isolated database per test.

Default: a fresh in-memory SQLite database per test (fast, no services needed).
The models only use portable column types (UUID as_uuid, JSON, non-native enums).

With TEST_DATABASE_URL set (CI "postgres" job), the same tests run against
PostgreSQL: the schema is created once, and each test runs inside an outer
transaction that is rolled back afterwards, while the app's own commit() calls
become savepoints.
"""

from __future__ import annotations

import copy
import os
from typing import Any, Callable, Iterator

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.api import router
from app.database import Base, get_db
from app.models import Artifact, ArtifactKind, Domain, LifecycleStatus, LinkType, Project, TraceLink, Viewpoint

TEST_DATABASE_URL = os.environ.get("TEST_DATABASE_URL", "")
ON_POSTGRES = TEST_DATABASE_URL.startswith("postgresql")


def _sqlite_engine() -> Engine:
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)

    # SQLite ignores foreign keys unless asked; PostgreSQL always enforces them.
    @event.listens_for(engine, "connect")
    def _enable_fks(dbapi_conn, _record):
        dbapi_conn.execute("PRAGMA foreign_keys=ON")

    Base.metadata.create_all(engine)
    return engine


@pytest.fixture(scope="session")
def pg_engine() -> Iterator[Engine | None]:
    if not ON_POSTGRES:
        yield None
        return
    engine = create_engine(TEST_DATABASE_URL)
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    yield engine
    engine.dispose()


@pytest.fixture()
def db(pg_engine: Engine | None) -> Iterator[Session]:
    if pg_engine is None:
        engine = _sqlite_engine()
        session = sessionmaker(bind=engine, autoflush=True, autocommit=False)()
        try:
            yield session
        finally:
            session.close()
            engine.dispose()
        return

    conn = pg_engine.connect()
    outer = conn.begin()
    session = Session(bind=conn, autoflush=True, join_transaction_mode="create_savepoint")
    try:
        yield session
    finally:
        session.close()
        outer.rollback()
        conn.close()


@pytest.fixture()
def project(db: Session) -> Project:
    row = Project(slug="robot", name="Robot vacuum")
    db.add(row)
    db.flush()
    return row


# Terrain-awareness style diagram: start -> calc -> decision (yes/else) -> end.
TERRAIN: dict[str, Any] = {
    "lanes": [{"id": "warn", "title": "Terrain awareness"}],
    "nodes": [
        {"id": "start", "lane": "warn", "label": "Start", "kind": "start"},
        {"id": "calc", "lane": "warn", "label": "Calculate Distances", "kind": "action"},
        {"id": "dec", "lane": "warn", "label": "distance < threshold", "kind": "decision"},
        {"id": "trig", "lane": "warn", "label": "Trigger Warning", "kind": "action"},
        {"id": "send", "lane": "warn", "label": "Send Map", "kind": "action"},
        {"id": "end", "lane": "warn", "label": "End", "kind": "end"},
    ],
    "edges": [
        {"from": "start", "to": "calc"},
        {"from": "calc", "to": "dec"},
        {"from": "dec", "to": "trig", "label": "yes"},
        {"from": "dec", "to": "send", "label": "else"},
        {"from": "trig", "to": "end"},
        {"from": "send", "to": "end"},
    ],
    "notes": [],
}


@pytest.fixture()
def terrain_extra() -> dict[str, Any]:
    return copy.deepcopy(TERRAIN)


@pytest.fixture()
def make_function(db: Session, project: Project) -> Callable[..., Artifact]:
    def _make(extra: dict[str, Any] | None = None, identifier: str = "F-TA") -> Artifact:
        row = Artifact(
            project_id=project.id,
            identifier=identifier,
            title="Terrain awareness",
            viewpoint=Viewpoint.F,
            kind=ArtifactKind.FUNCTION,
            domain=Domain.SYSTEM,
            status=LifecycleStatus.DRAFT,
            extra=copy.deepcopy(TERRAIN) if extra is None else extra,
        )
        db.add(row)
        db.flush()
        return row

    return _make


@pytest.fixture()
def client(db: Session) -> TestClient:
    app = FastAPI()
    app.include_router(router, prefix="/api")

    def _db_override():
        yield db

    app.dependency_overrides[get_db] = _db_override
    return TestClient(app)


@pytest.fixture()
def base(project: Project) -> str:
    """URL prefix of the fixture project."""
    return f"/api/projects/{project.id}"


@pytest.fixture()
def mk(db: Session, project: Project) -> Callable[..., Artifact]:
    """Create an artifact in the fixture project: mk("R-1", kind=..., status=...)."""

    def _mk(
        identifier: str,
        *,
        viewpoint: Viewpoint = Viewpoint.R,
        kind: ArtifactKind = ArtifactKind.REQUIREMENT,
        **fields: Any,
    ) -> Artifact:
        row = Artifact(
            project_id=project.id,
            identifier=identifier,
            title=fields.pop("title", identifier),
            viewpoint=viewpoint,
            kind=kind,
            extra=fields.pop("extra", {}),
            effectivity=fields.pop("effectivity", {}),
            **fields,
        )
        db.add(row)
        db.flush()
        return row

    return _mk


@pytest.fixture()
def mklink(db: Session, project: Project) -> Callable[..., TraceLink]:
    def _link(source: Artifact, target: Artifact, link_type: LinkType = LinkType.ALLOCATES) -> TraceLink:
        row = TraceLink(project_id=project.id, source_id=source.id, target_id=target.id, link_type=link_type)
        db.add(row)
        db.flush()
        return row

    return _link
