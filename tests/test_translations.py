"""The integration's own texts in every language."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.helpers.translation import async_get_translations

from custom_components.tilemark.const import DOMAIN

COMPONENT = Path("custom_components/tilemark")
LANGUAGES = ("ar", "de", "es", "fr", "nl")


def _texts(node: Any, path: str = "") -> dict[str, str]:
    """Flatten a translation file to {path: text}."""
    if isinstance(node, str):
        return {path: node}
    return {
        key: text
        for name, child in node.items()
        for key, text in _texts(child, f"{path}.{name}").items()
    }


def _load(path: Path) -> dict[str, str]:
    return _texts(json.loads(path.read_text(encoding="utf-8")))


def test_languages_match_those_of_the_page() -> None:
    pages, cards = (
        {path.stem for path in (COMPONENT / "frontend" / name).glob("*.json")}
        for name in ("lang", "card-lang")
    )
    files = {path.stem for path in (COMPONENT / "translations").glob("*.json")}
    assert pages == cards == set(LANGUAGES)
    assert files == {"en", *LANGUAGES}
    assert _load(COMPONENT / "strings.json") == _load(
        COMPONENT / "translations" / "en.json"
    )


@pytest.mark.parametrize("language", LANGUAGES)
def test_every_text_is_translated_with_its_placeholders(language: str) -> None:
    english = _load(COMPONENT / "strings.json")
    translated = _load(COMPONENT / "translations" / f"{language}.json")
    assert translated.keys() == english.keys()
    for key, text in translated.items():
        assert text.strip(), key
        assert sorted(re.findall(r"{\w+}", text)) == sorted(
            re.findall(r"{\w+}", english[key])
        ), key


@pytest.mark.parametrize(
    ("language", "name"), [("nl", "Kapotte links"), ("ar", "روابط معطّلة")]
)
async def test_home_assistant_loads_the_translations(
    hass: HomeAssistant, language: str, name: str
) -> None:
    texts = await async_get_translations(hass, language, "entity", {DOMAIN})
    assert texts["component.tilemark.entity.sensor.broken_links.name"] == name
