# Architecture

```mermaid
flowchart LR
    browser["Browser<br/>React SPA"] -- HTTPS --> proxy["Reverse proxy<br/>(TLS)"]
    proxy -- "HTTP :7779" --> app["app container<br/>Uvicorn + FastAPI<br/>/api · /health · SPA"]
    app -- asyncpg --> db[("db container<br/>PostgreSQL 18<br/>volume pgdata")]
    app --> media[("volume media<br/>/app/data/media")]
    app -. "OpenID Connect (optional)" .-> google["Google"]
    app -. "SMTP (optional)" .-> smtp["Mail server"]
    app -. "Web Push (when a device asks)" .-> push["Push services<br/>Apple · Google · Mozilla · Microsoft"]
    push -.-> browser
```

- **One image, one process.** `drdonoso/timelife` runs Uvicorn on port 7779 and serves the JSON API (`/api/...`),
  `/health` and the compiled React single-page app (`frontend/dist`) for every other route.
- **PostgreSQL 18** stores users, sessions, children, events, categories and settings. SQLite is supported for
  development and tests.
- **Media volume** (`/app/data/media`): one folder per photo with `original.<ext>`, `thumb.webp` (512×512) and
  `display.webp` (long edge ≤ 2048 px). A photo whose thumbnail framing was adjusted also gets `thumb-<key>.webp`,
  cropped from `display.webp` on its first request and removed when the framing changes; its URL carries the key
  (`/api/media/<id>/thumb?v=<key>`), so cached thumbnails never go stale. Videos also get `video.mp4` (their pictures
  show a poster frame), and Live Photos keep their clip as `motion.<ext>` plus its `video.mp4`
  (`/api/media/<id>/video`, served in byte ranges). Uploads are staged in `.incoming/` while they are identified; a
  backup being imported waits in `.imports/<id>/` (the file and its progress, so an upload survives restarts).
- **Import and export** (`/api/admin/backup/...`): the export is a ZIP written while it downloads (nothing is staged
  on disk; it starts at once). An import is uploaded in 32 MB pieces, checked, and run in the background in the app
  process: its photos and videos go through the upload pipeline (re-encoded, metadata removed; videos are converted
  again afterwards), then everything is written in one database transaction. One export or import runs at a time.
- **Video conversion** (FFmpeg, bundled in the image): the upload answers as soon as the files are stored and a
  background worker in the app process converts one video at a time, at a low CPU priority (status `processing` →
  `ready` or `failed`; conversions interrupted by a restart run again at startup). Run a single Uvicorn worker, as the
  container does. Videos that are already H.264 at most 1080p are only remuxed (seconds); others take roughly their own
  length or less on a modern CPU.
- **Year in review** (`/api/admin/year-video/...`): the browser previews only the calendar year's live milestones
  and processed covers. The server validates the selection and its revision, pins the scene order and rechecks it
  before rendering and download. A single background encoder serves one outstanding job per administrator. Pillow
  composes neighbouring scenes, blurred covers and captions on a 25 fps clock. FFmpeg decodes clips without their
  audio and writes a 16:9 H.264 MP4. The only optional audio stream is AAC from a selected local track in
  `frontend/public/music/`, copied by Vite to `dist/music/`. Progress comes from encoded frames and `ffprobe`
  checks the result before publication. Temporary job state and the film live in `.year-videos/<id>/` on the
  media volume, outside the backup ZIP. A restart restores
  valid downloads and marks unfinished jobs for retry. Results expire after 24 hours or are removed on discard or
  complete download. No export history is kept in the database.
- **Sign-in**: e-mail and password always (salted scrypt hashes from Python's standard library, at most two computed
  at a time; a password stored with older parameters is rehashed at the next sign-in), plus **Google OpenID Connect**
  when configured: server-side authorization-code flow with PKCE, state and nonce, requesting only
  `openid email profile`; no Google tokens are stored. Sessions are random tokens in an HttpOnly cookie whose HMAC
  is stored. **SMTP** (optional) sends the "forgot password" links, after the request has been answered.
- **Startup** (`docker-entrypoint.sh`): `alembic upgrade head` → `python -m timelife.seed` (idempotent: default
  categories) → Uvicorn with proxy-header support. `/health` checks database access and drives the Docker
  healthcheck; `/api/version` reports the image version and build date.
- **What's new**: the notes about changes people will notice ship with the interface (`frontend/src/whatsNew/notes/`,
  loaded after the page) and the database only keeps which ones each user has read (`/api/whats-new`), so every
  version tells each person, once, what changed since their last visit, without contacting anyone. Separately,
  `/api/admin/version-status` compares the installed image with the latest public GitHub release on demand
  (`releases.py`). The [update check](configuration.md) is admin-only and never blocks reading the notes.
- **Memories**: the interface finds the day's memories (milestones that turn 1 to 11 months or whole years old) in the
  family timeline, on the device's calendar; the database only keeps, per user, the last day they were told about
  them and the last day they looked at them (`/api/memories`), so each person hears about them once a day on any
  device. The family timeline is only fetched for them until they have been looked at that day.
- **Favorites** (`/api/favorites`): each account has its own links to events, with the original save time. The
  server filters, counts and pages visible events for the current session's user. No bookmark data goes into
  shared timeline responses, notification queues or the administrator's ZIP.
- **Notifications** (Web Push: RFC 8030, 8291 and 8292, no third-party library or account): a device that turns them
  on (`/api/push`) leaves its push address and keys, its language and time zone, tied to its session (signing out
  deletes it; a new password or a disabled account pauses it until the device signs in again; the app registers it
  again each time it opens), and each person chooses which ones they want (`/api/push/preferences`). A task in the app
  process does a round every minute: the devices that have reached 9:00 of their day (until 21:00) get that day's
  memories, which it finds itself with the interface's rules, and the children's birthdays (`children.birth_date`,
  counted the same way: whole years, or months during the first year); and the milestones added since the last round,
  queued in the same transaction for every device of everybody else (`milestone_notifications`), go out to them, one
  message each. Every message is encrypted for its device and signed with a VAPID key derived from `AUTH_SECRET`, and
  only sent to the push services of Apple, Google, Mozilla and Microsoft (no redirects; their addresses are never
  logged). The message is a declarative one (`"web_push": 8030`): Safari on iOS 18.4+ shows it by itself; elsewhere
  the service worker `/sw.js` (no fetch handler, no cache) shows it and opens its page. Run a single Uvicorn worker,
  as the container does, or each worker would send them.

## Technology

| Layer | Technology |
| --- | --- |
| Backend | Python 3.15, FastAPI, SQLAlchemy 2 (async), Alembic, Pydantic v2, asyncpg, Pillow + pillow-heif, FFmpeg, PyJWT |
| Frontend | React 19, TypeScript 7, Vite 8, React Router 8, TanStack Query, React Aria Components, Motion, Tabler Icons |
| Database | PostgreSQL 18 (SQLite for development and tests) |
| Packaging | uv 0.14.0, npm, multi-stage Docker build (`node:26-alpine` → `python:3.15-slim`), non-root user `app` (uid 1000) |

## Repository layout

```text
src/timelife/              FastAPI backend: settings, models, routers, media processing, backup import/export, seed and demo data
alembic/                   database migrations (run automatically when the container starts)
tests/                     backend tests (pytest)
scripts/export_openapi.py  exports the API contract to frontend/src/api/openapi.json
scripts/release_notes.py   the "What's new" section of each GitHub release, from the notes added since the previous one
frontend/                  React + Vite single-page app (src/), its static public demo (src/demo/), Playwright tests (e2e/)
docs/                      these guides and the screenshots (docs/images/, made by `npm run gen:screenshots`)
Dockerfile, docker-entrypoint.sh, docker-compose.yml, docker-compose.local.yml, .github/workflows/
```
