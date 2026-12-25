import re
import unicodedata
from collections.abc import Sequence

SLUG_MAX_LENGTH = 80
EXCERPT_LENGTH = 120


def _fold(text: str) -> str:
    decomposed = unicodedata.normalize("NFKD", text)
    return "".join(char for char in decomposed if not unicodedata.combining(char)).casefold()


def normalize_search(text: str) -> str:
    """Accent/case-insensitive search form: NFKD, no combining marks, casefold, single spaces."""
    return " ".join(_fold(text).split())


def details_search(notes: str, location: str | None) -> str:
    """One searchable string, with a word boundary between the notes and the place."""
    return normalize_search(f"{notes} {location or ''}")


def note_excerpt(notes: str, tokens: Sequence[str]) -> str | None:
    """A short window around a hit, preserving original spelling and accents."""
    text = " ".join(notes.split())
    folded = _fold(text)
    hits = [(pos, token) for token in tokens if (pos := folded.find(token)) >= 0]
    if not hits:
        return None
    if len(text) <= EXCERPT_LENGTH:
        return text

    # A character may expand (ß -> ss) or disappear when folded. Cut in the original text.
    pos, token = min(hits, key=lambda hit: hit[0])
    offsets = [i for i, char in enumerate(text) for _ in _fold(char)]
    first = offsets[pos]
    size = offsets[pos + len(token) - 1] + 1 - first
    # Leave room for a long query word, but never return an unbounded run of combining marks.
    width = max(EXCERPT_LENGTH, min(size, 200))
    padding = max(0, width - size) // 2
    start = max(0, min(first - padding, len(text) - width))
    end = start + width
    return ("…" if start else "") + text[start:end].strip() + ("…" if end < len(text) else "")


def slugify(text: str) -> str:
    """ASCII slug matching ``^[a-z0-9]+(-[a-z0-9]+)*$``, at most 80 characters ('child' if empty)."""
    ascii_text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode("ascii")
    slug = re.sub(r"[^a-z0-9]+", "-", ascii_text.lower()).strip("-")
    return slug[:SLUG_MAX_LENGTH].rstrip("-") or "child"


def search_tokens(q: str) -> list[str]:
    """Distinct normalized words, all of which must match the same event."""
    return list(dict.fromkeys(normalize_search(q).split()))
