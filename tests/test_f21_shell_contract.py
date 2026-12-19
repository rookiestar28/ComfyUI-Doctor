"""Sidebar shell contract: status-dot tokens, shell strings and the places the surface class may appear.

The shell (title bar, page switch, status dot, GitHub link) is the first restyled part of the sidebar. The
stylesheet is a global file, so three things are pinned here instead of being left to review:

* the two status-dot colours are design tokens with fixed values per theme, and the stylesheet equals the
  fixture for them (the full equality check lives in test_f20_design_token_contract.py);
* the three new accessible-name strings exist in every language, as plain text;
* the surface class is added only by the shell construction in web/doctor.js, never by a tab or by the
  floating panel, and the layout rules that keep the sidebar at its minimum width stay as they are.
"""
import json
import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
CSS_PATH = ROOT / "web" / "doctor_theme.css"
FIXTURE_PATH = ROOT / "tests" / "fixtures" / "doctor_design_tokens.json"
I18N_DIR = ROOT / "i18n_data"
LANGUAGES = ("en", "zh_TW", "zh_CN", "ja", "de", "fr", "it", "es", "ko")
SHELL_KEYS = ("sidebar_nav_label", "sidebar_status_ok", "sidebar_status_error")
DOT_TOKENS = {
    ("--doctor-dot-error", "dark"): "#ff8585",
    ("--doctor-dot-error", "light"): "#c62828",
    ("--doctor-dot-ok", "dark"): "#64d39a",
    ("--doctor-dot-ok", "light"): "#177a4e",
}


def fixture_rows():
    data = json.loads(FIXTURE_PATH.read_text(encoding="utf-8"))
    return {(row["token"], row["theme"]): row["value"] for row in data["tokens"]}


def theme_block(theme):
    """Declarations text of the dark (`.doctor-ui`) or the light token block of the stylesheet."""
    text = re.sub(r"/\*.*?\*/", "", CSS_PATH.read_text(encoding="utf-8"), flags=re.S)
    light_start = text.index('.doctor-ui[data-doctor-theme="light"]')
    dark_start = text.index(".doctor-ui {")
    if theme == "light":
        return text[light_start:text.index("}", light_start)]
    return text[dark_start:text.index("}", dark_start)]


@pytest.mark.parametrize(("token", "theme"), list(DOT_TOKENS))
def test_the_status_dot_tokens_have_their_board_values_in_the_fixture(token, theme):
    assert fixture_rows().get((token, theme)) == DOT_TOKENS[(token, theme)]


@pytest.mark.parametrize(("token", "theme"), list(DOT_TOKENS))
def test_the_stylesheet_declares_the_status_dot_tokens(token, theme):
    block = theme_block(theme)
    assert re.search(rf"{re.escape(token)}:\s*{re.escape(DOT_TOKENS[(token, theme)])};", block), (token, theme)


def ui_text(lang):
    return json.loads((I18N_DIR / f"{lang}.json").read_text(encoding="utf-8"))["ui_text"]


@pytest.mark.parametrize("lang", LANGUAGES)
@pytest.mark.parametrize("key", SHELL_KEYS)
def test_every_shell_string_exists_as_plain_text_in_every_language(lang, key):
    value = ui_text(lang).get(key)
    assert isinstance(value, str) and value.strip(), (lang, key)
    assert "<" not in value and ">" not in value and "{" not in value, (lang, key)


@pytest.mark.parametrize("lang", LANGUAGES)
def test_the_two_status_names_differ_in_every_language(lang):
    assert ui_text(lang)["sidebar_status_ok"] != ui_text(lang)["sidebar_status_error"]


@pytest.mark.parametrize("lang", [lang for lang in LANGUAGES if lang != "en"])
def test_no_shell_string_is_an_untranslated_copy_of_the_english_one(lang):
    for key in SHELL_KEYS:
        assert ui_text(lang)[key] != ui_text("en")[key], (lang, key)


def js_files():
    return sorted((ROOT / "web").rglob("*.js"))


def test_only_the_shell_construction_adds_the_surface_class():
    """No tab, island, helper or the floating panel adds `.doctor-surface` before its own slice restyles it.

    A root that carries the class makes its whole subtree take the base font and colour and the reduced-motion
    rule of the primitives, so adding it to a root whose children are still styled by legacy rules would
    restyle them half way. Each later slice adds the class to the root it restyles, in the same change.
    F22 is the first such slice: `tabs/chat_tab.js` adds it to the chat pane (`#doctor-tab-chat`) only; the file that
    creates every pane (`doctor_tabs.js`) never does, see the next test and `test_f22_chat_contract.py`.
    F23 is the second: `tabs/stats_tab.js` adds it to the statistics pane (`#doctor-tab-stats`) only, see
    `test_f23_stats_contract.py`.
    F24 is the third: `tabs/settings_tab.js` adds it to the settings pane (`#doctor-tab-settings`) only, see
    `test_f24_settings_contract.py`.
    """
    allowed = {"doctor_theme.js", "doctor.js", "chat_tab.js", "stats_tab.js", "settings_tab.js"}
    offenders = [
        path.relative_to(ROOT).as_posix()
        for path in js_files()
        if "doctor-surface" in path.read_text(encoding="utf-8", errors="ignore") and path.name not in allowed
    ]
    assert offenders == []


def test_the_shell_construction_adds_the_surface_class():
    assert "doctor-surface" in (ROOT / "web" / "doctor.js").read_text(encoding="utf-8")


def test_the_root_and_the_tab_panes_do_not_get_the_surface_class_from_the_shell_code():
    """The class goes on the new shell wrapper only: not on the root and not on a tab pane (F22 to F24)."""
    doctor_js = (ROOT / "web" / "doctor.js").read_text(encoding="utf-8")
    tabs_js = (ROOT / "web" / "doctor_tabs.js").read_text(encoding="utf-8")
    assert not re.search(r"doctorRoot\.className[^;\n]*doctor-surface", doctor_js)
    assert not re.search(r"doctorRoot\.classList\.add\([^)]*doctor-surface", doctor_js)
    assert "doctor-surface" not in tabs_js


def test_the_minimum_width_layout_rules_are_unchanged():
    """Keep these rules and the 560px value as they are: the host splitter and the content wrapper must share
    the minimum, and an inner-only rule overflows into a narrower, clipped panel (see doctor_sidebar_layout.js)."""
    text = (ROOT / "web" / "doctor.js").read_text(encoding="utf-8")
    assert text.count("min-width: 560px") == 2
    assert text.count(".sidebar-content-container :has(> .doctor-sidebar-content) {") == 1
    assert text.count("min-width: 560px !important;") == 1
    assert ".side-bar-panel:has(.doctor-sidebar-content)," in text


def test_the_english_fallbacks_in_the_shell_code_equal_the_english_strings():
    """The shell reads the UI text table directly and falls back to English when a key is missing (the loader's
    own `[Missing: key]` marker is truthy, so it cannot be used for a fallback). The fallback must be the
    shipped English string, so a missing translation never shows different wording."""
    english = ui_text("en")
    doctor_js = (ROOT / "web" / "doctor.js").read_text(encoding="utf-8")
    doctor_ui_js = (ROOT / "web" / "doctor_ui.js").read_text(encoding="utf-8")
    assert f"getShellText('sidebar_nav_label', '{english['sidebar_nav_label']}')" in doctor_js
    assert f"getShellText('sidebar_status_ok', '{english['sidebar_status_ok']}')" in doctor_js
    assert f"getShellText('sidebar_doctor_title', '{english['sidebar_doctor_title']}')" in doctor_js
    assert f"'{english['sidebar_status_error']}'" in doctor_ui_js
    assert f"'{english['sidebar_status_ok']}'" in doctor_ui_js


def test_the_version_label_is_bare_and_hidden_when_unknown():
    """The boards draw the bare version. There is no placeholder text: an unknown version hides the element."""
    doctor_js = (ROOT / "web" / "doctor.js").read_text(encoding="utf-8")
    assert "'v?'" not in doctor_js
    assert "`v${version}`" not in doctor_js
    assert re.search(r"versionEl\.hidden\s*=", doctor_js)


def test_no_display_rule_overrides_the_hidden_attribute_of_the_version_label():
    """`hidden` works through the user-agent `display: none`; a `display` declaration on the label would defeat it
    (the first such rule must come with a `.doctor-surface [hidden]` rule, see the F21 record)."""
    css = (ROOT / "web" / "doctor_theme.css").read_text(encoding="utf-8")
    for selector, body in re.findall(r"([^{}]+)\{([^{}]*)\}", css):
        if "doctor-shell__version" in selector:
            assert "display" not in body, selector.strip()

