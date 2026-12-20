"""R90 interface strings that were still English (plan R90 tests T1 and T2).

T1 pins six keys that had the English value in de, es, fr, it and ko (the tooltip: de, es, fr, it), 29 strings in all:
`show_full_error`, `show_error_details`, `ai_analysis_header`, `unknown_error`, `lines_omitted` and
`sidebar_doctor_tooltip`.

T2 is the class guard. GUARD (read before changing the allowlist): every `ui_text` key that `web/` source references is
translated in each of the eight non-English files, or its (language, key) pair is in `ALLOWED_IDENTICAL` with a reason.
It prevents this failure: a key added with only the en, ja and zh values ships its English text to five languages. That
happened twice (the chat start sentences of R89, then these six keys), because the tests before this one pinned named
keys only. An allowlist entry that is no longer identical to English, or no longer referenced, fails the guard, so the
list cannot rot; do not fix a failing pair by adding it to the list unless the identical text is correct in that language.

Known blind spot: keys are found as quoted literals and as the dynamic prefixes written as a template literal that ends
in `${`. A key built in any other way (string concatenation with a variable, a lookup table of key names in another
file type) is not seen. Strings written directly in source (not `ui_text` keys) are not seen either.
"""
import json
import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
I18N_DIR = ROOT / "i18n_data"
WEB_DIR = ROOT / "web"
LANGUAGES = ("en", "zh_TW", "zh_CN", "ja", "de", "fr", "it", "es", "ko")
OTHERS = tuple(lang for lang in LANGUAGES if lang != "en")
FIVE = ("de", "es", "fr", "it", "ko")

# The six keys and the languages where they were English at the base commit (29 pairs).
UNTRANSLATED_AT_BASE = {
    "show_full_error": FIVE,
    "show_error_details": FIVE,
    "ai_analysis_header": FIVE,
    "unknown_error": FIVE,
    "lines_omitted": FIVE,
    "sidebar_doctor_tooltip": ("de", "es", "fr", "it"),
}
PAIRS = [(lang, key) for key, langs in UNTRANSLATED_AT_BASE.items() for lang in langs]

# Emoji, pictographs and the arrow or check glyphs the interface strings must not carry (same idea as the F22 and F23 contracts).
GLYPH = re.compile("[\U0001F300-\U0001FAFF\u2600-\u27BF\u2B50\u2190-\u21FF\u25B6\u25BA\u25B8\uFE0F]")
LATIN_WORD = re.compile("[A-Za-z]{2}")

_CACHE = {}


def ui_text(lang):
    if lang not in _CACHE:
        _CACHE[lang] = json.loads((I18N_DIR / f"{lang}.json").read_bytes().decode("utf-8"))["ui_text"]
    return _CACHE[lang]


# ==== T1: the six keys ========================================================================================================


@pytest.mark.parametrize("key", sorted(UNTRANSLATED_AT_BASE))
@pytest.mark.parametrize("lang", LANGUAGES)
def test_t1_the_six_keys_exist_in_every_language(lang, key):
    value = ui_text(lang).get(key)
    assert isinstance(value, str) and value.strip(), f"{lang}.{key} is missing or empty"


@pytest.mark.parametrize("lang,key", PAIRS)
def test_t1_the_29_strings_are_not_the_english_text(lang, key):
    assert ui_text(lang)[key] != ui_text("en")[key], f"{lang}.{key} is still English: {ui_text(lang)[key]!r}"


@pytest.mark.parametrize("lang", LANGUAGES)
def test_t1_lines_omitted_keeps_one_placeholder_and_no_other(lang):
    value = ui_text(lang)["lines_omitted"]
    assert re.findall(r"\{[^{}]*\}", value) == ["{0}"], f"{lang}.lines_omitted must hold {{0}} exactly once and no other placeholder: {value!r}"
    assert value.count("{") == 1 and value.count("}") == 1, f"{lang}.lines_omitted has a stray brace: {value!r}"


def _without_colon(value):
    return re.sub(r"[\s\u00a0]*[:\uff1a]\s*$", "", value)


@pytest.mark.parametrize("lang", ("en",) + FIVE)
def test_t1_ai_analysis_header_is_the_title_without_its_colon(lang):
    text = ui_text(lang)
    assert text["ai_analysis_header"] == _without_colon(text["ai_analysis_title"]), (
        f"{lang}.ai_analysis_header {text['ai_analysis_header']!r} must equal ai_analysis_title {text['ai_analysis_title']!r} without the colon")


@pytest.mark.parametrize("lang", LANGUAGES)
def test_t1_the_tooltip_keeps_the_product_prefix(lang):
    assert ui_text(lang)["sidebar_doctor_tooltip"].startswith("ComfyUI Doctor - "), f"{lang}: {ui_text(lang)['sidebar_doctor_tooltip']!r}"


@pytest.mark.parametrize("lang,key", PAIRS)
def test_t1_the_29_strings_carry_no_glyph_and_no_markup_character(lang, key):
    value = ui_text(lang)[key]
    assert not GLYPH.search(value), f"{lang}.{key} carries a glyph: {value!r}"
    assert not any(ch in value for ch in "<>&"), f"{lang}.{key} carries a markup character: {value!r}"


def test_t1_the_english_sources_are_the_ones_the_plan_names():
    """Guard against the control moving: the English values are what the translations are measured against."""
    en = ui_text("en")
    assert en["show_full_error"] == "Show full error details"
    assert en["show_error_details"] == "Show error details"
    assert en["ai_analysis_header"] == "AI Analysis"
    assert en["ai_analysis_title"] == "AI Analysis:"
    assert en["unknown_error"] == "Unknown Error"
    assert en["lines_omitted"] == "{0} lines omitted"
    assert en["sidebar_doctor_tooltip"] == "ComfyUI Doctor - Error Diagnostics"


# ==== T2: the class guard =====================================================================================================

_PRODUCT = "a product name, spelled the same in every language"
_LOANWORD = "a ComfyUI or technical term that de, es, fr and it use as is"
_SAME_WORD = "the same word in that language"

ALLOWED_IDENTICAL = {}


def _allow(pairs, reason):
    for pair in pairs:
        assert pair not in ALLOWED_IDENTICAL, pair
        ALLOWED_IDENTICAL[pair] = reason


# Product names, all eight languages (16 pairs).
for _key in ("doctor_ai_title", "sidebar_doctor_title"):
    _allow([(lang, _key) for lang in OTHERS], _PRODUCT)
# Loanwords and technical terms used as is in de, es, fr and it (16 pairs), and one more in it.
for _key in ("category_framework", "category_workflow", "intent_inpainting", "info_title"):
    _allow([(lang, _key) for lang in ("de", "es", "fr", "it")], _LOANWORD + " (info_title is the log-level label INFO)" if _key == "info_title" else _LOANWORD)
_allow([("it", "intent_upscaling")], "Italian uses the English word Upscaling as is")
_allow([(lang, "tab_chat") for lang in ("de", "es", "it")], "Chat is the word in de, es and it")
_allow([("de", "keystore_admin_token_placeholder"), ("de", "keystore_source_server")], _SAME_WORD + " (optional, Server)")
_allow([("es", "error_label"), ("es", "stats_total_errors")], _SAME_WORD + " (Error, Total (30d))")
_allow([("fr", "suggestion_label")], _SAME_WORD + " (Suggestion)")
_allow([("it", "keystore_source_server"), ("it", "keystore_provider_label"), ("it", "chat_privacy_chip")],
       _SAME_WORD + " (Server, Provider; the chip format Privacy: {0} is also pinned by test_f22_chat_contract)")


def referenced_keys():
    """Every en ui_text key that `web/` source (the vendored `web/lib/` excluded) names, as a quoted literal or by a dynamic prefix."""
    files = [p for p in WEB_DIR.rglob("*.js") if p.relative_to(WEB_DIR).parts[0] != "lib"]
    source = "\n".join(p.read_bytes().decode("utf-8", "replace") for p in files)
    prefixes = set(re.findall(r"`([A-Za-z0-9_]+_)\$\{", source))
    found = set()
    for key in ui_text("en"):
        if re.search(r"""(['"`])%s\1""" % re.escape(key), source) or any(key.startswith(prefix) for prefix in prefixes):
            found.add(key)
    return found, prefixes, len(files)


def _identical_pairs(keys):
    en = ui_text("en")
    return {(lang, key) for lang in OTHERS for key in keys
            if LATIN_WORD.search(en[key]) and ui_text(lang).get(key) == en[key]}


def test_t2_the_scan_finds_the_keys_the_interface_uses():
    """Fail loudly if the discovery stops working: an empty scan would let every pair pass."""
    keys, prefixes, files = referenced_keys()
    assert files >= 30, files
    assert {"category_", "intent_", "intent_stage_"} <= prefixes, prefixes
    assert len(keys) >= 150, len(keys)
    for key in ("show_full_error", "ai_analysis_header", "sidebar_doctor_tooltip", "category_framework", "tab_chat"):
        assert key in keys, key


def test_t2_every_shown_key_is_translated_or_allowlisted():
    keys, _, _ = referenced_keys()
    offending = sorted(pair for pair in _identical_pairs(keys) if pair not in ALLOWED_IDENTICAL)
    assert not offending, (
        f"{len(offending)} (language, key) pairs show the English text and are not in ALLOWED_IDENTICAL:\n"
        + "\n".join(f"  {lang}.{key} = {ui_text(lang)[key]!r}" for lang, key in offending))


def test_t2_the_allowlist_has_no_stale_entry():
    keys, _, _ = referenced_keys()
    identical = _identical_pairs(keys)
    stale = sorted(pair for pair in ALLOWED_IDENTICAL if pair not in identical or pair[1] not in keys)
    assert not stale, "ALLOWED_IDENTICAL entries that are no longer identical to English or no longer referenced:\n" + "\n".join(
        f"  {lang}.{key} ({ALLOWED_IDENTICAL[(lang, key)]})" for lang, key in stale)


def test_t2_every_allowlist_entry_names_a_real_key_and_gives_a_reason():
    en = ui_text("en")
    for (lang, key), reason in ALLOWED_IDENTICAL.items():
        assert lang in OTHERS, (lang, key)
        assert key in en, (lang, key)
        assert isinstance(reason, str) and reason.strip(), (lang, key)
