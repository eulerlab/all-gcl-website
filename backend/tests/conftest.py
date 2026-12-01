import pytest

from allgcl.config import get_settings


@pytest.fixture(scope="session")
def settings():
    return get_settings()


@pytest.fixture(scope="session")
def store(settings):
    from allgcl.store import CacheMissing, DataStore
    try:
        return DataStore(settings)
    except CacheMissing:
        pytest.skip("cache not built (uv run allgcl build-cache)")


@pytest.fixture(scope="session")
def client(store):
    from fastapi.testclient import TestClient

    from allgcl.api import app
    from allgcl.store import reset_store
    reset_store(store)
    return TestClient(app)
