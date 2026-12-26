"""The tests, with a fake Redis (pytest)."""
import fakeredis
import pytest
from fastapi.testclient import TestClient

from .app import app


@pytest.fixture
def redis(monkeypatch):
    server = fakeredis.FakeServer()
    monkeypatch.setattr("public_api.rate_limit.create_redis", lambda: fakeredis.FakeRedis(server=server))
    monkeypatch.setattr("public_api.search.find_products", lambda q: [])
    monkeypatch.setenv("SEARCH_RATE_LIMIT", "3")
    monkeypatch.setenv("SEARCH_ANON_LIMIT", "3")
    monkeypatch.setenv("SEARCH_RATE_WINDOW_SEC", "60")
    monkeypatch.setenv("RATE_LIMIT_EXEMPT_KEYS", "partner-1")
    return fakeredis.FakeRedis(server=server)


def search(key: str):
    return TestClient(app).get("/v1/search?q=lamp", headers={"X-Api-Key": key})


def test_returns_429_once_a_key_goes_over_the_limit(redis):
    for _ in range(3):
        assert search("k1").status_code == 200
    response = search("k1")
    assert response.status_code == 429
    assert "retry-after" in response.headers


def test_lets_requests_through_again_after_the_window_resets(redis):
    for _ in range(4):
        search("k2")
    redis.flushall()  # the window is over
    assert search("k2").status_code == 200


def test_never_limits_partners(redis):
    for _ in range(10):
        assert search("partner-1").status_code == 200
