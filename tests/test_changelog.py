"""Tests for the release changelog helper."""

from __future__ import annotations

from pathlib import Path

import pytest

from scripts import changelog, versioning


def _write(root: Path, text: str) -> None:
    (root / "CHANGELOG.md").write_text(text, encoding="utf-8")


def test_current_version_has_a_changelog_section() -> None:
    root = Path(__file__).resolve().parent.parent
    version = versioning.current_version(root)
    section = changelog.section_for_version(root, version)
    assert section is not None
    assert section.startswith(f"## {version}\n")
    assert "### " in section, "release notes should describe the changes"


def test_section_stops_at_the_next_version(tmp_path: Path) -> None:
    _write(
        tmp_path,
        "# Changelog\n\n## Unreleased\n\n- Not a version.\n\n"
        "## 0.4.0\n\n### Added\n\n- New thing.\n\n"
        "## 0.3.0\n\n### Fixed\n\n- Old thing.\n",
    )
    section = changelog.section_for_version(tmp_path, "0.4.0")
    assert section == "## 0.4.0\n\n### Added\n\n- New thing.\n"
    assert changelog.has_version(tmp_path, "0.3.0") is True
    assert changelog.has_version(tmp_path, "0.2.0") is False


def test_unreleased_and_inexact_headings_do_not_satisfy_a_version(
    tmp_path: Path,
) -> None:
    _write(
        tmp_path,
        "# Changelog\n\n## Unreleased\n\n- Planned.\n\n"
        "## 0.4.0 — next\n\n- Not an exact version heading.\n",
    )
    assert changelog.has_version(tmp_path, "0.4.0") is False


def test_invalid_versions_are_rejected(tmp_path: Path) -> None:
    _write(tmp_path, "## 0.4.0\n\n- Notes.\n")
    for version in ("v0.4.0", "0.4", "0.4.0-beta", "00.4.0"):
        with pytest.raises(changelog.ChangelogError, match="Invalid version"):
            changelog.section_for_version(tmp_path, version)


def test_cli_check_and_section(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    _write(tmp_path, "# Changelog\n\n## 0.4.0\n\n- Notes.\n")

    assert changelog.main(["--root", str(tmp_path), "check", "0.4.0"]) == 0
    assert "has an entry for 0.4.0" in capsys.readouterr().out

    assert changelog.main(["--root", str(tmp_path), "section", "0.4.0"]) == 0
    assert capsys.readouterr().out == "## 0.4.0\n\n- Notes.\n"

    assert changelog.main(["--root", str(tmp_path), "check", "0.5.0"]) == 1
    assert "has no '## 0.5.0' section" in capsys.readouterr().err


def test_missing_changelog_is_a_clear_error(tmp_path: Path) -> None:
    with pytest.raises(changelog.ChangelogError, match="Could not read"):
        changelog.has_version(tmp_path, "0.4.0")


def test_newest_version_is_the_first_heading(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    _write(tmp_path, "# Changelog\n\n## 0.10.0\n\n- New.\n\n## 0.9.0\n\n- Old.\n")
    assert changelog.newest_version(tmp_path) == "0.10.0"
    assert changelog.main(["--root", str(tmp_path), "newest"]) == 0
    assert capsys.readouterr().out == "0.10.0\n"


@pytest.mark.parametrize("title", ["Unreleased", "0.6.0 (unreleased)"])
def test_an_unreleased_version_waits(
    title: str, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    _write(tmp_path, f"## {title}\n\n- Planned.\n\n## 0.5.0\n\n- Old.\n")
    assert changelog.newest_version(tmp_path) is None
    assert changelog.main(["--root", str(tmp_path), "newest"]) == 0
    assert capsys.readouterr().out == "\n"


@pytest.mark.parametrize("text", ["## 0.6\n", "## v0.6.0\n", "## Next\n", "# Log\n"])
def test_an_unclear_first_heading_is_an_error(text: str, tmp_path: Path) -> None:
    _write(tmp_path, text)
    with pytest.raises(changelog.ChangelogError):
        changelog.newest_version(tmp_path)


def test_the_repository_changelog_can_be_released() -> None:
    changelog.newest_version()  # raises when the first heading is unclear
