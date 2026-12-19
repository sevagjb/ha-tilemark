"""Tests for the release versioning helper."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from scripts import versioning


def _make_repository(root: Path, version: str = "1.2.3") -> Path:
    integration = root / "custom_components" / "tilemark"
    integration.mkdir(parents=True)
    (integration / "manifest.json").write_text(
        json.dumps(
            {
                "domain": "tilemark",
                "name": "TileMark",
                "codeowners": ["@sevagjb"],
                "version": version,
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    (integration / "const.py").write_text(
        f'"""Constants."""\n\nUSER_AGENT = "HomeAssistant-TileMark/{version}"\n',
        encoding="utf-8",
    )
    (root / "package.json").write_text(
        json.dumps({"name": "ha-tilemark", "version": version}, indent=2) + "\n",
        encoding="utf-8",
    )
    (root / "package-lock.json").write_text(
        json.dumps(
            {
                "name": "ha-tilemark",
                "version": version,
                "lockfileVersion": 3,
                "packages": {
                    "": {
                        "name": "ha-tilemark",
                        "version": version,
                        "devDependencies": {"jsdom": "^31.3.0"},
                    }
                },
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    return root


def test_repository_versions_are_consistent() -> None:
    root = Path(__file__).resolve().parent.parent
    version = versioning.current_version(root)
    assert versioning.parse_version(version) == versioning.parse_version(version)


def test_set_version_updates_every_copy(tmp_path: Path) -> None:
    root = _make_repository(tmp_path)

    assert versioning.set_version("1.3.0", root) == "1.2.3"

    assert versioning.current_version(root) == "1.3.0"
    assert versioning._user_agent_version(root) == "1.3.0"
    assert versioning._lockfile_versions(root) == ("1.3.0", "1.3.0")
    manifest = json.loads((root / versioning.MANIFEST).read_text(encoding="utf-8"))
    assert manifest == {
        "domain": "tilemark",
        "name": "TileMark",
        "codeowners": ["@sevagjb"],
        "version": "1.3.0",
    }


def test_set_version_rejects_bad_and_non_increasing_versions(tmp_path: Path) -> None:
    root = _make_repository(tmp_path)

    for version in ("v1.2.4", "1.2", "1.2.3-beta", "01.2.3", "1.2.3 ", ""):
        with pytest.raises(versioning.VersionError, match="Invalid version"):
            versioning.set_version(version, root)

    for version in ("1.2.3", "1.2.2", "1.2.0"):
        with pytest.raises(versioning.VersionError, match="must be greater"):
            versioning.set_version(version, root)

    assert versioning.current_version(root) == "1.2.3"


def test_mismatched_versions_are_reported(tmp_path: Path) -> None:
    root = _make_repository(tmp_path)
    path = root / "package.json"
    data = json.loads(path.read_text(encoding="utf-8"))
    data["version"] = "9.9.9"
    path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")

    with pytest.raises(versioning.VersionError, match="disagree") as exc_info:
        versioning.current_version(root)
    assert "package.json: 9.9.9" in str(exc_info.value)
    assert "manifest.json: 1.2.3" in str(exc_info.value)


def test_check_cli_accepts_matching_tag_and_rejects_other_tag(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    root = _make_repository(tmp_path)

    assert versioning.main(["--root", str(root), "check", "--tag", "v1.2.3"]) == 0
    assert "Version 1.2.3 is consistent" in capsys.readouterr().out

    assert versioning.main(["--root", str(root), "check", "--tag", "v1.2.4"]) == 1
    assert "does not match manifest version" in capsys.readouterr().err


def test_manifest_without_top_level_version_is_reported(tmp_path: Path) -> None:
    root = _make_repository(tmp_path)
    path = root / "package.json"
    path.write_text(
        json.dumps({"name": "ha-tilemark"}, indent=2) + "\n", encoding="utf-8"
    )

    with pytest.raises(KeyError, match="version"):
        versioning.read_versions(root)


def test_duplicate_package_version_does_not_confuse_lockfile_update(
    tmp_path: Path,
) -> None:
    root = _make_repository(tmp_path)
    lock_path = root / "package-lock.json"
    lock = json.loads(lock_path.read_text(encoding="utf-8"))
    lock["packages"]["node_modules/example"] = {
        "name": "example",
        "version": "1.2.3",
    }
    lock_path.write_text(json.dumps(lock, indent=2) + "\n", encoding="utf-8")

    assert versioning.set_version("2.0.0", root) == "1.2.3"
    lock = json.loads(lock_path.read_text(encoding="utf-8"))
    assert lock["version"] == "2.0.0"
    assert lock["packages"][""]["version"] == "2.0.0"
    assert lock["packages"]["node_modules/example"]["version"] == "1.2.3"
