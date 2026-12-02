"""Poll INPE's public ten-minute CSVs. Run from the repository root."""
import argparse
import csv
import hashlib
import io
import json
import logging
import os
import sqlite3
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, build_opener

from shapely.geometry import Point

from .cli import SOURCE_SPECS
from .contracts import RawAsset
from .geography import load_ms_municipalities
from .sources import _OfficialRedirect, fetch_source

BASE = "https://dataserver-coids.inpe.br/queimadas/queimadas/focos/csv/10min/"
GEOMETRY = "33bd880f2d996c62fc967d4fa4472deb493ab5c1d4bdc5bc4f36c50fb7830534"
CODES = {"5000203", "5002308", "5004403", "5007802", "5008305"}
STEP = timedelta(minutes=10)


def stamp(value):
    return value.astimezone(UTC).isoformat().replace("+00:00", "Z")


def municipalities(root):
    spec = next(s for s in SOURCE_SPECS if s.key == "ibge-ms-2023")
    path = root / GEOMETRY / "original.zip"
    if path.exists():
        records = (root / "manifest.jsonl").read_text(encoding="utf8").splitlines()
        entry = next(e for e in map(json.loads, records) if e["sha256"] == GEOMETRY)
        asset = RawAsset(spec.key, GEOMETRY, path, datetime.fromisoformat(entry["retrieved_at"]),
                         spec.url, entry["http_metadata"])
    else:
        asset = fetch_source(spec, root)
    if asset.sha256 != GEOMETRY:
        raise ValueError("Malha IBGE diverge do manifesto 2023")
    frame = load_ms_municipalities(asset, "2023").to_crs(4326)
    region = frame[frame.CD_MUN.isin(CODES)].sort_values("CD_MUN")
    if set(region.CD_MUN) != CODES:
        raise ValueError("Recorte municipal incompleto")
    return region


def name(slot):
    return slot.strftime("focos_10min_%Y%m%d_%H%M.csv")


def download(slot):
    request = Request(BASE + name(slot), headers={"User-Agent": "ForestTwin-FireOps/1"})
    try:
        with build_opener(_OfficialRedirect()).open(request, timeout=20) as response:
            payload = response.read(10_000_001)
            if len(payload) > 10_000_000:
                raise ValueError("Lote excede 10 MB")
        return slot, payload, stamp(datetime.now(UTC)), None
    except (OSError, ValueError) as exc:
        return slot, None, stamp(datetime.now(UTC)), (
            f"HTTP {exc.code}" if isinstance(exc, HTTPError) else type(exc).__name__)


def parse(payload, available, region):
    rows = csv.DictReader(io.StringIO(payload.decode("utf-8-sig")))
    if rows.fieldnames != ["lat", "lon", "satelite", "data"]:
        raise ValueError("Cabeçalho INPE desconhecido")
    result = {}
    west, south, east, north = region.total_bounds
    total = 0
    for row in rows:
        total += 1
        lat, lon = float(row["lat"]), float(row["lon"])
        observed = datetime.strptime(row["data"].strip(), "%Y-%m-%d %H:%M:%S").replace(tzinfo=UTC)
        satellite = row["satelite"].strip()
        if (None in row or not satellite or observed > datetime.fromisoformat(available)
                or not -90 <= lat <= 90 or not -180 <= lon <= 180):
            raise ValueError("Linha INPE inválida")
        if west <= lon <= east and south <= lat <= north:
            covers = region[region.geometry.covers(Point(lon, lat))]
            if len(covers):
                code = covers.iloc[0].CD_MUN
                key = hashlib.sha256(f"{satellite}|{observed.isoformat()}|{lat}|{lon}".encode()).hexdigest()
                result[key] = dict(id=key, municipality_code=code, observed_at=stamp(observed),
                                   satellite=satellite, latitude=lat, longitude=lon)
    return total, list(result.values())


def initialize(db):
    db.executescript("""
    CREATE TABLE IF NOT EXISTS blob (hash TEXT PRIMARY KEY, payload BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS version (slot TEXT, hash TEXT, available TEXT, total INTEGER,
        rows TEXT NOT NULL, PRIMARY KEY(slot,hash));
    CREATE TABLE IF NOT EXISTS attempt (seq INTEGER PRIMARY KEY, slot TEXT, at TEXT, hash TEXT, error TEXT);
    CREATE INDEX IF NOT EXISTS attempt_slot ON attempt(slot,seq);
    CREATE TRIGGER IF NOT EXISTS blob_no_update BEFORE UPDATE ON blob BEGIN SELECT RAISE(ABORT, 'immutable blob'); END;
    CREATE TRIGGER IF NOT EXISTS blob_no_delete BEFORE DELETE ON blob BEGIN SELECT RAISE(ABORT, 'immutable blob'); END;
    CREATE TRIGGER IF NOT EXISTS version_no_update BEFORE UPDATE ON version BEGIN SELECT RAISE(ABORT, 'immutable version'); END;
    CREATE TRIGGER IF NOT EXISTS version_no_delete BEFORE DELETE ON version BEGIN SELECT RAISE(ABORT, 'immutable version'); END;
    CREATE TRIGGER IF NOT EXISTS attempt_no_update BEFORE UPDATE ON attempt BEGIN SELECT RAISE(ABORT, 'immutable attempt'); END;
    CREATE TRIGGER IF NOT EXISTS attempt_no_delete BEFORE DELETE ON attempt BEGIN SELECT RAISE(ABORT, 'immutable attempt'); END;
    """)


def ingest(db, slot, payload, at, error, region):
    key = stamp(slot)
    digest = hashlib.sha256(payload).hexdigest() if payload is not None else None
    with db:
        if payload is not None:
            db.execute("INSERT OR IGNORE INTO blob VALUES (?,?)", (digest, payload))
            try:
                total, rows = parse(payload, at, region)
                db.execute("INSERT OR IGNORE INTO version VALUES (?,?,?,?,?)",
                           (key, digest, at, total, json.dumps(rows)))
            except (ValueError, KeyError, AttributeError, TypeError, csv.Error) as exc:
                error = f"CSV inválido ({type(exc).__name__})"
        db.execute("INSERT INTO attempt(slot,at,hash,error) VALUES (?,?,?,?)", (key, at, digest, error))


def slots(now, count):
    end = now.replace(minute=now.minute // 10 * 10, second=0, microsecond=0) - STEP
    return [end - i * STEP for i in range(count)]


def snapshot(db, window, region, now):
    batches, detections, gaps = [], {}, []
    for slot in window:
        key = stamp(slot)
        last = db.execute("SELECT hash,error FROM attempt WHERE slot=? ORDER BY seq DESC LIMIT 1",
                          (key,)).fetchone()
        if not last or last[1]:
            gaps.append({"slot": key, "reason": last[1] if last else "Aguardando coleta"})
            continue
        digest = last[0]
        at, total, encoded = db.execute("SELECT available,total,rows FROM version WHERE slot=? AND hash=?",
                                        (key,digest)).fetchone()
        rows = json.loads(encoded)
        batches.append(dict(slot=key, source_url=BASE+name(slot), sha256=digest,
                            available_at=at, total_rows=total, regional_rows=len(rows)))
        for row in rows:
            existing = detections.get(row["id"])
            if existing is None or at < existing["available_at"]:
                detections[row["id"]] = dict(**row, available_at=at, ingested_at=at,
                    source_url=BASE+name(slot), sha256=digest, data_origin="external",
                    kind="orbital_unconfirmed")
    return dict(schema_version="1.0", data_origin="external", as_of=stamp(now),
                geometry_sha256=GEOMETRY, municipalities=dict(zip(region.CD_MUN, region.NM_MUN)),
                window_start=stamp(window[-1]), window_end=stamp(window[0]),
                expected_batches=len(window), batches=batches, gaps=gaps,
                detections=sorted(detections.values(), key=lambda r:r["observed_at"], reverse=True))


def publish(path, document):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False, mode="w", encoding="utf8") as temp:
        json.dump(document, temp, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    try:
        os.replace(temp.name, path)
    finally:
        Path(temp.name).unlink(missing_ok=True)


def collect(repo, count):
    if not 1 <= count <= 144:
        raise ValueError("Expected 1..144 batches")
    root = repo / "research/data/raw"
    root.mkdir(parents=True, exist_ok=True)
    # Separate connection holds a process-wide poll lease across ingest commits.
    # SQLite releases this lease even when the process exits unexpectedly.
    with sqlite3.connect(root / "inpe-poll-lock.sqlite3", timeout=60) as lease:
        lease.execute("BEGIN EXCLUSIVE")
        return _collect_locked(repo, count, root)


def _collect_locked(repo, count, root):
    region = municipalities(root)
    with sqlite3.connect(root / "inpe-live.sqlite3", timeout=60) as db:
        initialize(db)
        window = slots(datetime.now(UTC), count)
        pending = []
        for slot in window:
            last = db.execute("SELECT error FROM attempt WHERE slot=? ORDER BY seq DESC LIMIT 1",
                              (stamp(slot),)).fetchone()
            if not last or last[0] or slot in window[:6]:
                pending.append(slot)
        with ThreadPoolExecutor(max_workers=4) as pool:
            for item in pool.map(download, pending):
                ingest(db, *item, region)
        db.execute("BEGIN IMMEDIATE")
        doc = snapshot(db, window, region, datetime.now(UTC))
        dest = repo / "public/live/inpe.json"
        if not dest.exists() or json.loads(dest.read_text(encoding="utf8"))["window_end"] <= doc["window_end"]:
            publish(dest, doc)
    return doc


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--watch", action="store_true")
    parser.add_argument("--repo-root", type=Path, default=Path.cwd())
    parser.add_argument("--batches", type=int, choices=range(1, 145), default=144, metavar="1..144")
    args = parser.parse_args()
    while True:
        try:
            doc = collect(args.repo_root.resolve(), args.batches)
            print(f"{doc['as_of']} | {len(doc['batches'])}/{doc['expected_batches']} lotes | "
                  f"{len(doc['detections'])} detecções regionais", flush=True)
        except Exception:
            if not args.watch:
                raise
            logging.exception("Falha na coleta INPE")
        if not args.watch:
            return
        time.sleep(600)


if __name__ == "__main__":
    main()
