"""Administrator-only year films. The catalogue and exports share the same eligibility rules."""

import asyncio
import datetime as dt
import errno
import hashlib
import logging
import re
import shutil
import subprocess
import uuid
from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, Query, Request, Response
from pydantic import BaseModel, PrivateAttr
from sqlalchemy import and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from sqlalchemy.orm import load_only
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import Headers
from starlette.responses import FileResponse
from starlette.types import Message, Receive, Scope, Send

from . import media
from .auth import DB, AdminUser
from .contracts import (
    YearVideoCatalogOut,
    YearVideoCoverOut,
    YearVideoIn,
    YearVideoJobOut,
    YearVideoSceneOut,
)
from .db import Child, Event, EventChild, Image, User, utcnow
from .errors import AppError
from .year_video_render import Renderer, frame_count

log = logging.getLogger(__name__)
admin_router = APIRouter(prefix="/api/admin/year-video", tags=["Year video"])
RETENTION = dt.timedelta(hours=24)


def cover_out(image: Image | None) -> YearVideoCoverOut | None:
    if image is None:
        return None
    # Live Photos are always stills, even when their motion is visible in the timeline.
    clip = image.video_url if image.kind == "video" else None
    return YearVideoCoverOut(
        id=image.id,
        kind="photo" if image.kind == "image" else ("video" if clip else "poster"),
        thumb_url=image.thumb_url,
        display_url=image.display_url,
        video_url=clip,
    )


async def scenes(db: AsyncSession, year: int) -> list[YearVideoSceneOut]:
    rows = await db.execute(
        select(
            Event.id, Event.title, Event.date, Event.day_order, Event.created_at,
            EventChild.child_id, Image,
        )
        .join(EventChild, EventChild.event_id == Event.id)
        .outerjoin(
            Image,
            and_(
                Image.id == Event.cover_image_id, Image.event_id == Event.id,
                Image.purpose == "event", Image.expires_at.is_(None),
            ),
        )
        .options(load_only(
            Image.id, Image.kind, Image.video_status, Image.crop_x, Image.crop_y, Image.crop_zoom
        ))
        .where(
            Event.deleted_at.is_(None),
            Event.date.between(dt.date(year, 1, 1), dt.date(year, 12, 31)),
            or_(Event.cover_image_id.is_(None), Image.id.is_not(None)),
        )
        .order_by(
            Event.date, Event.day_order, Event.created_at.desc(), Event.id.desc(), EventChild.child_id
        )
    )
    result: dict[int, YearVideoSceneOut] = {}
    for event_id, title, date, order, created, child_id, image in rows:
        if event_id not in result:
            result[event_id] = YearVideoSceneOut(
                id=event_id, title=title, date=date, day_order=order, created_at=created,
                child_ids=[], cover=cover_out(image),
            )
        result[event_id].child_ids.append(child_id)
    return list(result.values())


def revision(items: list[YearVideoSceneOut]) -> str:
    """Only film content matters. Finishing a conversion must not replace a reviewed poster."""
    digest = hashlib.sha256()
    for scene in items:
        cover = scene.cover
        values = (
            scene.id, scene.title, scene.date, scene.child_ids, cover.id if cover else None,
        )
        digest.update(repr(values).encode())
    return digest.hexdigest()


async def selection(
    db: AsyncSession, options: YearVideoIn, *, expected: str | None = None
) -> list[YearVideoSceneOut]:
    """Resolve ids, never file paths or captions from the client. Recheck just this cut on delivery."""
    rows = await scenes(db, options.year)
    if expected is None and options.revision != revision(rows):
        raise AppError("year_video_changed", 409)
    children = set(options.child_ids)
    if not children.issubset(await db.scalars(select(Child.id))):
        raise AppError("year_video_changed", 409)
    requested = None if options.event_ids is None else set(options.event_ids)
    selected = [
        scene for scene in rows
        if (requested is None or scene.id in requested) and children.intersection(scene.child_ids)
    ]
    if requested is not None and len(selected) != len(requested):
        raise AppError("year_video_changed", 409)
    if not selected or (options.cut == "highlights" and (requested is None or len(selected) > 30)):
        raise AppError("invalid_request")
    posters = set(options.poster_ids)
    for scene in selected:
        cover = scene.cover
        if cover and cover.kind != "photo" and scene.id in posters:
            cover.kind, cover.video_url = "poster", None
            posters.remove(scene.id)
        elif cover and cover.kind == "poster":
            raise AppError("year_video_changed", 409)
    if posters or (expected is not None and revision(selected) != expected):
        raise AppError("year_video_changed", 409)
    return selected


@admin_router.get("/scenes", response_model=YearVideoCatalogOut)
async def catalog(
    year: Annotated[int, Query(ge=1, le=9999)], admin: AdminUser, db: DB
) -> YearVideoCatalogOut:
    items = await scenes(db, year)
    return YearVideoCatalogOut(revision=revision(items), scenes=items)


class Export(BaseModel):
    """Only ids, options and the state needed to recover a download, never the source material."""

    owner: int
    fingerprint: str
    job: YearVideoJobOut
    _renderer: Renderer = PrivateAttr(default_factory=Renderer)
    _task: asyncio.Task[None] | None = None
    _sending: bool = False

    def out(self) -> YearVideoJobOut:
        if self.job.status != "rendering":
            return self.job
        return self.job.model_copy(update={
            "status": "finalizing" if self._renderer.finalizing else "rendering",
            "done": min(self.job.total - 1, self._renderer.done),
        })

    def expired(self) -> bool:
        return self.job.expires_at is not None and self.job.expires_at <= utcnow()

    def finished(self, error: str | None) -> YearVideoJobOut:
        return self.job.model_copy(update={
            "status": "failed" if error else "ready",
            "done": 0 if error else self.job.total,
            "error": error,
            "expires_at": utcnow() + RETENTION,
        })

    async def stop(self) -> None:
        if self._task is None or self._task.done():
            return
        if self.job.status == "queued":
            self._task.cancel()
        else:
            self._renderer.stop()
        # Wait for the writer to release the files before deleting anything.
        await asyncio.wait({self._task})


class YearVideos:
    """One pending or downloadable film per administrator; one encoder for the whole server."""

    def __init__(self, sessions: async_sessionmaker[AsyncSession], media_dir: Path) -> None:
        self.sessions = sessions
        self.media_dir = media_dir
        self.root = media_dir / ".year-videos"
        self.exports: dict[int, Export] = {}
        self.lock = asyncio.Lock()
        self.encoder = asyncio.Lock()
        self.cleaner: asyncio.Task[None] | None = None

    def folder(self, export: Export) -> Path:
        return self.root / export.job.id.hex

    def movie(self, export: Export) -> Path:
        return self.folder(export) / "year.mp4"

    def save(self, export: Export) -> None:
        folder = self.folder(export)
        try:
            media.write_file(folder / "state.json", export.model_dump_json().encode())
        except OSError:
            (folder / ".state.json.partial").unlink(missing_ok=True)
            raise

    def recover(self) -> None:
        if not self.root.exists():
            return
        for folder in self.root.iterdir():
            if not re.fullmatch(r"[0-9a-f]{32}", folder.name) or folder.is_symlink() or not folder.is_dir():
                continue
            try:
                export = Export.model_validate_json((folder / "state.json").read_bytes())
                if self.folder(export) != folder or export.expired():
                    shutil.rmtree(folder)
                    continue
            except (FileNotFoundError, ValueError):
                log.warning("Removing incomplete year video")
                shutil.rmtree(folder)
                continue
            for partial in folder.glob("*.partial"):
                partial.unlink(missing_ok=True)
            if export.job.status != "ready" or not self.movie(export).is_file():
                self.movie(export).unlink(missing_ok=True)
                if export.job.status != "failed":
                    export.job = export.finished("year_video_interrupted")
                    self.save(export)
            self.exports[export.owner] = export

    async def start(self) -> None:
        await run_in_threadpool(self.recover)
        self.cleaner = asyncio.create_task(self.cleanup(), name="timelife-year-video-cleanup")

    async def stop(self) -> None:
        if self.cleaner:
            self.cleaner.cancel()
            await asyncio.wait({self.cleaner})
        for export in list(self.exports.values()):
            await export.stop()

    async def cleanup(self) -> None:
        while True:
            await asyncio.sleep(60)
            await self.purge_expired()

    async def purge_expired(self) -> None:
        async with self.lock:
            for export in list(self.exports.values()):
                if not export._sending and export.expired():
                    await self.remove(export, background=True)

    async def remove(self, export: Export, *, background: bool = False) -> None:
        folder = self.folder(export)
        try:
            # A restart must not offer this download again, even if removing the movie fails.
            await run_in_threadpool((folder / "state.json").unlink, missing_ok=True)
            await run_in_threadpool(shutil.rmtree, folder)
        except FileNotFoundError:
            pass
        except OSError as error:
            log.warning("Could not remove year video (%s)", type(error).__name__)
            export.job.expires_at = utcnow()
            self.exports[export.owner] = export
            if not background:
                raise AppError("year_video_failed", 500) from None
            return
        self.exports.pop(export.owner, None)

    def find(self, owner: int, job_id: uuid.UUID) -> Export:
        export = self.exports.get(owner)
        if not export or export.job.id != job_id or export.expired():
            raise AppError("year_video_not_found", 404)
        return export

    async def create(self, db: AsyncSession, owner: int, options: YearVideoIn) -> YearVideoJobOut:
        items = await selection(db, options)
        # Pin the reviewed ids so future additions to the year do not change a completed film.
        options.event_ids = [scene.id for scene in items]
        export = Export(
            owner=owner,
            fingerprint=revision(items),
            job=YearVideoJobOut(
                id=uuid.uuid4(), options=options, status="queued", done=0,
                total=frame_count(len(items), options.cut, intro=options.intro), error=None, expires_at=None,
            ),
        )
        async with self.lock:
            previous = self.exports.get(owner)
            if previous:
                if previous._sending or (not previous.expired() and previous.job.status != "failed"):
                    raise AppError("year_video_busy", 409)
                await self.remove(previous)
            try:
                await run_in_threadpool(self.folder(export).mkdir, mode=0o700, parents=True)
                await run_in_threadpool(self.save, export)
            except OSError as error:
                await self.remove(export)
                if error.errno == errno.ENOSPC:
                    raise AppError("year_video_space", 507) from None
                raise
            self.exports[owner] = export
            export._task = asyncio.create_task(self.run(export), name="timelife-year-video")
            return export.out()

    async def run(self, export: Export) -> None:
        async with self.encoder:
            export.job.status = "rendering"
            failure = None
            try:
                async with self.sessions() as db:
                    admin = await db.scalar(select(User.id).where(
                        User.id == export.owner, User.role == "admin", User.disabled.is_(False)
                    ))
                    if admin is None:
                        raise AppError("admin_required", 403)
                    items = await selection(db, export.job.options, expected=export.fingerprint)
                await run_in_threadpool(
                    export._renderer.render, self.media_dir, items, export.job.options, self.movie(export)
                )
            except AppError as error:
                failure = error.code
            except OSError as error:
                failure = "year_video_space" if error.errno == errno.ENOSPC else "year_video_failed"
            except (ValueError, subprocess.SubprocessError) as error:
                log.warning("Year video encoding failed (%s)", type(error).__name__)
                failure = "year_video_failed"
            except Exception as error:
                # A background task must report a terminal state, without logging private details.
                log.error("Year video failed unexpectedly (%s)", type(error).__name__)
                failure = "year_video_failed"
            if export._renderer.stopped.is_set():
                failure = "year_video_interrupted"
            await self.finish(export, failure)

    async def finish(self, export: Export, failure: str | None) -> None:
        # Do not publish a result to the download/discard routes while still writing its state.
        finished = export.finished(failure)
        try:
            if failure:
                await run_in_threadpool(self.movie(export).unlink, missing_ok=True)
            await run_in_threadpool(self.save, export.model_copy(update={"job": finished}))
        except OSError as error:
            log.warning("Could not store year video state (%s)", type(error).__name__)
            finished = export.finished("year_video_space" if error.errno == errno.ENOSPC else "year_video_failed")
            try:
                await run_in_threadpool(self.movie(export).unlink, missing_ok=True)
            except OSError as cleanup_error:
                log.warning("Could not remove failed year video (%s)", type(cleanup_error).__name__)
        export.job = finished


class Download(FileResponse):
    """A disconnect can end FileResponse normally. Only consume a fully sent attachment."""

    def __init__(self, manager: YearVideos, export: Export) -> None:
        self.manager, self.export = manager, export
        super().__init__(
            manager.movie(export), media_type="video/mp4",
            filename=f"timelife-{export.job.options.year}.mp4",
        )

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        sent = 0
        complete = False
        success = False

        async def track(message: Message) -> None:
            nonlocal sent, complete, success
            await send(message)
            if message["type"] == "http.response.start":
                size = int(self.headers["content-length"])
                success = message["status"] == 200 or (
                    message["status"] == 206
                    and Headers(raw=message["headers"]).get("content-range") == f"bytes 0-{size - 1}/{size}"
                )
            elif message["type"] == "http.response.body" and success:
                sent += len(message.get("body", b""))
                complete = not message.get("more_body") and sent == int(self.headers["content-length"])

        try:
            # A delegated pathsend does not tell us whether the last byte was sent.
            await super().__call__({**scope, "extensions": {}}, receive, track)
        finally:
            async with self.manager.lock:
                self.export._sending = False
                if complete:
                    await self.manager.remove(self.export, background=True)


def videos(request: Request) -> YearVideos:
    manager: YearVideos = request.app.state.year_videos
    return manager


@admin_router.get("/jobs", response_model=list[YearVideoJobOut])
async def current_job(request: Request, admin: AdminUser) -> list[YearVideoJobOut]:
    manager = videos(request)
    async with manager.lock:
        export = manager.exports.get(admin.id)
        return [] if export is None or export.expired() else [export.out()]


@admin_router.post("/jobs", response_model=YearVideoJobOut, status_code=202)
async def create_job(
    body: YearVideoIn, request: Request, admin: AdminUser, db: DB
) -> YearVideoJobOut:
    return await videos(request).create(db, admin.id, body)


@admin_router.delete("/jobs/{job_id}", status_code=204)
async def discard_job(job_id: uuid.UUID, request: Request, admin: AdminUser) -> None:
    manager = videos(request)
    async with manager.lock:
        export = manager.find(admin.id, job_id)
        if export._sending:
            raise AppError("year_video_busy", 409)
        await export.stop()
        await manager.remove(export)


@admin_router.get(
    "/jobs/{job_id}/download",
    response_class=Response,
    responses={
        200: {
            "description": "Year film with optional music",
            "content": {"video/mp4": {"schema": {"type": "string", "format": "binary"}}},
        },
        206: {
            "description": "Requested byte range of the year film",
            "content": {"video/mp4": {"schema": {"type": "string", "format": "binary"}}},
        },
    },
)
async def download_job(job_id: uuid.UUID, request: Request, admin: AdminUser, db: DB) -> Response:
    manager = videos(request)
    async with manager.lock:
        export = manager.find(admin.id, job_id)
        if export._sending or export.job.status != "ready":
            raise AppError("year_video_busy", 409)
        try:
            await selection(db, export.job.options, expected=export.fingerprint)
            if not await run_in_threadpool(manager.movie(export).is_file):
                raise AppError("year_video_not_found", 404)
        except AppError as error:
            await manager.finish(export, error.code)
            raise
        await db.close()
        export._sending = True
        return Download(manager, export)
