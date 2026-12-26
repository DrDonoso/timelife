"""Private bookmarks of the signed-in account. Trashing an event hides, not removes, them."""

from typing import Literal

from fastapi import APIRouter
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from .appearance import dialect_insert
from .auth import DB, CurrentUser
from .contracts import EventPageOut, FavoriteStateOut, IdPath, IdQuery, PageNumber, PageSize
from .db import Event, EventFavorite
from .errors import AppError
from .events import NEWEST_FIRST, event_page, linked_to

router = APIRouter(prefix="/api/favorites", tags=["Favorites"])


@router.get("", response_model=EventPageOut)
async def list_favorites(
    user: CurrentUser,
    db: DB,
    child_id: IdQuery = None,
    sort: Literal["saved", "date"] = "saved",
    page: PageNumber = 1,
    page_size: PageSize = 50,
) -> EventPageOut:
    query = (
        select(Event)
        .join(EventFavorite)
        .where(EventFavorite.user_id == user.id, Event.deleted_at.is_(None))
    )
    if child_id is not None:
        query = query.where(linked_to(child_id))
    if sort == "date":
        query = query.order_by(*NEWEST_FIRST)
    else:
        query = query.order_by(EventFavorite.saved_at.desc(), EventFavorite.event_id.desc())
    return await event_page(db, query, page, page_size)


@router.get("/{event_id}", response_model=FavoriteStateOut)
async def favorite_state(event_id: IdPath, user: CurrentUser, db: DB) -> FavoriteStateOut:
    bookmark = select(EventFavorite.event_id).where(
        EventFavorite.event_id == Event.id, EventFavorite.user_id == user.id
    )
    saved = await db.scalar(
        select(bookmark.exists())
        .select_from(Event)
        .where(Event.id == event_id, Event.deleted_at.is_(None))
    )
    if saved is None:
        raise AppError("event_not_found", 404)
    return FavoriteStateOut(saved=saved)


async def require_live_event(db: AsyncSession, event_id: int) -> None:
    # A concurrent move to the trash must wait until the bookmark change commits.
    found = await db.scalar(
        select(Event.id)
        .where(Event.id == event_id, Event.deleted_at.is_(None))
        .with_for_update(read=True)
    )
    if found is None:
        raise AppError("event_not_found", 404)


@router.put("/{event_id}", status_code=204)
async def save_favorite(event_id: IdPath, user: CurrentUser, db: DB) -> None:
    await require_live_event(db, event_id)
    await db.execute(
        dialect_insert(db, EventFavorite)
        .values(user_id=user.id, event_id=event_id)
        .on_conflict_do_nothing(index_elements=[EventFavorite.user_id, EventFavorite.event_id])
    )
    await db.commit()


@router.delete("/{event_id}", status_code=204)
async def remove_favorite(event_id: IdPath, user: CurrentUser, db: DB) -> None:
    await require_live_event(db, event_id)
    await db.execute(
        delete(EventFavorite).where(
            EventFavorite.user_id == user.id, EventFavorite.event_id == event_id
        )
    )
    await db.commit()
