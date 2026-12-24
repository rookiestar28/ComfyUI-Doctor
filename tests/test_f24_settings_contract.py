"""Settings tab contract (F24): interface strings, where the surface class goes, and what the sources must no longer carry.

* The new strings exist as plain text in every language, are not untranslated copies of the English ones (a few words are
  legitimately the same in some languages), and carry the wording the design board and the plan fix.
* The strings read only by the settings tab carry no emoji or arrow glyph in any language (cleaned in place, after a search
  for every reader), and the tab source brings no removed glyph back.
* Only `tabs/settings_tab.js` adds the surface class, to the settings pane.
* The legacy settings rules are gone from the stylesheet injected by `doctor_ui.js`, the tab no longer injects its own
  tip stylesheet, and the tab source carries no inline style: the key store status takes a tone, never a colour.
* The assertions of the specs that existed before the restyle are unchanged (the lines the plan quotes).
"""
import json
import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
I18N_DIR = ROOT / "i18n_data"
LANGUAGES = ("en", "zh_TW", "zh_CN", "ja", "de", "fr", "it", "es", "ko")
SETTINGS_TAB = ("web", "tabs", "settings_tab.js")

NEW_KEYS = (
    "settings_group_general", "settings_group_ai", "settings_group_privacy", "api_key_tip_label",
    "keystore_state_title_locked", "keystore_state_title_corrupt",
    "keystore_source_env", "keystore_source_server", "keystore_source_none",
    "settings_models_need_base_url", "settings_saved_applying", "settings_save_error",
)
# Words that are the same in some languages (a server is a server in German and Italian); the English fallback is pinned.
SAME_AS_ENGLISH_ALLOWED = {("keystore_source_server", "de"), ("keystore_source_server", "it")}
# Read only by the settings tab (checked by a search below), so they are cleaned in place.
CLEANED_IN_PLACE = (
    "api_key_session_only_hint", "keystore_title", "keystore_warning", "keystore_save_btn", "keystore_delete_btn",
    "keystore_saving_btn", "keystore_deleting_btn", "keystore_save_success", "keystore_delete_success",
    "keystore_save_failed", "keystore_delete_failed", "api_key_migrated_title",
)
REMOVED_GLYPHS = [
    0x1F3AF, 0x1F4A1, 0x1F4BE, 0x1F4C1, 0x1F4CA, 0x1F4CD, 0x1F4E8, 0x1F504, 0x1F510, 0x1F512, 0x1F525, 0x1F534, 0x1F535,
    0x1F5D1, 0x1F6E1, 0x1F7E1, 0x1FA7A, 0x2139, 0x21BA, 0x23F1, 0x23F3, 0x25B2, 0x25B6, 0x25BC, 0x26A0, 0x26AA, 0x26A1,
    0x2705, 0x2713, 0x2714, 0x274C, 0xFE0F,
]
GLYPH = re.compile("[" + "".join(chr(code) for code in REMOVED_GLYPHS) + "]")
INLINE_STYLE = re.compile(r"style\s*=|\.style\b|cssText|setAttribute\(\s*['\"]style")
# The legacy settings rules in the injected stylesheet (about lines 2326-2345 of doctor_ui.js before the restyle). Both
# selectors are global there, and `.doctor-select` is the name of a primitive.
LEGACY_RULES = (".doctor-settings-row", ".doctor-select")


def ui_text(lang):
    return json.loads((I18N_DIR / f"{lang}.json").read_text(encoding="utf-8"))["ui_text"]


def read(*parts):
    return ROOT.joinpath(*parts).read_text(encoding="utf-8")


def function_body(text, signature):
    """The text of a class method from its signature to the matching closing brace (raises when the signature is missing)."""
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
    """Source lines that are not comment-only lines (a comment may name a removed glyph or selector)."""
    return [line for line in text.splitlines() if not line.lstrip().startswith(("//", "*", "/*"))]


@pytest.mark.parametrize("lang", LANGUAGES)
@pytest.mark.parametrize("key", NEW_KEYS)
def test_every_new_settings_string_exists_as_plain_text_in_every_language(lang, key):
    value = ui_text(lang).get(key)
    assert isinstance(value, str) and value.strip(), (lang, key)
    assert not GLYPH.search(value), (lang, key, value)


@pytest.mark.parametrize("lang", [lang for lang in LANGUAGES if lang != "en"])
@pytest.mark.parametrize("key", NEW_KEYS)
def test_no_new_settings_string_is_an_untranslated_copy_of_the_english_one(lang, key):
    if (key, lang) in SAME_AS_ENGLISH_ALLOWED:
        return
    assert ui_text(lang)[key] != ui_text("en")[key], (lang, key)


@pytest.mark.parametrize("lang", LANGUAGES)
@pytest.mark.parametrize("key", CLEANED_IN_PLACE)
def test_strings_read_only_by_the_settings_tab_carry_no_emoji_or_arrow_glyph(lang, key):
    value = ui_text(lang).get(key)
    assert isinstance(value, str) and value.strip(), (lang, key)
    assert not GLYPH.search(value), (lang, key, value)


@pytest.mark.parametrize("key", CLEANED_IN_PLACE + ("enable_doctor_label",))
def test_a_string_cleaned_in_place_is_read_by_no_other_source(key):
    """The condition for cleaning a key in place instead of adding a new one (the F23 `stats_reset_btn` lesson)."""
    sources = [*(ROOT / "web").rglob("*.js"), *ROOT.glob("*.py"), *(ROOT / "services").rglob("*.py")]
    readers = sorted(path.relative_to(ROOT).as_posix() for path in sources if key in path.read_text(encoding="utf-8"))
    assert readers in ([], ["web/tabs/settings_tab.js"]), (key, readers)


def test_the_tab_source_carries_no_removed_glyph_in_code():
    hits = [line.strip() for line in code_lines(read(*SETTINGS_TAB)) if GLYPH.search(line)]
    assert hits == []


def test_only_the_settings_tab_adds_the_surface_class_and_only_to_the_settings_pane():
    settings_tab = read(*SETTINGS_TAB)
    assert re.search(r"classList\.add\(\s*['\"]doctor-surface['\"]\s*\)", settings_tab)
    # The chat tab (F22) and the statistics tab (F23) add it to their own panes; the pane factory never does.
    assert "doctor-surface" not in read("web", "doctor_tabs.js")
    # F25 applies the class once, to the floating panel root inside `createSidebar()` of doctor_ui.js (pinned by
    # test_f21_shell_contract.py). Nothing else in that file may name it, so no pane is restyled from there.
    ui = read("web", "doctor_ui.js")
    assert "doctor-surface" not in ui.replace(function_body(ui, "    createSidebar() {"), "")


def test_the_legacy_settings_rules_are_gone_from_the_injected_stylesheet():
    css = read("web", "doctor_ui.js")
    for selector in LEGACY_RULES:
        assert not re.search(rf"^\s*{re.escape(selector)}\b[^{{;]*{{", css, re.M), selector


def test_the_tab_no_longer_injects_its_own_tip_stylesheet():
    text = "\n".join(code_lines(read(*SETTINGS_TAB)))
    assert "doctor-settings-tip-styles" not in text
    assert not re.search(r"createElement\(\s*['\"]style['\"]\s*\)", text)


def test_the_tab_source_carries_no_inline_style_and_no_colour_literal():
    """State is a class or an attribute; the status helper takes a tone. No hex colour may be left in the tab code."""
    text = read(*SETTINGS_TAB)
    assert INLINE_STYLE.findall(text) == []
    assert not re.search(r"#[0-9a-fA-F]{3,8}\b", "\n".join(code_lines(text)))
    assert "rgba(" not in text


def test_the_key_store_status_helper_takes_a_tone_not_a_colour():
    text = read(*SETTINGS_TAB)
    assert re.search(r"renderKeystoreStatus\s*=\s*\(\s*text\s*,\s*tone\s*\)", text)
    assert "doctor-settings-status--" in text


# ---------------------------------------------------------------------------------------------------------------------
# The specs that existed before the restyle keep their assertions (F24-A2): the lines the plan quotes, by content.
# ---------------------------------------------------------------------------------------------------------------------
QUOTED = {
    "settings.spec.js": (
        "await expect(saveBtn).toContainText('Saved');",
        "await expect(page.locator('#doctor-keystore-state-notice')).toHaveText('LOCALIZED-CORRUPT-NOTICE-TEXT');",
        "await expect(page.locator('#doctor-keystore-providers-grid')).toContainText('openai');",
        "await expect(grid).toContainText('ENV');",
        "await expect(autoOpenToggle).toHaveAttribute('type', 'checkbox');",
        "const labelText = page.locator('label:has(#doctor-auto-open-toggle)');",
    ),
}


@pytest.mark.parametrize("name", sorted(QUOTED))
def test_the_quoted_assertions_of_the_earlier_specs_are_still_there(name):
    text = read("tests", "e2e", "specs", name)
    for line in QUOTED[name]:
        assert line in text, (name, line)
    # 'Saved' is asserted in at least the four places the plan names (310, 389, 407, 477).
    if name == "settings.spec.js":
        assert text.count("toContainText('Saved')") >= 4


# ---------------------------------------------------------------------------------------------------------------------
# The board copy (zh_TW is the board's language; the English meaning is the same; the other languages are pinned for
# presence only).
# ---------------------------------------------------------------------------------------------------------------------
BOARD_COPY = {
    "zh_TW": {
        "settings_group_general": "一般",
        "settings_group_ai": "AI 連線",
        "settings_group_privacy": "隱私與行為",
        "enable_doctor_label": "啟用 Doctor（需要重啟）",
        "keystore_admin_token_label": "管理員憑證（所有受保護的操作共用）",
        "keystore_source_env": "環境變數",
        "keystore_source_server": "伺服器",
        "keystore_source_none": "未設定",
        "keystore_state_title_locked": "金鑰儲存已鎖定",
    },
    "en": {
        "settings_group_general": "General",
        "settings_group_ai": "AI connection",
        "settings_group_privacy": "Privacy and behavior",
        "enable_doctor_label": "Enable Doctor (requires restart)",
        "keystore_admin_token_label": "Admin Token (used for all protected actions)",
        "keystore_source_env": "ENV",
        "keystore_source_server": "Server",
        "keystore_source_none": "None",
        "keystore_state_title_locked": "Key store locked",
        "keystore_state_title_corrupt": "Key store was reset",
        "api_key_tip_label": "API key tip",
        "settings_models_need_base_url": "Please set Base URL first",
    },
}


@pytest.mark.parametrize("lang", sorted(BOARD_COPY))
def test_the_board_wording_is_used_exactly(lang):
    text = ui_text(lang)
    for key, expected in BOARD_COPY[lang].items():
        assert text[key] == expected, (lang, key)


@pytest.mark.parametrize("lang", LANGUAGES)
def test_the_save_confirmation_keeps_the_word_saved_in_english_and_has_no_glyph(lang):
    """D-10: the confirmation stays on the Save button label; four earlier assertions read 'Saved' in English."""
    value = ui_text(lang)["settings_saved_applying"]
    assert not GLYPH.search(value), (lang, value)
    if lang == "en":
        assert "Saved" in value


def test_the_four_toggles_are_native_checkboxes_with_the_switch_role_in_label_rows():
    """Plan section 38 (Q-F24-10): the unchanged settings.spec.js needs `type=checkbox` and a label ancestor."""
    text = read(*SETTINGS_TAB)
    assert len(re.findall(r"type=\"checkbox\"", text)) == 4
    assert text.count('role="switch"') == 4
    assert "doctor-switch__knob" not in text
    assert text.count("doctor-settings-row") >= 4
