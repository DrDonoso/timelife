"""Frame-level checks and independent measurements of the encoded year films."""

import datetime as dt
import json
import subprocess
import uuid
from pathlib import Path
from typing import Any, Literal

import pytest
from PIL import Image, ImageChops

from timelife import year_video_render as film
from timelife.contracts import VideoCut, YearVideoCoverOut, YearVideoIn, YearVideoSceneOut
from timelife.errors import AppError

from .helpers_media import clip, requires_ffmpeg

TIMINGS = [
    ("full", 1, 3), ("full", 8, 24), ("full", 39, 117), ("full", 40, 120),
    ("full", 41, 120), ("full", 50, 120), ("full", 59, 120), ("full", 60, 120),
    ("full", 61, 122), ("full", 75, 150), ("full", 300, 600), ("highlights", 30, 90),
]


def options(**changes: Any) -> YearVideoIn:
    return YearVideoIn.model_validate({
        "year": 2025, "child_ids": [1], "revision": "a" * 64, "cut": "full",
        "event_ids": None, "poster_ids": [], "locale": "es", "dates": True,
        "fades": True, "motion": False, "resolution": 720, **changes,
    })


def scene(number: int, kind: Literal["photo", "video", "poster"] | None = None) -> YearVideoSceneOut:
    cover = None if not kind else YearVideoCoverOut(
        id=uuid.uuid4(), kind=kind, display_url="/display", thumb_url="/thumb",
        video_url="/video" if kind == "video" else None,
    )
    return YearVideoSceneOut(
        id=number, title=f"Al jardín {number}", date=dt.date(2025, 3, 8), day_order=number,
        created_at=dt.datetime(2025, 3, 8, tzinfo=dt.UTC), child_ids=[1], cover=cover,
    )


def picture(root: Path, item: YearVideoSceneOut, color: str, size: tuple[int, int] = (160, 90)) -> Path:
    assert item.cover
    folder = root / str(item.cover.id)
    folder.mkdir()
    Image.new("RGB", size, color).save(folder / "display.webp", lossless=True)
    return folder


@pytest.mark.parametrize(("cut", "count", "seconds"), TIMINGS)
def test_composition_counts_actual_frames_before_encoding(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, cut: VideoCut, count: int, seconds: int
) -> None:
    monkeypatch.setattr(film, "dimensions", lambda _: (160, 90))
    scenes = [scene(i + 1) for i in range(count)]
    frames = film.Renderer().frames(tmp_path, scenes, options(cut=cut))
    assert sum(1 for _ in frames) == seconds * 25


@pytest.mark.parametrize("fades", [False, True])
def test_stills_mix_directly_with_one_caption_and_no_extra_frames(tmp_path: Path, fades: bool) -> None:
    photo, poster = scene(1, "photo"), scene(2, "poster")
    picture(tmp_path, photo, "red")
    picture(tmp_path, poster, "blue")
    frames = film.Renderer().frames(tmp_path, [photo, poster], options(fades=fades))
    colors = []
    greens = []
    for frame in frames:
        colors.append(frame.getpixel((640, 80)))
        greens.append(frame.getextrema()[1][1])
    assert len(colors) == 150
    assert colors[12] == (255, 0, 0) and colors[137] == (0, 0, 255)
    assert greens[69] == greens[80] == 255
    if fades:
        assert colors[0] == colors[-1] == (0, 0, 0)
        assert colors[6] == (127, 0, 0) and colors[-7] == (0, 0, 127)
        assert colors[75] == (127, 0, 127)
        assert all(red + blue >= 254 for red, _, blue in colors[12:-12])
        assert greens[72] > greens[74] > greens[75] == 0 < greens[76] < greens[78]
    else:
        assert colors[:75] == [(255, 0, 0)] * 75
        assert colors[75:] == [(0, 0, 255)] * 75
        assert min(greens) == 255


def test_gentle_motion_keeps_the_whole_photo_inside_the_matte(tmp_path: Path) -> None:
    photo = scene(1, "photo")
    folder = picture(tmp_path, photo, "white", (100, 200))
    matte = Image.new("RGB", (320, 180), film.MATTE)

    def bounds(motion: bool) -> list[Any]:
        pictures = film.stills(folder / "display.webp", matte.size, 5, motion)
        return [ImageChops.difference(frame, matte).getbbox() for frame in pictures]

    assert bounds(False) == [(115, 0, 205, 180)] * 5
    moving = bounds(True)
    assert moving[0] == (117, 3, 203, 176)
    assert moving[2] == (116, 2, 204, 178)
    assert moving[-1] == (115, 0, 205, 180)


@pytest.mark.parametrize("resolution", [720, 1080])
def test_text_cards_fit_long_titles_and_optional_local_dates(resolution: int) -> None:
    item = scene(1)
    item.title = ("WWWWWWWWWW " * 11)[:120]
    size = film.dimensions(resolution)
    matte = Image.new("RGB", size, film.MATTE)
    without = film.Caption(item, options(dates=False), size).over(matte)
    for locale, label in [("es", "8 de marzo de 2025"), ("en", "8 March 2025"), ("pt", "8 de março de 2025")]:
        assert film.date_text(item.date, locale) == label
        caption = film.Caption(item, options(locale=locale), size)
        image = caption.over(matte)
        assert ImageChops.difference(image, without).getbbox()
        left, top, right, bottom = ImageChops.difference(image, matte).getbbox()
        assert 0 < left < right < size[0]
        assert 0 < top < bottom < size[1]


def test_missing_processed_cover_fails_instead_of_using_an_original_or_omitting_it(tmp_path: Path) -> None:
    photo = scene(1, "photo")
    folder = picture(tmp_path, photo, "red")
    (folder / "display.webp").rename(folder / "original.webp")
    with pytest.raises(AppError, match="year_video_media"):
        next(film.Renderer().frames(tmp_path, [photo], options()))
    assert (folder / "original.webp").exists()


def test_verification_rejects_incomplete_or_unexpected_streams() -> None:
    stream = {
        "codec_name": "h264", "pix_fmt": "yuv420p", "avg_frame_rate": "25/1",
        "width": 1280, "height": 720, "duration": "3.000", "nb_frames": "75",
    }
    film.verify(json.dumps({"streams": [stream]}).encode(), (1280, 720), 75)
    for streams in [
        [], [stream, {"codec_type": "audio"}], [{**stream, "duration": "3.08"}],
        [{**stream, "nb_frames": "74"}], [{**stream, "codec_name": "hevc"}],
        [{**stream, "width": 1920}], [{**stream, "avg_frame_rate": "24/1"}],
    ]:
        with pytest.raises(AppError, match="year_video_failed"):
            film.verify(json.dumps({"streams": streams}).encode(), (1280, 720), 75)


def measure(path: Path, size: tuple[int, int], seconds: int) -> None:
    output = subprocess.check_output([
        "ffprobe", "-v", "error", "-count_frames", "-show_streams", "-show_format",
        "-show_chapters", "-of", "json", str(path),
    ])
    report = json.loads(output)
    stream, = report["streams"]
    assert (stream["codec_type"], stream["codec_name"], stream["pix_fmt"]) == ("video", "h264", "yuv420p")
    assert (stream["width"], stream["height"]) == size
    assert stream["avg_frame_rate"] == "25/1"
    assert int(stream["nb_read_frames"]) == 25 * seconds
    assert abs(float(report["format"]["duration"]) - seconds) <= 1 / 25
    assert not report["chapters"]
    assert b"private-marker" not in output
    for section in [report["format"], stream]:
        assert not any("location" in tag.lower() for tag in section.get("tags", {}))
    data = path.read_bytes()
    assert 0 < data.index(b"moov") < data.index(b"mdat")


@requires_ffmpeg
@pytest.mark.parametrize(("cut", "count", "seconds"), TIMINGS)
@pytest.mark.parametrize("effects", [False, True])
def test_encoded_running_times(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, cut: VideoCut, count: int, seconds: int,
    effects: bool,
) -> None:
    # Keep the long timing matrix small; the mixed-media test encodes both production sizes.
    monkeypatch.setattr(film, "dimensions", lambda _: (256, 144))
    scenes = [scene(1, "photo"), *(scene(i + 1) for i in range(1, count))]
    picture(tmp_path, scenes[0], "red")
    target = tmp_path / "year.mp4"
    renderer = film.Renderer()
    renderer.render(tmp_path, scenes, options(cut=cut, fades=effects, motion=effects), target)
    measure(target, (256, 144), seconds)
    assert renderer.done == seconds * 25
    assert not target.with_suffix(".partial").exists()


def decoded(path: Path, indices: list[int]) -> dict[int, Image.Image]:
    select = "+".join(f"eq(n\\,{i})" for i in indices)
    data = subprocess.check_output([
        "ffmpeg", "-nostdin", "-v", "error", "-i", str(path), "-vf", f"select={select},scale=160:90",
        "-fps_mode", "passthrough", "-pix_fmt", "rgb24", "-threads:v", "1", "-f", "rawvideo", "pipe:1",
    ])
    length = 160 * 90 * 3
    assert len(data) == length * len(indices)
    return {
        index: Image.frombytes("RGB", (160, 90), data[i * length:(i + 1) * length])
        for i, index in enumerate(indices)
    }


@requires_ffmpeg
@pytest.mark.parametrize("resolution", [720, 1080])
def test_encoded_mixed_film_and_short_clip_freeze(tmp_path: Path, resolution: int) -> None:
    photo, video, poster, text = scene(1, "photo"), scene(2, "video"), scene(3, "poster"), scene(4)
    picture(tmp_path, photo, "red")
    picture(tmp_path, poster, "yellow")
    folder = picture(tmp_path, video, "white")
    clip(
        folder, "video.mp4", "-f", "lavfi", "-i",
        "color=c=lime:s=160x90:r=25:d=0.8,drawbox=color=blue:t=fill:enable='gte(t,0.56)'",
        "-f", "lavfi", "-i", "sine=frequency=440:duration=0.8",
        "-metadata", "title=private-marker", "-metadata", "location=+40.0-003.0/",
        "-c:v", "libx264", "-c:a", "aac",
    )
    target = tmp_path / "year.mp4"
    film.Renderer().render(tmp_path, [photo, video, poster, text], options(resolution=resolution, motion=True), target)
    measure(target, (resolution * 16 // 9, resolution), 12)
    frames = decoded(target, [0, 6, 12, 69, 75, 80, 88, 140, 190, 250, 293, 299])

    def color(index: int) -> tuple[int, int, int]:
        return frames[index].getpixel((80, 15))

    assert max(color(0)) < 10 and max(color(299)) < 10
    assert 100 < color(6)[0] < 155 and color(12)[0] > 225
    assert color(69)[0] > 225
    red, green, blue = color(75)
    assert 100 < red < 155 and 100 < green < 155 and blue < 30
    assert color(80)[1] > 225
    assert color(88)[2] > 225 and color(140)[2] > 225
    assert min(color(190)[:2]) > 225
    assert frames[250].getextrema()[1][1] > 200
    assert 0 < color(293)[0] < color(250)[0]
