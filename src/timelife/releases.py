"""On-demand update checks, shared by the administrators of one installation."""

import asyncio
import logging
import re
from datetime import date
from time import monotonic

import httpx

from .config import Settings
from .contracts import VersionStatus, VersionStatusOut

log = logging.getLogger(__name__)
LATEST_RELEASE = "https://api.github.com/repos/DrDonoso/timelife/releases/latest"
CHECK_TIMEOUT = 4
SUCCESS_TTL = 60 * 60
FAILURE_TTL = 5 * 60


def release_key(tag: str) -> tuple[date, int] | None:
    """The first release of a day has no suffix; the next ones are .02, .03, …"""
    match = re.fullmatch(r"v?([0-9]{8})(?:\.([0-9]+))?", tag)
    if not match:
        return None
    try:
        day = date.fromisoformat(match[1])
        number = int(match[2] or 1)
    except ValueError:
        return None
    return (day, number) if number > 0 else None


class ReleaseChecker:
    def __init__(self, config: Settings, transport: httpx.AsyncBaseTransport | None = None):
        self.config = config
        self.transport = transport
        self.lock = asyncio.Lock()
        self.cached: VersionStatusOut | None = None
        self.expires = 0.0

    async def status(self) -> VersionStatusOut:
        async with self.lock:
            if self.cached is None or monotonic() >= self.expires:
                self.cached = await self._check()
                ttl = FAILURE_TTL if self.cached.status == "unknown" else SUCCESS_TTL
                self.expires = monotonic() + ttl
            return self.cached

    def _result(self, status: VersionStatus, latest: str | None = None) -> VersionStatusOut:
        return VersionStatusOut(
            version=self.config.image_tag, build_date=self.config.build_date,
            status=status, latest=latest,
        )

    async def _check(self) -> VersionStatusOut:
        if not self.config.check_for_updates:
            return self._result("disabled")
        installed = release_key(self.config.image_tag)
        if installed is None:
            return self._result("local" if self.config.image_tag == "development" else "unknown")

        try:
            async with asyncio.timeout(CHECK_TIMEOUT), httpx.AsyncClient(
                transport=self.transport, follow_redirects=False
            ) as client:
                response = await client.get(LATEST_RELEASE, headers={"User-Agent": "Timelife"})
                response.raise_for_status()
                data = response.json()
            tag = data.get("tag_name") if isinstance(data, dict) else None
            latest = release_key(tag) if isinstance(tag, str) else None
            if latest is None:
                raise ValueError("Invalid release tag")
        except (httpx.HTTPError, TimeoutError, ValueError, RecursionError) as error:
            log.warning("Could not check the latest Timelife release (%s)", type(error).__name__)
            return self._result("unknown")
        return self._result("outdated" if installed < latest else "current", tag)
