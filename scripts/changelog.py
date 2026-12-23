#!/usr/bin/env python3
"""Read and validate version sections in the repository's CHANGELOG.md.

Usage:
    python scripts/changelog.py check 0.4.0
    python scripts/changelog.py section 0.3.0
    python scripts/changelog.py newest          # nothing while it is unreleased
"""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
CHANGELOG = Path("CHANGELOG.md")
HEADING_RE = re.compile(r"^##\s+(.+?)\s*$")
VERSION_RE = re.compile(r"^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$")


class ChangelogError(ValueError):
    """The changelog is missing a requested version section."""


def _validate_version(version: str) -> None:
    if VERSION_RE.fullmatch(version) is None:
        raise ChangelogError(
            f"Invalid version {version!r}; use X.Y.Z without a leading v."
        )


def read_changelog(root: Path = REPO_ROOT) -> str:
    """Return the changelog text."""
    path = root / CHANGELOG
    try:
        return path.read_text(encoding="utf-8")
    except OSError as err:
        raise ChangelogError(f"Could not read {path}: {err}") from err


def section_for_version(root: Path, version: str) -> str | None:
    """Return the text from a version heading to the next version heading.

    Only an exact heading such as ``## 0.4.0`` counts. The Unreleased heading
    or an older/newer version can therefore never satisfy the release check.
    """
    _validate_version(version)
    text = read_changelog(root)
    lines = text.splitlines(keepends=True)
    start: int | None = None
    for index, line in enumerate(lines):
        heading = HEADING_RE.fullmatch(line.rstrip("\r\n"))
        if start is None:
            if heading is not None and heading.group(1) == version:
                start = index
            continue
        if heading is not None:
            return "".join(lines[start:index]).rstrip() + "\n"
    if start is not None:
        return "".join(lines[start:]).rstrip() + "\n"
    return None


def has_version(root: Path, version: str) -> bool:
    """Return whether the changelog has a section for version."""
    return section_for_version(root, version) is not None


def newest_version(root: Path = REPO_ROOT) -> str | None:
    """Return the version on top of the changelog, or None if it is unreleased.

    ``## Unreleased`` and ``## 0.6.0 (unreleased)`` wait. Any other heading that
    is not an exact version is an error, so a typing mistake is noticed.
    """
    for line in read_changelog(root).splitlines():
        heading = HEADING_RE.fullmatch(line)
        if heading is None:
            continue
        title = heading.group(1)
        if VERSION_RE.fullmatch(title):
            return title
        waiting = title.lower().removesuffix(" (unreleased)")
        if waiting == "unreleased" or (
            waiting != title.lower() and VERSION_RE.fullmatch(waiting)
        ):
            return None
        raise ChangelogError(
            f"The first heading of CHANGELOG.md must be '## X.Y.Z' or "
            f"'## X.Y.Z (unreleased)', not '## {title}'."
        )
    raise ChangelogError("CHANGELOG.md has no version heading.")


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--root",
        type=Path,
        default=REPO_ROOT,
        help="Repository root (defaults to the directory containing this script).",
    )
    subparsers = parser.add_subparsers(dest="command", required=True)

    for name in ("check", "section"):
        command = subparsers.add_parser(name)
        command.add_argument(
            "version", help="Stable version to look for, for example 0.4.0"
        )
    subparsers.add_parser("newest")
    return parser


def main(argv: list[str] | None = None) -> int:
    """Run the changelog CLI."""
    args = _build_parser().parse_args(argv)
    try:
        if args.command == "newest":
            print(newest_version(args.root) or "")
            return 0
        section = section_for_version(args.root, args.version)
        if section is None:
            raise ChangelogError(
                f"CHANGELOG.md has no '## {args.version}' section. "
                "Add the release notes first."
            )
        if args.command == "check":
            print(f"CHANGELOG.md has an entry for {args.version}.")
        else:
            sys.stdout.write(section)
        return 0
    except (ChangelogError, OSError) as err:
        print(f"Error: {err}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
