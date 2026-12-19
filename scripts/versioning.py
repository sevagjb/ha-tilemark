#!/usr/bin/env python3
"""Check and update all version strings for a TileMark integration release.

The version is deliberately kept in four files because each consumer needs it:

* custom_components/tilemark/manifest.json - Home Assistant / Marketplace
* custom_components/tilemark/const.py      - User-Agent sent to TileMark
* package.json                             - repository tooling
* package-lock.json                        - lockfile root version

Usage:
    python scripts/versioning.py check
    python scripts/versioning.py check --tag v0.2.0
    python scripts/versioning.py set 0.2.0
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
VERSION_RE = re.compile(r"^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$")
USER_AGENT_RE = re.compile(
    r'^(USER_AGENT\s*=\s*"HomeAssistant-TileMark/)([^"]+)(")',
    re.MULTILINE,
)

MANIFEST = Path("custom_components/tilemark/manifest.json")
CONST = Path("custom_components/tilemark/const.py")
PACKAGE = Path("package.json")
LOCKFILE = Path("package-lock.json")


class VersionError(ValueError):
    """A version is invalid or the copies disagree."""


def parse_version(value: str) -> tuple[int, int, int]:
    """Return the numeric tuple for a stable X.Y.Z version."""
    match = VERSION_RE.fullmatch(value)
    if match is None:
        raise VersionError(
            f"Invalid version {value!r}; use X.Y.Z without a leading v (for example 0.2.0)."
        )
    return tuple(int(part) for part in match.groups())  # type: ignore[return-value]


def _manifest_version(root: Path) -> str:
    return str(json.loads((root / MANIFEST).read_text(encoding="utf-8"))["version"])


def _package_version(root: Path) -> str:
    return str(json.loads((root / PACKAGE).read_text(encoding="utf-8"))["version"])


def _lockfile_versions(root: Path) -> tuple[str, str]:
    lock = json.loads((root / LOCKFILE).read_text(encoding="utf-8"))
    return str(lock["version"]), str(lock["packages"][""]["version"])


def _user_agent_version(root: Path) -> str:
    text = (root / CONST).read_text(encoding="utf-8")
    match = USER_AGENT_RE.search(text)
    if match is None:
        raise VersionError(f"Could not find the TileMark User-Agent version in {CONST}")
    return match.group(2)


def read_versions(root: Path = REPO_ROOT) -> dict[str, str]:
    """Return every version source and fail if they are not identical."""
    manifest = _manifest_version(root)
    package = _package_version(root)
    lock_root, lock_package = _lockfile_versions(root)
    user_agent = _user_agent_version(root)

    versions = {
        "manifest.json": manifest,
        "package.json": package,
        "package-lock.json": lock_root,
        "package-lock.json packages['']": lock_package,
        "const.py User-Agent": user_agent,
    }
    distinct = set(versions.values())
    if len(distinct) != 1:
        details = "\n".join(
            f"  {source}: {value}" for source, value in versions.items()
        )
        raise VersionError(f"Version strings disagree:\n{details}")

    version = manifest
    parse_version(version)
    return versions


def current_version(root: Path = REPO_ROOT) -> str:
    """Return the single current version after checking all copies agree."""
    return read_versions(root)["manifest.json"]


def _replace_json_version(text: str, old: str, new: str, *, indent: int) -> str:
    """Replace one top-level JSON version string without reformatting the file."""
    spaces = " " * indent
    pattern = re.compile(
        rf'^({re.escape(spaces)}"version"\s*:\s*"){re.escape(old)}(")',
        re.MULTILINE,
    )
    updated, count = pattern.subn(rf"\g<1>{new}\g<2>", text, count=1)
    if count != 1:
        raise VersionError(
            f"Could not find the top-level version string at indent {indent}"
        )
    return updated


def set_version(new_version: str, root: Path = REPO_ROOT) -> str:
    """Set every version source to new_version and return the previous version."""
    new_tuple = parse_version(new_version)
    old_version = current_version(root)
    old_tuple = parse_version(old_version)
    if new_tuple <= old_tuple:
        raise VersionError(
            f"New version {new_version} must be greater than current version {old_version}."
        )

    # manifest.json and package.json have one top-level "version".
    for relative in (MANIFEST, PACKAGE):
        path = root / relative
        text = path.read_text(encoding="utf-8")
        path.write_text(
            _replace_json_version(text, old_version, new_version, indent=2),
            encoding="utf-8",
            newline="\n",
        )

    # package-lock.json has both the top-level version and the root package entry.
    lock_path = root / LOCKFILE
    lock_text = lock_path.read_text(encoding="utf-8")
    lock_text = _replace_json_version(lock_text, old_version, new_version, indent=2)
    nested = re.compile(
        r'(\n    "": \{\n      "name": "[^"]+",\n      "version": ")[^"]+(")'
    )
    lock_text, count = nested.subn(rf"\g<1>{new_version}\g<2>", lock_text, count=1)
    if count != 1:
        raise VersionError(
            "Could not find the root package version in package-lock.json"
        )
    lock_path.write_text(lock_text, encoding="utf-8", newline="\n")

    # Keep the user agent in sync without depending on a JSON formatter.
    const_path = root / CONST
    const_text = const_path.read_text(encoding="utf-8")
    const_text, count = USER_AGENT_RE.subn(
        rf"\g<1>{new_version}\g<3>", const_text, count=1
    )
    if count != 1:
        raise VersionError(f"Could not update the TileMark User-Agent in {CONST}")
    const_path.write_text(const_text, encoding="utf-8", newline="\n")

    # Read every file back through the same validation used by `check`.
    if current_version(root) != new_version:
        raise VersionError("Version update did not produce the expected result.")
    return old_version


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--root",
        type=Path,
        default=REPO_ROOT,
        help="Repository root (defaults to the directory containing this script).",
    )
    subparsers = parser.add_subparsers(dest="command", required=True)

    check = subparsers.add_parser(
        "check", help="Validate that all version copies agree."
    )
    check.add_argument(
        "--tag",
        help="Also require this exact release tag (for example v0.2.0).",
    )

    set_command = subparsers.add_parser(
        "set", help="Update every version copy in place."
    )
    set_command.add_argument("version", help="New stable version, for example 0.2.0")

    return parser


def main(argv: list[str] | None = None) -> int:
    """Run the versioning CLI."""
    args = _build_parser().parse_args(argv)

    try:
        if args.command == "check":
            version = current_version(args.root)
            if args.tag is not None and args.tag != f"v{version}":
                raise VersionError(
                    f"Release tag {args.tag!r} does not match manifest version {version!r} "
                    f"(expected 'v{version}')."
                )
            print(f"Version {version} is consistent across all version sources.")
            return 0

        old_version = set_version(args.version, args.root)
        print(
            f"Updated version {old_version} -> {args.version} across all version sources."
        )
        return 0
    except (OSError, ValueError, KeyError, json.JSONDecodeError) as err:
        print(f"Error: {err}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
