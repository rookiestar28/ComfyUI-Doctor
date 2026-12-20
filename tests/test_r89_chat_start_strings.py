"""R89 chat empty-state sentences (plan R89 test T8).

`click_to_start_debugging` (the start state) and `chat_cleared` (the cleared state) tell the user to click the Analyze
button. At the base both were the English sentence in de, es, fr, it and ko. Each language now has its own sentence, and
every sentence quotes that language's own Analyze button label (`analyze_with_ai`), as the English source does.

* the ten strings (two keys, five files) are not the English text;
* all nine languages quote their own `analyze_with_ai` value in both sentences (ja, zh_CN, zh_TW and en already did);
* no emoji or arrow glyph; the two keys exist in every language file.
"""
import json
import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
I18N_DIR = ROOT / "i18n_data"
LANGUAGES = ("en", "zh_TW", "zh_CN", "ja", "de", "fr", "it", "es", "ko")
UNTRANSLATED_AT_BASE = ("de", "es", "fr", "it", "ko")
KEYS = ("click_to_start_debugging", "chat_cleared")
# Emoji, pictographs and the arrow or check glyphs the interface strings must not carry (same idea as the F22 and F23 contracts).
GLYPH = re.compile("[\U0001F300-\U0001FAFF\u2600-\u27BF\u2B50\u2190-\u21FF\u25B6\u25BA\u25B8\uFE0F]")


def ui_text(lang):
    return json.loads((I18N_DIR / f"{lang}.json").read_text(encoding="utf-8"))["ui_text"]


@pytest.mark.parametrize("key", KEYS)
@pytest.mark.parametrize("lang", LANGUAGES)
def test_the_two_sentences_exist_in_every_language(lang, key):
    value = ui_text(lang).get(key)
    assert isinstance(value, str) and value.strip(), f"{lang}.{key} is missing or empty"


@pytest.mark.parametrize("key", KEYS)
@pytest.mark.parametrize("lang", UNTRANSLATED_AT_BASE)
def test_the_five_languages_no_longer_carry_the_english_sentence(lang, key):
    assert ui_text(lang)[key] != ui_text("en")[key], f"{lang}.{key} is still the English sentence"


@pytest.mark.parametrize("key", KEYS)
@pytest.mark.parametrize("lang", LANGUAGES)
def test_every_sentence_quotes_the_languages_own_analyze_label(lang, key):
    text = ui_text(lang)
    label = text["analyze_with_ai"]
    assert label in text[key], f"{lang}.{key} must quote {label!r}: {text[key]!r}"


@pytest.mark.parametrize("key", KEYS)
@pytest.mark.parametrize("lang", LANGUAGES)
def test_the_sentences_carry_no_emoji_or_arrow_glyph(lang, key):
    assert not GLYPH.search(ui_text(lang)[key]), f"{lang}.{key} carries a glyph: {ui_text(lang)[key]!r}"


def test_the_english_sources_are_the_ones_the_plan_names():
    """Guard against the control moving: the English sentences are the reference the translations are measured against."""
    en = ui_text("en")
    assert en["click_to_start_debugging"] == 'Click "Analyze with AI" to start debugging'
    assert en["chat_cleared"] == 'Chat cleared. Click "Analyze with AI" to start again'
