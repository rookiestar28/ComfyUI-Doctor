"""Statistics tab contract (F23): interface strings, where the surface class goes, and what the sources must no longer carry.

* The new strings (last updated, latest error, reset note) exist as plain text in every language, are not untranslated
  copies of the English ones, and keep their `{0}` placeholder.
* The strings used only by the statistics tab (the three mark-as buttons and the four feedback progress and title keys)
  carry no emoji or arrow glyph in any language, and no source of the tab brings a removed glyph back.
* Only `tabs/stats_tab.js` adds the surface class, to the statistics pane.
* The legacy statistics rules are gone from the stylesheet injected by `doctor.js`, no legacy class name is used by the
  tab sources, and the tab sources carry no inline style (bar geometry is one CSSOM custom property).
* The builder module is pure: it imports no host module and writes nothing to the DOM.
"""
import json
import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
I18N_DIR = ROOT / "i18n_data"
LANGUAGES = ("en", "zh_TW", "zh_CN", "ja", "de", "fr", "it", "es", "ko")
NEW_KEYS = ("stats_last_updated", "stats_latest_error", "stats_reset_note")
PLACEHOLDER_KEYS = ("stats_last_updated", "stats_latest_error")
CLEANED_IN_PLACE = (
    "mark_resolved_btn", "mark_unresolved_btn", "mark_ignored_btn",
    "feedback_quick_title", "feedback_autofill_btn", "feedback_previewing_btn", "feedback_submitting_btn",
)
# The code points found by the static scan of the tab (plan section 33.4) plus the variation selector. U+2192 (the fix
# arrow), U+2026, U+00B7 and U+00D7 are legitimate and are not in the set.
REMOVED_GLYPHS = [
    0x1F3AF, 0x1F4A1, 0x1F4C1, 0x1F4CA, 0x1F4CD, 0x1F4E8, 0x1F504, 0x1F525, 0x1F534, 0x1F535, 0x1F5D1, 0x1F6E1, 0x1F7E1, 0x1FA7A,
    0x21BA, 0x23F1, 0x23F3, 0x25B2, 0x25B6, 0x25BC, 0x26A0, 0x26AA, 0x2705, 0x2713, 0x2714, 0x274C, 0xFE0F,
]
GLYPH = re.compile("[" + "".join(chr(code) for code in REMOVED_GLYPHS) + "]")
LEGACY_CLASSES = ("stat-card", "stats-grid", "stats-panel", "stats-empty", "stat-value", "stat-label", "top-patterns")
LEGACY_RULE_CLASSES = LEGACY_CLASSES + ("pattern-item", "pattern-name", "pattern-count", "category-bar", "bar-label", "bar-track", "bar-fill")
TAB_SOURCES = (("web", "statistics-island.js"), ("web", "tabs", "stats_tab.js"), ("web", "utils", "doctor_stats_markup.js"))
VANILLA_METHODS = ("    updateStatisticsPanel() {", "    async renderStatistics() {")
INLINE_STYLE = re.compile(r"style\s*=|\.style\b|cssText|setAttribute\(\s*['\"]style")
# The one allowed use of the CSSOM: a bar or segment gets its geometry from a single custom property.
ALLOWED_CSSOM = re.compile(r"\.style\.setProperty\(\s*['\"]--doctor-value['\"]")


def ui_text(lang):
    return json.loads((I18N_DIR / f"{lang}.json").read_text(encoding="utf-8"))["ui_text"]


def read(*parts):
    return ROOT.joinpath(*parts).read_text(encoding="utf-8")


def function_body(text, signature):
    start = text.index(signature)
    depth = 0
    for index in range(text.index("{", start), len(text)):
        if text[index] == "{":
            depth += 1
        elif text[index] == "}":
            depth -= 1
            if depth == 0:
                return text[start:index + 1]
    raise AssertionError(signature)


def code_lines(text):
    """Source lines that are not comment-only lines (a comment may name a removed glyph or class)."""
    return [line for line in text.splitlines() if not line.lstrip().startswith(("//", "*", "/*"))]


@pytest.mark.parametrize("lang", LANGUAGES)
@pytest.mark.parametrize("key", NEW_KEYS)
def test_every_new_statistics_string_exists_as_plain_text_in_every_language(lang, key):
    value = ui_text(lang).get(key)
    assert isinstance(value, str) and value.strip(), (lang, key)
    assert not GLYPH.search(value), (lang, key, value)


@pytest.mark.parametrize("lang", [lang for lang in LANGUAGES if lang != "en"])
@pytest.mark.parametrize("key", NEW_KEYS)
def test_no_new_statistics_string_is_an_untranslated_copy_of_the_english_one(lang, key):
    assert ui_text(lang)[key] != ui_text("en")[key], (lang, key)


@pytest.mark.parametrize("lang", LANGUAGES)
@pytest.mark.parametrize("key", PLACEHOLDER_KEYS)
def test_the_strings_with_a_value_keep_their_placeholder(lang, key):
    assert "{0}" in ui_text(lang)[key], (lang, key)


@pytest.mark.parametrize("lang", LANGUAGES)
@pytest.mark.parametrize("key", CLEANED_IN_PLACE)
def test_strings_used_only_by_the_statistics_tab_carry_no_emoji_or_arrow_glyph(lang, key):
    value = ui_text(lang).get(key)
    assert isinstance(value, str) and value.strip(), (lang, key)
    assert not GLYPH.search(value), (lang, key, value)


@pytest.mark.parametrize("relative", TAB_SOURCES)
def test_the_tab_sources_carry_no_removed_glyph_in_code(relative):
    hits = [line.strip() for line in code_lines(read(*relative)) if GLYPH.search(line)]
    assert hits == [], relative


@pytest.mark.parametrize("signature", VANILLA_METHODS)
def test_the_vanilla_statistics_methods_of_doctor_ui_carry_no_removed_glyph(signature):
    hits = [line.strip() for line in code_lines(function_body(read("web", "doctor_ui.js"), signature)) if GLYPH.search(line)]
    assert hits == [], signature


def test_only_the_statistics_tab_adds_the_surface_class_and_only_to_the_statistics_pane():
    stats_tab = read("web", "tabs", "stats_tab.js")
    assert re.search(r"classList\.add\(\s*['\"]doctor-surface['\"]\s*\)", stats_tab)
    assert "doctor-surface" not in read("web", "doctor_tabs.js")
    assert "doctor-surface" not in read("web", "statistics-island.js")
    # F25 applies the class once, to the floating panel root inside `createSidebar()` of doctor_ui.js (pinned by
    # test_f21_shell_contract.py). Nothing else in that file may name it, so no pane is restyled from there.
    ui = read("web", "doctor_ui.js")
    assert "doctor-surface" not in ui.replace(function_body(ui, "    createSidebar() {"), "")


def test_the_legacy_statistics_rules_are_gone_from_the_injected_stylesheet():
    """Their selectors, not their line numbers: the whole `.doctor-sidebar-content` statistics block is removed."""
    css = read("web", "doctor.js")
    for name in LEGACY_RULE_CLASSES:
        assert not re.search(rf"\.doctor-sidebar-content\s+\.{name}\b", css), name
        assert not re.search(rf"^\s*\.{name}\b[^{{;]*{{", css, re.M), name


@pytest.mark.parametrize("relative", TAB_SOURCES)
def test_the_tab_sources_use_no_legacy_class_name(relative):
    text = "\n".join(code_lines(read(*relative)))
    for name in LEGACY_CLASSES:
        assert not re.search(rf"[\"'\s.`]{name}\b", text), (relative, name)


@pytest.mark.parametrize("signature", VANILLA_METHODS)
def test_the_vanilla_statistics_methods_use_no_legacy_class_name(signature):
    text = "\n".join(code_lines(function_body(read("web", "doctor_ui.js"), signature)))
    for name in LEGACY_CLASSES:
        assert not re.search(rf"[\"'\s.`]{name}\b", text), (signature, name)


@pytest.mark.parametrize("relative", TAB_SOURCES)
def test_the_tab_sources_carry_no_inline_style(relative):
    """State is a class or an attribute; the one allowed CSSOM use is the --doctor-value custom property of a bar."""
    text = ALLOWED_CSSOM.sub("", read(*relative))
    assert INLINE_STYLE.findall(text) == [], relative


@pytest.mark.parametrize("signature", VANILLA_METHODS)
def test_the_vanilla_statistics_methods_carry_no_inline_style(signature):
    text = ALLOWED_CSSOM.sub("", function_body(read("web", "doctor_ui.js"), signature))
    assert INLINE_STYLE.findall(text) == [], signature


def test_the_builder_module_is_pure_and_imports_no_host_module():
    source = read("web", "utils", "doctor_stats_markup.js")
    imports = re.findall(r"^import\s+.*?from\s+['\"]([^'\"]+)['\"]", source, re.M)
    assert imports, "the builder reuses escapeHtml and the icon table"
    for target in imports:
        assert target.startswith("./"), target  # a sibling utility, never the host application or a vendor module
    assert not re.search(r"\.innerHTML\s*=|insertAdjacentHTML|document\.write|outerHTML\s*=", source)
    assert not re.search(r"\b(document|window|localStorage|fetch)\b", "\n".join(code_lines(source)))


# ---------------------------------------------------------------------------------------------------------------------
# Round 1 of the acceptance review (V1-V4): the board copy of ST-01, ST-04, ST-07, ST-08 and ST-11, and the new row strings.
# ---------------------------------------------------------------------------------------------------------------------
BOARD_COPY_KEYS = (
    "stats_last_updated", "stats_latest_error", "stats_node_ref", "stats_reset_note", "stats_reset_btn",
    "diagnostics_score_line", "trust_row_health", "trust_row_plugins", "trust_status_ok", "trust_status_error",
)
BOARD_COPY_PLACEHOLDER_KEYS = ("stats_last_updated", "stats_latest_error", "stats_node_ref", "diagnostics_score_line")
# The board's wording (zh_TW is the board's language) and the English meaning of it. The other seven languages carry the same
# meaning; they are pinned only for presence, plain text, placeholders and not being an untranslated copy.
BOARD_COPY = {
    "zh_TW": {
        "stats_last_updated": "上次更新 {0}",
        "stats_latest_error": "最近的錯誤：{0}",
        "stats_node_ref": "節點 #{0}",
        "stats_reset_note": "重置會清除所有錯誤歷史記錄，無法復原。",
        "stats_reset_btn": "重置統計",
        "diagnostics_score_line": "健康度 {0} / 100",
        "trust_row_health": "健康檢查",
        "trust_row_plugins": "插件信任報告",
        "trust_status_ok": "正常",
    },
    "en": {
        "stats_last_updated": "Last updated {0}",
        "stats_latest_error": "Latest error: {0}",
        "stats_node_ref": "Node #{0}",
        "stats_reset_note": "Resetting clears all error history and cannot be undone.",
        "stats_reset_btn": "Reset statistics",
        "diagnostics_score_line": "Health {0} / 100",
        "trust_row_health": "Health check",
        "trust_row_plugins": "Plugin trust report",
        "trust_status_ok": "OK",
    },
}


@pytest.mark.parametrize("lang", LANGUAGES)
@pytest.mark.parametrize("key", BOARD_COPY_KEYS)
def test_v1_v4_every_board_copy_string_exists_as_plain_text_in_every_language(lang, key):
    value = ui_text(lang).get(key)
    assert isinstance(value, str) and value.strip(), (lang, key)
    assert not GLYPH.search(value), (lang, key, value)


@pytest.mark.parametrize("lang", [lang for lang in LANGUAGES if lang != "en"])
@pytest.mark.parametrize("key", BOARD_COPY_KEYS)
def test_v1_v4_no_board_copy_string_is_an_untranslated_copy_of_the_english_one(lang, key):
    assert ui_text(lang)[key] != ui_text("en")[key], (lang, key)


@pytest.mark.parametrize("lang", LANGUAGES)
@pytest.mark.parametrize("key", BOARD_COPY_PLACEHOLDER_KEYS)
def test_v1_v4_the_board_copy_strings_with_a_value_keep_their_placeholder(lang, key):
    assert "{0}" in ui_text(lang)[key], (lang, key)


@pytest.mark.parametrize("lang", sorted(BOARD_COPY))
def test_v1_v4_the_board_wording_is_used_exactly(lang):
    text = ui_text(lang)
    for key, expected in BOARD_COPY[lang].items():
        assert text[key] == expected, (lang, key)


def test_v1_the_reset_button_text_is_only_read_by_the_statistics_tab():
    """The planner's condition for changing `stats_reset_btn` in place: no other source reads it."""
    readers = [path for path in (ROOT / "web").rglob("*.js") if "stats_reset_btn" in path.read_text(encoding="utf-8")]
    assert sorted(path.relative_to(ROOT).as_posix() for path in readers) == ["web/utils/doctor_stats_blocks.js"]
