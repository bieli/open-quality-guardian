"""Small HTTP helpers shared by the API tests."""

from __future__ import annotations

from typing import Any

from fastapi.testclient import TestClient

MISSING = "00000000-0000-0000-0000-000000000000"


def ok(response, status: int = 200) -> Any:
    assert response.status_code == status, f"{response.status_code}: {response.text}"
    return response.json() if status != 204 else None


def artifact(client: TestClient, base: str, identifier: str, **fields: Any) -> dict:
    body = {"identifier": identifier, "title": fields.pop("title", identifier), **fields}
    return ok(client.post(f"{base}/artifacts", json=body))


def link(client: TestClient, base: str, source: dict, target: dict, link_type: str = "allocates") -> dict:
    body = {"source_id": source["id"], "target_id": target["id"], "link_type": link_type}
    return ok(client.post(f"{base}/traceability", json=body))


def configuration(client: TestClient, base: str, key: str, selection: dict) -> dict:
    return ok(client.post(f"{base}/configurations", json={"key": key, "name": key.title(), "selection": selection}))
