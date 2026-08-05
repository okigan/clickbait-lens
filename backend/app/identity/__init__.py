from .normalize import (
    canonical_key,
    looks_like_person,
    normalize_name,
    parse_byline,
    parse_channel,
    split_byline,
)
from .resolver import resolve_authors

__all__ = [
    "canonical_key",
    "looks_like_person",
    "normalize_name",
    "parse_byline",
    "parse_channel",
    "resolve_authors",
    "split_byline",
]
