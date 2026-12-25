"""Private catalogue, reviewed selections, background jobs and one-use transfers."""

import asyncio
import datetime as dt
import errno
import io
import json
import threading
import uuid
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from timelife import year_video
from timelife.config import Settings
from timelife.contracts import YearVideoIn, YearVideoSceneOut
from timelife.db import Image, utcnow
from timelife.year_video import Download, YearVideos
from timelife.year_video_render import Renderer

from .conftest import app_client, login_as, run_db
from .helpers_events import (
    add_child,
    admin_event,
    category_ids,
    create_event,
    image_items,
    pending_images,
    reorder_day,
    update_event,
)

SCENES = "/api/admin/year-video/scenes?year=2025"
JOBS = "/api/admin/year-video/jobs"
PAYLOAD = b"transfer fixture" * 10000


def manager(client: TestClient) -> YearVideos:
    app: Any = client.app
    return app.state.year_videos


def options(client: TestClient, children: list[int], **changes: Any) -> dict[str, Any]:
    return {
        "year": 2025, "child_ids": children, "revision": client.get(SCENES).json()["revision"],
        "cut": "full", "event_ids": None, "poster_ids": [], "locale": "es",
        "dates": True, "fades": True, "motion": True, "resolution": 1080, **changes,
    }


def selection(client: TestClient) -> dict[str, Any]:
    child = add_child(client)
    create_event(client, [child], [category_ids(client)["general"]])
    return options(client, [child])


def start(client: TestClient, body: dict[str, Any]) -> str:
    response = client.post(JOBS, json=body)
    assert response.status_code == 202, response.text
    assert response.json()["status"] == "queued"
    return f"{JOBS}/{response.json()['id']}"


def finished(client: TestClient, status: str = "ready") -> dict[str, Any]:
    async def wait() -> None:
        export, = manager(client).exports.values()
        assert export._task
        await asyncio.wait_for(asyncio.shield(export._task), timeout=5)

    assert client.portal
    client.portal.call(wait)
    job, = client.get(JOBS).json()
    assert job["status"] == status, job
    return job


@pytest.fixture
def rendered(monkeypatch: pytest.MonkeyPatch) -> list[YearVideoSceneOut]:
    seen: list[YearVideoSceneOut] = []

    def render(
        self: Renderer, root: Path, scenes: list[YearVideoSceneOut], body: YearVideoIn, target: Path
    ) -> None:
        seen.extend(scenes)
        target.write_bytes(PAYLOAD)

    monkeypatch.setattr(Renderer, "render", render)
    return seen


def change_image(client: TestClient, image_id: str, **values: Any) -> None:
    async def change(db: AsyncSession) -> None:
        await db.execute(update(Image).where(Image.id == uuid.UUID(image_id)).values(**values))
        await db.commit()

    run_db(client, change)


def test_catalogue_and_render_share_calendar_order_and_only_visible_covers(
    admin: TestClient, rendered: list[YearVideoSceneOut]
) -> None:
    ana, leo = add_child(admin, "Ana"), add_child(admin, "Leo")
    categories = [category_ids(admin)["general"]]
    images = pending_images(admin, 4)
    shared = create_event(
        admin, [leo, ana], categories, date="2025-01-01", title="Año nuevo",
        notes="Secret note", location="Secret place", images=image_items(images[:2]),
        cover_image_id=images[1],
    )
    last = create_event(admin, [ana], categories, date="2025-12-31", title="Fin")
    first = create_event(admin, [leo], categories, date="2025-01-01", title="Desayuno")
    assert reorder_day(admin, "2025-01-01", [shared["id"], first["id"]]).is_success
    create_event(admin, [ana], categories, date="2024-12-31")
    create_event(admin, [ana], categories, date="2026-01-01")
    trashed = create_event(admin, [ana], categories)
    assert admin.delete(f"/api/admin/events/{trashed['id']}").is_success
    create_event(admin, [ana], categories, images=image_items([images[2]]))
    change_image(admin, images[2], expires_at=utcnow() + dt.timedelta(hours=1))
    # A Live Photo stays a photo; its clip is never part of the movie.
    change_image(admin, images[1], video_status="ready")
    response = admin.get(SCENES)
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    assert all(value not in response.text for value in ["Secret", "original", images[0], *images[2:]])
    one, two, three = response.json()["scenes"]
    assert [one["title"], two["title"], three["title"]] == ["Año nuevo", "Desayuno", "Fin"]
    assert one["child_ids"] == [ana, leo]
    assert one["cover"] == {
        "id": images[1], "kind": "photo", "thumb_url": f"/api/media/{images[1]}/thumb",
        "display_url": f"/api/media/{images[1]}/display", "video_url": None,
    }
    assert two["cover"] is three["cover"] is None
    before = admin_event(admin, shared["id"])
    path = start(admin, options(admin, [ana, leo], event_ids=[last["id"], first["id"], shared["id"]]))
    job = finished(admin)
    assert job["total"] == job["done"] == 225
    assert [scene.id for scene in rendered] == [shared["id"], first["id"], last["id"]]
    assert admin.delete(path).status_code == 204
    start(admin, options(admin, [ana]))
    assert finished(admin)["options"]["event_ids"] == [shared["id"], last["id"]]
    assert admin_event(admin, shared["id"]) == before


@pytest.mark.parametrize("status", ["processing", "failed"])
def test_unready_video_requires_review_and_keeps_its_poster_when_ready(
    admin: TestClient, rendered: list[YearVideoSceneOut], status: str
) -> None:
    child = add_child(admin)
    images = pending_images(admin, 1)
    event = create_event(admin, [child], [category_ids(admin)["general"]], images=image_items(images))
    change_image(admin, images[0], kind="video", video_status=status)
    cover = admin.get(SCENES).json()["scenes"][0]["cover"]
    assert cover["kind"] == "poster" and cover["video_url"] is None
    body = options(admin, [child])
    assert admin.post(JOBS, json=body).json() == {"code": "year_video_changed"}
    change_image(admin, images[0], video_status="ready")
    body["poster_ids"] = [event["id"]]
    path = start(admin, body)
    finished(admin)
    assert rendered[0].cover.kind == "poster" and rendered[0].cover.video_url is None
    assert admin.get(f"{path}/download").content == PAYLOAD
    start(admin, options(admin, [child]))
    finished(admin)
    assert rendered[1].cover.video_url == f"/api/media/{images[0]}/video"


def test_rejects_empty_invalid_stale_or_out_of_scope_selections(admin: TestClient) -> None:
    body = selection(admin)
    child = body["child_ids"][0]
    other = add_child(admin, "Leo")
    foreign = create_event(admin, [other], [category_ids(admin)["general"]])
    for invalid in [
        {"event_ids": []}, {"event_ids": [1, 1]}, {"poster_ids": [1, 1]},
        {"child_ids": []}, {"child_ids": [child, child]}, {"resolution": 480},
        {"cut": "highlights"}, {"title": "Other title"}, {"src": "original.jpg"},
        {"music": "other.mp3"}, {"music": "https://example.com/music.mp3"},
    ]:
        response = admin.post(JOBS, json=options(admin, [child], **invalid))
        assert response.status_code == 422, response.text
    for invalid in [{"event_ids": [foreign["id"]]}, {"poster_ids": [1]}, {"child_ids": [999]}]:
        assert admin.post(JOBS, json=options(admin, [child], **invalid)).status_code == 409
    assert admin.post(JOBS, json=body).status_code == 409
    assert admin.post(JOBS, json=options(admin, [add_child(admin, "Eva")])).status_code == 422
    assert admin.get(JOBS).json() == []


def test_large_full_year_is_not_trimmed_but_highlights_are_bounded(
    admin: TestClient, rendered: list[YearVideoSceneOut]
) -> None:
    child = add_child(admin)
    categories = [category_ids(admin)["general"]]
    ids = [create_event(admin, [child], categories, title=str(i))["id"] for i in range(75)]
    body = options(admin, [child], cut="highlights", event_ids=ids[:31])
    assert admin.post(JOBS, json=body).status_code == 422
    path = start(admin, {**body, "event_ids": ids[:30]})
    assert finished(admin)["total"] == 2250
    assert admin.delete(path).is_success
    start(admin, options(admin, [child]))
    assert finished(admin)["total"] == 3750
    assert len(rendered) == 105


def test_only_the_creating_administrator_can_access_the_export(
    client: TestClient, rendered: list[YearVideoSceneOut]
) -> None:
    login_as(client)
    body = selection(client)
    path = start(client, body)
    finished(client)
    download = f"{path}/download"
    client.cookies.clear()
    for status in [401, 403]:
        if status == 403:
            login_as(client, "viewer")
        assert client.get(SCENES).status_code == status
        assert client.get(JOBS).status_code == status
        assert client.post(JOBS, json=body).status_code == status
        assert client.get(download).status_code == status
        assert client.delete(path).status_code == status
    login_as(client, email="other@example.com")
    assert client.get(JOBS).json() == []
    assert client.get(download).status_code == 404
    assert client.delete(path).status_code == 404
    login_as(client)
    assert client.get(download).content == PAYLOAD
    assert client.get(JOBS).json() == []


@pytest.mark.parametrize("delete", [True, False])
def test_cannot_download_a_changed_or_hidden_milestone(
    admin: TestClient, rendered: list[YearVideoSceneOut], delete: bool
) -> None:
    body = selection(admin)
    path = start(admin, body)
    finished(admin)
    event_id = rendered[0].id
    if delete:
        assert admin.delete(f"/api/admin/events/{event_id}").is_success
    else:
        assert update_event(admin, admin_event(admin, event_id), title="Otro título").is_success
    response = admin.get(f"{path}/download")
    assert response.status_code == 409 and response.json()["code"] == "year_video_changed"
    assert admin.get(JOBS).json()[0]["status"] == "failed"
    assert not list(manager(admin).root.rglob("*.mp4"))


def test_progress_mutual_exclusion_cancel_and_retry(
    admin: TestClient, monkeypatch: pytest.MonkeyPatch, rendered: list[YearVideoSceneOut]
) -> None:
    started = threading.Event()

    def hold(self: Renderer, *args: Any) -> None:
        self.progress(SimpleNamespace(stdout=io.BytesIO(b"frame=1\nfps=25\nframe=    30\nprogress=continue\n")))
        started.set()
        assert self.stopped.wait(5)

    with monkeypatch.context() as patch:
        patch.setattr(Renderer, "render", hold)
        body = selection(admin)
        path = start(admin, body)
        assert started.wait(5)
        job, = admin.get(JOBS).json()
        assert (job["status"], job["done"], job["total"]) == ("rendering", 30, 75)
        assert admin.post(JOBS, json=body).status_code == 409
        assert admin.get(f"{path}/download").status_code == 409
        login_as(admin, email="other@example.com")
        queued = start(admin, body)
        assert admin.get(JOBS).json()[0]["status"] == "queued"
        assert admin.delete(queued).status_code == 204
        login_as(admin)
        assert admin.delete(path).status_code == 204
    assert admin.get(JOBS).json() == []
    assert not list(manager(admin).root.iterdir())
    start(admin, body)
    finished(admin)


def test_a_change_while_queued_prevents_rendering(
    admin: TestClient, rendered: list[YearVideoSceneOut]
) -> None:
    body = selection(admin)
    item, = admin.get(SCENES).json()["scenes"]
    lock = manager(admin).encoder
    assert admin.portal
    admin.portal.call(lock.acquire)
    try:
        start(admin, body)
        assert admin.delete(f"/api/admin/events/{item['id']}").is_success
    finally:
        admin.portal.call(lock.release)
    assert finished(admin, "failed")["error"] == "year_video_changed"
    assert not rendered


def test_failed_writer_cleans_up_and_preserves_the_cut_for_retry(
    admin: TestClient, monkeypatch: pytest.MonkeyPatch, rendered: list[YearVideoSceneOut]
) -> None:
    def fail(self: Renderer, root: Path, scenes: Any, options: YearVideoIn, path: Path) -> None:
        path.write_bytes(b"unfinished")
        raise OSError(errno.ENOSPC, "private file name")

    body = selection(admin)
    with monkeypatch.context() as patch:
        patch.setattr(Renderer, "render", fail)
        start(admin, body)
        job = finished(admin, "failed")
        assert job["error"] == "year_video_space"
        assert job["options"]["event_ids"] and job["done"] == 0
        assert not list(manager(admin).root.rglob("*.mp4"))
    start(admin, job["options"])
    finished(admin)


def test_job_is_not_ready_until_the_final_state_is_persisted(
    admin: TestClient, rendered: list[YearVideoSceneOut], monkeypatch: pytest.MonkeyPatch
) -> None:
    films = manager(admin)
    entered, release = threading.Event(), threading.Event()
    save = films.save

    def delay(export: year_video.Export) -> None:
        if export.job.status == "ready":
            entered.set()
            assert release.wait(5)
        save(export)

    monkeypatch.setattr(films, "save", delay)
    path = start(admin, selection(admin))
    try:
        assert entered.wait(5)
        assert admin.get(f"{path}/download").status_code == 409
    finally:
        release.set()
    finished(admin)


def test_recovery_and_retention_from_completion(
    config: Settings, rendered: list[YearVideoSceneOut], monkeypatch: pytest.MonkeyPatch
) -> None:
    now = utcnow()
    monkeypatch.setattr(year_video, "utcnow", lambda: now)
    with app_client(config) as client:
        login_as(client)
        path = start(client, {**selection(client), "music": "stars", "intro": True})
        job = finished(client)
        assert job["total"] == 150 and job["options"]["intro"] is True
        assert job["options"]["music"] == "stars"
        assert dt.datetime.fromisoformat(job["expires_at"]) == now + dt.timedelta(hours=24)
        folder, = manager(client).root.iterdir()
        assert "Primeros pasos" not in (folder / "state.json").read_text()
    now += dt.timedelta(hours=23, minutes=59)
    with app_client(config) as client:
        login_as(client)
        assert client.get(JOBS).json() == [job]
        now += dt.timedelta(minutes=1)
        assert client.get(f"{path}/download").status_code == 404
        assert client.get(JOBS).json() == []
        assert client.portal
        client.portal.call(manager(client).purge_expired)
        assert not folder.exists()


def test_restart_removes_interrupted_movie_and_preserves_review(
    config: Settings, rendered: list[YearVideoSceneOut]
) -> None:
    with app_client(config) as client:
        login_as(client)
        start(client, selection(client))
        job = finished(client)
        folder, = manager(client).root.iterdir()
    path = folder / "state.json"
    state = json.loads(path.read_bytes())
    state["job"].update(status="rendering", expires_at=None)
    del state["job"]["options"]["intro"]  # State from before the cover and soundtrack options.
    del state["job"]["options"]["music"]
    path.write_text(json.dumps(state))
    (folder / "year.partial").write_bytes(b"partial")
    with app_client(config) as client:
        login_as(client)
        failed, = client.get(JOBS).json()
        assert failed["status"] == "failed" and failed["error"] == "year_video_interrupted"
        assert failed["options"] == job["options"]
        assert list(folder.iterdir()) == [path]


def test_partial_ranges_and_a_disconnected_transfer_do_not_consume_the_file(
    admin: TestClient, rendered: list[YearVideoSceneOut]
) -> None:
    path = start(admin, selection(admin))
    url = f"{path}/download"
    finished(admin)
    assert admin.get(url, headers={"Range": "bytes=0-20"}).content == PAYLOAD[:21]
    assert admin.get(url, headers={"Range": "bytes=0-20,50-60"}).status_code == 206
    assert admin.get(url, headers={"Range": "bytes=999999-"}).status_code == 416
    assert admin.get(url, headers={"Range": "bad"}).status_code == 400
    films = manager(admin)
    export, = films.exports.values()
    export._sending = True
    assert admin.get(url).status_code == 409 and admin.delete(path).status_code == 409

    async def disconnect() -> None:
        async def send(message: dict[str, Any]) -> None:
            if message["type"] == "http.response.body":
                assert message["more_body"]
                raise ConnectionResetError

        async def receive() -> dict[str, str]:
            return {"type": "http.disconnect"}

        scope = {"type": "http", "asgi": {"spec_version": "2.4"}, "method": "GET", "headers": []}
        with pytest.raises(ConnectionResetError):
            await Download(films, export)(scope, receive, send)

    assert admin.portal
    admin.portal.call(disconnect)
    response = admin.get(url)
    assert response.headers["content-type"] == "video/mp4"
    assert response.headers["content-disposition"] == 'attachment; filename="timelife-2025.mp4"'
    assert response.headers["cache-control"] == "no-store"
    assert response.content == PAYLOAD
    assert not list(films.root.iterdir())
    assert admin.get(url).status_code == 404


def test_disconnect_without_send_error_allows_a_full_range_retry(
    admin: TestClient, rendered: list[YearVideoSceneOut]
) -> None:
    path = start(admin, selection(admin))
    finished(admin)
    films = manager(admin)
    export, = films.exports.values()
    export._sending = True

    async def disconnect() -> None:
        # ASGI 2.3 reports a disconnect via receive() and FileResponse returns normally.
        first_chunk = asyncio.Event()

        async def send(message: dict[str, Any]) -> None:
            if message["type"] == "http.response.body":
                assert message["more_body"]
                first_chunk.set()

        async def receive() -> dict[str, str]:
            await first_chunk.wait()
            return {"type": "http.disconnect"}

        scope = {
            "type": "http", "asgi": {"spec_version": "2.3"}, "method": "GET", "headers": [],
            "extensions": {"http.response.pathsend": {}},
        }
        await Download(films, export)(scope, receive, send)
        assert first_chunk.is_set()

    assert admin.portal
    admin.portal.call(disconnect)
    response = admin.get(f"{path}/download", headers={"Range": "bytes=0-"})
    assert response.status_code == 206 and response.content == PAYLOAD
    assert admin.get(JOBS).json() == []
