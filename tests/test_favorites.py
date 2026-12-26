"""Private bookmarks refer to live events, never to a device or a copy of the milestone."""

from concurrent.futures import ThreadPoolExecutor
from typing import Any

from fastapi.testclient import TestClient

from timelife.config import Settings

from .conftest import app_client, login_as
from .helpers_events import (
    add_child,
    category_ids,
    create_event,
    image_items,
    pending_images,
    reorder_day,
    update_event,
)

FAVORITES = "/api/favorites"


def favorites(client: TestClient, **params: Any) -> tuple[int, list[int]]:
    response = client.get(FAVORITES, params=params)
    assert response.status_code == 200, response.text
    page = response.json()
    return page["total"], [item["id"] for item in page["items"]]


def test_favorites_require_a_session(client: TestClient) -> None:
    assert client.get(FAVORITES).status_code == 401
    for method in ("GET", "PUT", "DELETE"):
        assert client.request(method, f"{FAVORITES}/1").status_code == 401


def test_devices_share_favorites_but_accounts_do_not(admin: TestClient, config: Settings) -> None:
    event = create_event(admin, [add_child(admin)], [category_ids(admin)["general"]])
    event_id = event["id"]
    url = f"{FAVORITES}/{event_id}"
    before = admin.get("/api/timeline").json()
    with app_client(config) as phone, app_client(config) as tablet:
        viewer_id = login_as(phone, "viewer")
        login_as(tablet, "viewer")
        assert phone.get(url).json() == {"saved": False}
        with ThreadPoolExecutor(max_workers=2) as pool:
            saves = [pool.submit(device.put, url) for device in (phone, tablet)]
            assert [save.result().status_code for save in saves] == [204, 204]
        assert phone.post("/api/auth/logout").status_code == 204
        assert tablet.get(url).json() == {"saved": True}
        assert favorites(tablet) == (1, [event_id])

        assert favorites(admin, user_id=viewer_id) == (0, [])
        assert admin.get(url).json() == {"saved": False}
        assert admin.delete(url, params={"user_id": viewer_id}).status_code == 204
        assert admin.put(url).status_code == 204
        login_as(phone, "viewer")
        assert favorites(phone) == (1, [event_id])
        for _ in range(2):
            assert phone.delete(url).status_code == 204
        assert tablet.get(url).json() == {"saved": False}
        assert favorites(admin) == (1, [event_id])
    assert admin.get("/api/timeline").json() == before
    assert admin.get(f"/api/events/{event_id}").json() == event


def test_filtered_pages_follow_save_order_or_milestone_order(admin: TestClient) -> None:
    ana, leo = add_child(admin, "Ana"), add_child(admin, "Leo")
    categories = [category_ids(admin)["general"]]
    shared = create_event(
        admin, [ana, leo], categories, images=image_items(pending_images(admin, 1))
    )
    both = shared["id"]
    first = create_event(admin, [ana], categories)["id"]
    old = create_event(admin, [leo], categories, date="2023-01-01")["id"]
    for event_id in (both, first, old, both):
        assert admin.put(f"{FAVORITES}/{event_id}").status_code == 204
    assert favorites(admin) == (3, [old, first, both])
    assert favorites(admin, child_id=ana) == (2, [first, both])
    assert favorites(admin, child_id=leo, page_size=1, page=2) == (2, [both])
    assert favorites(admin, child_id=leo, page_size=1, page=3) == (2, [])
    assert reorder_day(admin, shared["date"], [both, first]).status_code == 200
    assert favorites(admin, sort="date") == (3, [both, first, old])
    item = admin.get(FAVORITES, params={"sort": "date"}).json()["items"][0]
    assert item["child_ids"] == [ana, leo]
    assert item["cover"]["id"] == shared["cover_image_id"]
    assert update_event(admin, shared, child_ids=[ana]).status_code == 200
    assert favorites(admin, child_id=leo) == (1, [old])
    assert admin.delete(f"{FAVORITES}/{both}").status_code == 204
    assert admin.put(f"{FAVORITES}/{both}").status_code == 204
    assert favorites(admin) == (3, [both, old, first])
    for query in ("sort=other", "child_id=0", "page=0", "page_size=101"):
        assert admin.get(f"{FAVORITES}?{query}").status_code == 422


def test_trash_hides_favorites_and_restore_keeps_their_place(admin: TestClient) -> None:
    child, category = add_child(admin), category_ids(admin)["general"]
    first, second = [create_event(admin, [child], [category])["id"] for _ in range(2)]
    url = f"{FAVORITES}/{first}"
    assert admin.put(url).status_code == 204
    assert admin.put(f"{FAVORITES}/{second}").status_code == 204
    assert admin.delete(f"/api/admin/events/{first}").status_code == 204
    assert favorites(admin) == favorites(admin, child_id=child) == (1, [second])
    for method in ("GET", "PUT", "DELETE"):
        response = admin.request(method, url)
        assert (response.status_code, response.json()) == (404, {"code": "event_not_found"})
    assert admin.post(f"/api/admin/trash/{first}/restore").status_code == 200
    assert favorites(admin) == (2, [second, first])
    assert admin.delete(f"/api/admin/events/{first}").status_code == 204
    assert admin.delete(f"/api/admin/trash/{first}").status_code == 204
    assert favorites(admin) == (1, [second])
    assert admin.put(url).status_code == 404
