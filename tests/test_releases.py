import asyncio
from pathlib import Path

import httpx
import pytest

from timelife import releases
from timelife.config import Settings
from timelife.releases import ReleaseChecker

from .conftest import app_client, login_as, make_settings


def test_only_admins_can_trigger_an_update_check(config: Settings) -> None:
    calls = 0

    def github(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        return httpx.Response(200, json={"tag_name": "20261230.02"})

    config.image_tag = "20261230"
    with app_client(config) as client:
        client.app.state.release_checker.transport = httpx.MockTransport(github)
        installed = {"version": config.image_tag, "build_date": config.build_date}
        assert client.get("/api/version").json() == installed
        path = "/api/admin/version-status"
        assert client.get(path).status_code == 401
        login_as(client, "viewer")
        assert client.get(path).status_code == 403
        assert calls == 0
        login_as(client)
        assert client.get(path).json() == {**installed, "status": "outdated", "latest": "20261230.02"}
        assert calls == 1
        assert client.get("/api/version").json() == installed


@pytest.mark.parametrize(
    ("installed", "published", "status"),
    [
        ("20261230", "v20261230.01", "current"),
        ("20261230", "20261230.02", "outdated"),
        ("v20261230.9", "20261230.10", "outdated"),
        ("20261230.03", "20261230.02", "current"),
        ("20261230.20", "20261231", "outdated"),
    ],
)
async def test_compares_release_dates_and_build_numbers(
    tmp_path: Path, installed: str, published: str, status: str
) -> None:
    def github(request: httpx.Request) -> httpx.Response:
        assert request.method == "GET"
        assert str(request.url) == "https://api.github.com/repos/DrDonoso/timelife/releases/latest"
        assert "authorization" not in request.headers and "cookie" not in request.headers
        assert installed not in request.headers["user-agent"]
        return httpx.Response(200, json={"tag_name": published})

    config = make_settings("sqlite+aiosqlite://", tmp_path, image_tag=installed)
    result = await ReleaseChecker(config, httpx.MockTransport(github)).status()
    assert (result.version, result.status, result.latest) == (installed, status, published)


@pytest.mark.parametrize(
    ("tag", "enabled", "status"),
    [
        ("development", True, "local"),
        ("latest", True, "unknown"),
        ("20260230", True, "unknown"),
        ("20261230", False, "disabled"),
    ],
)
async def test_skips_github_for_local_unrecognised_or_disabled_builds(
    tmp_path: Path, tag: str, enabled: bool, status: str
) -> None:
    def unexpected(request: httpx.Request) -> httpx.Response:
        pytest.fail("This installation must not contact GitHub")

    config = make_settings("sqlite+aiosqlite://", tmp_path, image_tag=tag, check_for_updates=enabled)
    result = await ReleaseChecker(config, httpx.MockTransport(unexpected)).status()
    assert (result.status, result.latest) == (status, None)


@pytest.mark.parametrize(
    "response",
    [
        httpx.Response(429),
        httpx.Response(200, text="not JSON"),
        httpx.Response(200, json={"tag_name": "20261230-beta"}),
        httpx.Response(200, json={"tag_name": 20261230}),
    ],
)
async def test_unusable_release_never_means_up_to_date(
    tmp_path: Path, response: httpx.Response
) -> None:
    config = make_settings("sqlite+aiosqlite://", tmp_path, image_tag="20261230")
    checker = ReleaseChecker(config, httpx.MockTransport(lambda request: response))
    result = await checker.status()
    assert (result.status, result.latest) == ("unknown", None)


async def test_concurrent_checks_share_results_and_failures_expire_sooner(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    now = 0
    monkeypatch.setattr(releases, "monotonic", lambda: now)
    calls = 0

    async def github(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        await asyncio.sleep(0)
        if calls == 1:
            raise httpx.ReadTimeout("offline")
        return httpx.Response(200, json={"tag_name": "20261230" if calls == 2 else "20261231"})

    config = make_settings("sqlite+aiosqlite://", tmp_path, image_tag="20261230")
    checker = ReleaseChecker(config, httpx.MockTransport(github))
    results = await asyncio.gather(checker.status(), checker.status())
    assert [result.status for result in results] == ["unknown", "unknown"]
    assert calls == 1
    now += 300
    assert (await checker.status()).status == "current"
    now += 3599
    assert (await checker.status()).status == "current"
    now += 1
    assert (await checker.status()).status == "outdated"
    assert calls == 3
