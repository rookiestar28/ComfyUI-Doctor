"""Chat tab contract (F22): interface strings, where the surface class goes, and the assertions the restyle must not touch.

* New chat strings exist as plain text in every language (not copies of English).
* Strings used only by the chat (or whose other reader is cleaned on purpose, see the disclosure keys) carry no emoji or
  arrow glyph; `suggestion_label` is still read by the floating panel, so the chat uses its own key.
* Only `tabs/chat_tab.js` adds the surface class, to the chat pane; the stylesheet hides `[hidden]` primitives.
* The chat markup sources carry no inline style (state is a class or an attribute); the island and the vanilla card
  share one suggestion helper.
* The assertion lines that pin the chat contract (Stop absent or hidden while idle, no "Thinking..." text left, the
  error card DOM order, the fix button text and class) are unchanged: the restyle must satisfy them, not edit them.
"""
import json
import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
I18N_DIR = ROOT / "i18n_data"
LANGUAGES = ("en", "zh_TW", "zh_CN", "ja", "de", "fr", "it", "es", "ko")
NEW_KEYS = ("chat_workflow_hint", "chat_builtin_suggestion", "fix_box_title", "chat_privacy_chip")
CLEANED_IN_PLACE = (
    "analyze_with_ai", "fix_apply_button", "fix_applied", "ai_analysis_header",
    "show_full_error", "show_error_details",
)
GLYPH = re.compile("[\U0001F300-\U0001FAFF\u2600-\u27BF\u25B6\u25BA\u25B8\u2B50\u2705\u274C\u26A1\u2713\u2714]")


def ui_text(lang):
    return json.loads((I18N_DIR / f"{lang}.json").read_text(encoding="utf-8"))["ui_text"]


def read(*parts):
    return (ROOT.joinpath(*parts)).read_text(encoding="utf-8")


@pytest.mark.parametrize("lang", LANGUAGES)
@pytest.mark.parametrize("key", NEW_KEYS)
def test_every_new_chat_string_exists_as_plain_text_in_every_language(lang, key):
    value = ui_text(lang).get(key)
    assert isinstance(value, str) and value.strip(), (lang, key)
    assert "<" not in value and ">" not in value, (lang, key)
    assert not GLYPH.search(value), (lang, key)


# Italian keeps the word "Privacy" (the existing `sanitization_label` of that language is "Privacy"), so the chip
# format "Privacy: {0}" is the same text as the English one on purpose.
SAME_AS_ENGLISH_ON_PURPOSE = {("it", "chat_privacy_chip"): "Privacy: {0}"}


@pytest.mark.parametrize("lang", [lang for lang in LANGUAGES if lang != "en"])
@pytest.mark.parametrize("key", NEW_KEYS)
def test_no_new_chat_string_is_an_untranslated_copy_of_the_english_one(lang, key):
    if (lang, key) in SAME_AS_ENGLISH_ON_PURPOSE:
        # Exactly this value: a changed or broken Italian string still fails, and no other key or locale is exempt.
        assert ui_text(lang)[key] == SAME_AS_ENGLISH_ON_PURPOSE[(lang, key)], (lang, key)
        return
    assert ui_text(lang)[key] != ui_text("en")[key], (lang, key)


@pytest.mark.parametrize("lang", LANGUAGES)
def test_the_privacy_chip_string_keeps_its_placeholder(lang):
    assert "{0}" in ui_text(lang)["chat_privacy_chip"], lang


@pytest.mark.parametrize("lang", LANGUAGES)
@pytest.mark.parametrize("key", CLEANED_IN_PLACE)
def test_strings_used_only_by_the_chat_carry_no_emoji_or_arrow_glyph(lang, key):
    value = ui_text(lang).get(key)
    assert isinstance(value, str) and value.strip(), (lang, key)
    assert not GLYPH.search(value), (lang, key, value)


def test_the_english_fallbacks_in_the_ui_class_carry_no_glyph_for_the_cleaned_keys():
    """doctor_ui.js keeps a built-in English table; it must not bring a glyph back for a cleaned key."""
    text = read("web", "doctor_ui.js")
    for key in CLEANED_IN_PLACE:
        for value in re.findall(rf'"{key}":\s*"([^"]*)"', text):
            assert not GLYPH.search(value), (key, value)


def test_the_inline_english_fallbacks_equal_the_cleaned_english_strings():
    """A missing key must show the same glyph-free text as en.json, or the icon next to it would double a glyph."""
    ui = read("web", "doctor_ui.js")
    for key in CLEANED_IN_PLACE:
        for value in re.findall(rf'"{key}":\s*"([^"]*)"', ui):
            assert value == ui_text("en")[key], (key, value)
    handler = read("web", "doctor_fix_handler.js")
    assert "|| 'Applied'" in handler and "'\u2713 Applied'" not in handler and "\u2713 Applied" not in handler
    assert "\u26a1 Apply" not in handler and "\u26a1" not in handler
    assert f"|| '{ui_text('en')['fix_apply_button']}'" in handler


def test_a_string_still_shared_with_the_floating_panel_keeps_its_own_key():
    """`suggestion_label` is read by the floating panel (restyled in a later slice); the chat uses its own key."""
    panel = read("web", "doctor_right_panel.js")
    assert "suggestion_label" in panel
    for path in (("web", "chat-island.js"), ("web", "tabs", "chat_tab.js")):
        assert "suggestion_label" not in read(*path), path
    # The vanilla card is built in doctor_ui.js, which also holds the panel helper; its card code must not read it.
    ui = read("web", "doctor_ui.js")
    card = ui[ui.index("    updateSidebarTab(data) {"):ui.index("    async startAIChat(")]
    assert "suggestion_label" not in card


def test_only_the_chat_tab_adds_the_surface_class_and_only_to_the_chat_pane():
    chat_tab = read("web", "tabs", "chat_tab.js")
    assert re.search(r"container\.classList\.add\(\s*['\"]doctor-surface['\"]\s*\)", chat_tab)
    assert "doctor-surface" not in read("web", "doctor_tabs.js")
    assert "doctor-surface" not in read("web", "chat-island.js")
    # F25 applies the class once, to the floating panel root inside `createSidebar()` of doctor_ui.js (pinned by
    # test_f21_shell_contract.py). Nothing else in that file may name it, so no pane is restyled from there.
    ui = read("web", "doctor_ui.js")
    assert "doctor-surface" not in ui.replace(function_body(ui, "    createSidebar() {"), "")


def test_the_stylesheet_hides_hidden_primitives_with_a_guard_comment():
    css = read("web", "doctor_theme.css")
    match = re.search(r"((?:/\*(?:(?!\*/).)*\*/\s*)?)\.doctor-surface \[hidden\]\s*\{([^{}]*)\}", css, re.S)
    assert match, "missing `.doctor-surface [hidden]` rule"
    assert re.search(r"display:\s*none\s*!important", match.group(2))
    assert "hidden" in match.group(1).lower() and "display" in match.group(1).lower(), "guard comment missing"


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


INLINE_STYLE = re.compile(r"style\s*=|\.style\b|cssText|setAttribute\(\s*['\"]style")


@pytest.mark.parametrize("relative", [("web", "chat-island.js"), ("web", "tabs", "chat_tab.js")])
def test_the_chat_markup_files_carry_no_inline_style(relative):
    """State is a class or an attribute (`hidden`, `aria-disabled`, `disabled`, `aria-busy`), never an inline style."""
    assert INLINE_STYLE.findall(read(*relative)) == [], relative


@pytest.mark.parametrize("signature", [
    "    updateSidebarTab(data) {", "    addChatMessage(role, content) {", "    syncVanillaChatControls() {",
    "    handleClearChat() {",
])
def test_the_vanilla_chat_methods_of_doctor_ui_carry_no_inline_style(signature):
    assert INLINE_STYLE.findall(function_body(read("web", "doctor_ui.js"), signature)) == [], signature


def test_the_fix_buttons_carry_no_inline_opacity_but_keep_the_aria_mark():
    body = function_body(read("web", "doctor_fix_handler.js"), "    renderFixButtons(messageDiv, fixData, i18n, fixContext = null) {")
    assert INLINE_STYLE.findall(body) == []
    assert "aria-disabled" in body and "pointerenter" in body and "focus" in body


def test_the_island_and_the_vanilla_card_share_the_whole_suggestion_helper():
    helper = ROOT / "web" / "utils" / "doctor_suggestion.js"
    assert helper.exists()
    assert "export function suggestionText" in helper.read_text(encoding="utf-8")
    # Both renderers draw the card from one shared builder, and that builder is what calls the helper, so the two
    # cannot disagree about the suggestion text.
    builder = read("web", "utils", "doctor_chat_markup.js")
    assert "doctor_suggestion.js" in builder and "suggestionText(" in builder
    assert "doctor_chat_markup.js" in read("web", "chat-island.js")
    assert "doctor_chat_markup.js" in read("web", "doctor_ui.js")
    ui = read("web", "doctor_ui.js")
    card = ui[ui.index("    updateSidebarTab(data) {"):ui.index("    async startAIChat(")]
    assert "sentences[sentences.length - 1]" not in card, "the last-fragment extraction is replaced by the helper"


def test_the_pinned_assertion_lines_of_the_existing_chat_specs_are_unchanged():
    fixture = json.loads((ROOT / "tests" / "fixtures" / "f22_pinned_assertion_lines.json").read_text(encoding="utf-8"))
    assert len(fixture["lines"]) >= 14
    for row in fixture["lines"]:
        lines = (ROOT / row["file"]).read_text(encoding="utf-8").split("\n")
        assert lines[row["line"] - 1].strip() == row["text"], (row["file"], row["line"])
