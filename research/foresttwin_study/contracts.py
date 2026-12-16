from dataclasses import dataclass
from datetime import datetime
from pathlib import Path


@dataclass(frozen=True)
class SourceSpec:
    key: str
    url: str
    max_bytes: int


@dataclass(frozen=True)
class RawAsset:
    key: str
    sha256: str
    path: Path
    retrieved_at: datetime
    source_url: str
    http_metadata: dict[str, str]


@dataclass(frozen=True)
class Detection:
    """Unconfirmed orbital observation. observed_at is NOT availability."""

    id: str
    observed_at: datetime
    latitude: float
    longitude: float
    source_municipality: str
    source_year: int
    asset_sha256: str


@dataclass(frozen=True)
class ParseAudit:
    total_rows: int
    accepted_rows: int
    duplicate_rows: int
    filtered_rows: int
    invalid_rows: int
    encoding: str
    columns: tuple[str, ...]
    member: str


class ParseError(ValueError):
    """Fatal row error, with counts up to the rejected row (never partial output)."""

    def __init__(self, message: str, audit: ParseAudit):
        super().__init__(message)
        self.audit = audit
