"""docdb-studio on a schema 4.0.0 database (ADFA-6807): pages stored in ContentBlocks.

The fixture is a 2.x database converted by the real scripts/migrate_tooltip_schema.py
and then scripts/store_pages_in_blocks.py (two pages to a block), so these tests track
whatever those steps produce. Needs the brotli CLI and uv (the blocks step runs with
its own dependencies)."""

import shutil
import sqlite3
import subprocess
import sys
from pathlib import Path

import pytest

import docdb_studio as ds
from test_schema_v3 import MIGRATE, SCHEMA, _cli, _v2

BLOCKS = MIGRATE.with_name("store_pages_in_blocks.py")
PAGES = {
    "j/a/page.html": b'<html><body><h2 id="alpha">A</h2>' + b"<p>shared javadoc text</p>" * 40 + b"</body></html>",
    "j/b/page.html": b'<html><body><a name="beta">B</a>' + b"<p>shared javadoc text</p>" * 30 + b"</body></html>",
    "j/c/page.html": b'<html><body><div id="gamma">C</div>' + b"<p>shared javadoc text</p>" * 20 + b"</body></html>",
}
ROW_PAGE = ("j/logo.png", b"\x89PNG not compressed")

pytestmark = pytest.mark.skipif(
    shutil.which("brotli") is None or shutil.which("uv") is None, reason="needs the brotli CLI and uv"
)

assert "CREATE TABLE ContentTypes" not in SCHEMA  # added below, as the blocks step joins it


@pytest.fixture
def v4(tmp_path: Path) -> Path:
    db = _v2(tmp_path)
    with sqlite3.connect(db) as conn:
        conn.execute("CREATE TABLE ContentTypes (id INTEGER PRIMARY KEY AUTOINCREMENT, value TEXT NOT NULL UNIQUE, "
                     "compression TEXT NOT NULL)")
        conn.execute("INSERT INTO ContentTypes VALUES (1, 'text/html', 'brotli'), (2, 'image/png', 'none')")
        for path, plain in PAGES.items():
            conn.execute("INSERT INTO Content (path, languageID, content, contentTypeID) VALUES (?, 1, ?, 1)",
                         (path, _cli(plain)))
        conn.execute("INSERT INTO Content (path, languageID, content, contentTypeID) VALUES (?, 1, ?, 2)", ROW_PAGE)
    subprocess.run([sys.executable, str(MIGRATE), str(db)], check=True, capture_output=True)
    subprocess.run(["uv", "run", "--quiet", str(BLOCKS), str(db), "--pages-per-block", "2"],
                   check=True, capture_output=True)
    assert ds.database_major_version(db) == 4
    assert _blocks(db) == [["j/a/page.html", "j/b/page.html"], ["j/c/page.html"]]
    return db


def _q(db: Path, sql: str, params: tuple = ()) -> list:
    with sqlite3.connect(db) as conn:
        return conn.execute(sql, params).fetchall()


def _blocks(db: Path) -> list:
    """Each block's pages, in block order."""
    blocks: dict = {}
    for block_id, path in _q(db, "SELECT i.blockId, c.path FROM ContentBlockItems i JOIN Content c "
                                 "ON c.id = i.contentId ORDER BY i.blockId, i.offset"):
        blocks.setdefault(block_id, []).append(path)
    return list(blocks.values())


def _clean(db: Path) -> None:
    assert _q(db, "PRAGMA integrity_check") == [("ok",)]
    assert _q(db, "PRAGMA foreign_key_check") == []


def test_version_4_is_supported(v4: Path) -> None:
    assert ds.SUPPORTED_DATABASE_MAJOR_VERSION >= 4
    assert ds.get_total_count(v4) == 3  # tooltips read as on 3.0.0


def test_blocked_pages_are_served_and_rows_still_are(v4: Path) -> None:
    for path, plain in PAGES.items():
        assert ds.fetch_content_for_path(v4, path) == (plain, "text/html")
    assert ds.fetch_content_for_path(v4, ROW_PAGE[0]) == (ROW_PAGE[1], "image/png")


def test_anchors_of_blocked_pages(v4: Path) -> None:
    assert ds.get_html_anchors_for_path(v4, "j/a/page.html") == ["alpha"]
    assert ds.get_html_anchors_for_path(v4, "j/b/page.html") == ["beta"]
    assert ds.get_html_anchors_for_path(v4, "j/c/page.html") == ["gamma"]


def test_sizes_count_each_page_its_share_of_its_block(v4: Path) -> None:
    sizes = dict(ds.get_paths_with_sizes(v4))
    stored = dict(_q(v4, "SELECT id, LENGTH(data) FROM ContentBlocks"))
    first, second = sorted(stored)
    assert sizes["j/a/page.html"] > sizes["j/b/page.html"] > 0  # a decodes longer than b
    assert stored[first] - 2 < sizes["j/a/page.html"] + sizes["j/b/page.html"] <= stored[first]  # rounded down
    assert sizes["j/c/page.html"] == stored[second]
    assert sizes[ROW_PAGE[0]] == len(ROW_PAGE[1])


def _import(db: Path, folder: Path) -> None:
    scan = ds.prescan_content_import(db, folder, ds.get_content_types(db))
    ds.import_content_files(db, scan.mapped, 1, "test", "j", scan.orphan_row_ids, scan.overwrite_row_ids_by_base)


def test_reimporting_the_folder_takes_its_pages_out_of_their_blocks(v4: Path, tmp_path: Path) -> None:
    # An import replaces a whole top-level folder, so every blocked page under it becomes a row again.
    for path, plain in PAGES.items():
        (tmp_path / path).parent.mkdir(parents=True, exist_ok=True)
        (tmp_path / path).write_bytes(plain)
    (tmp_path / ROW_PAGE[0]).write_bytes(ROW_PAGE[1])
    (tmp_path / "j/a/page.html").write_bytes(b'<html><p id="new">new</p></html>')
    _import(v4, tmp_path / "j")
    assert _q(v4, "SELECT COUNT(*) FROM ContentBlockItems") == [(0,)]
    assert _q(v4, "SELECT COUNT(*) FROM ContentBlocks") == [(0,)]
    assert ds.fetch_content_for_path(v4, "j/a/page.html") == (b'<html><p id="new">new</p></html>', "text/html")
    assert ds.get_html_anchors_for_path(v4, "j/a/page.html") == ["new"]
    for path in ("j/b/page.html", "j/c/page.html"):
        assert ds.fetch_content_for_path(v4, path) == (PAGES[path], "text/html")
    _clean(v4)


def test_deleting_one_blocked_row_keeps_the_rest_of_its_block(v4: Path) -> None:
    (row_id,) = _q(v4, "SELECT id FROM Content WHERE path = 'j/a/page.html'")[0]
    with sqlite3.connect(v4) as conn:
        ds._delete_content_by_ids(conn, [row_id])
        ds._drop_unreferenced_blocks(conn)
    assert _blocks(v4) == [["j/b/page.html"], ["j/c/page.html"]]
    assert ds.fetch_content_for_path(v4, "j/a/page.html") is None
    assert ds.fetch_content_for_path(v4, "j/b/page.html") == (PAGES["j/b/page.html"], "text/html")
    _clean(v4)


def test_deleting_orphans_drops_their_items_and_emptied_blocks(v4: Path, tmp_path: Path) -> None:
    folder = tmp_path / "j"
    folder.mkdir()
    (folder / "logo.png").write_bytes(ROW_PAGE[1])  # every blocked page is an orphan
    _import(v4, folder)
    assert _q(v4, "SELECT path FROM Content WHERE path GLOB 'j/*'") == [(ROW_PAGE[0],)]
    assert _q(v4, "SELECT COUNT(*) FROM ContentBlockItems") == [(0,)]
    assert _q(v4, "SELECT COUNT(*) FROM ContentBlocks") == [(0,)]
    _clean(v4)
