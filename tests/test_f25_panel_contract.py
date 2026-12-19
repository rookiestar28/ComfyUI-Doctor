"""Floating error-report panel contract (F25): source guards for the restyle.

The panel (`#doctor-sidebar`) is the last Doctor surface with hard-coded colours, inline styles and glyph literals. These
guards pin what its restyle must remove and keep, from the source:

* the panel shows the whole suggestion through the shared helper (the sentence split and the appended stop are gone);
* the panel renderer and the panel markup carry no inline style and no emoji or arrow glyph literal;
* the legacy block that `doctor_ui.js` injects loses its colour and geometry declarations and every legacy selector except the two
  root rules, which stay there because the F20 contract admits only descendant rules in the theme (so a closed panel also stays
  off-screen if the theme sheet fails to load), and no JS file still uses a removed class name;
* the chat's reset of the legacy card rule stays, and the theme comments that describe the legacy panel sheet as present are rewritten.

* the panel's interface strings exist as plain text in all nine languages, carry no emoji or arrow glyph, are not untranslated copies of the
  English text (two documented exemptions), match the board copy where the board gives one, and equal the built-in English fallbacks.
"""
import json
import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
GLYPH_LITERALS = ("\U0001F50D", "\U0001F4A1", "\U0001F3E5", "\u00d7", "\u25B6")  # 🔍 💡 🏥 × ▶
INLINE_STYLE = re.compile(r"style\s*=|\.style\b|cssText|setAttribute\(\s*['\"]style")
COLOUR_LITERAL = re.compile(r"#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(")


def read(*parts):
    return ROOT.joinpath(*parts).read_text(encoding="utf-8")


def strip_js_comments(text):
    """Block comments and line comments (a `//` at the start of a line or after whitespace). Guard comments may name the things
    they forbid; only code is scanned. A string holding ` // ` loses the rest of its line, which can only hide a match."""
    text = re.sub(r"/\*.*?\*/", "", text, flags=re.S)
    return re.sub(r"(^|\s)//[^\n]*", r"\1", text)


def decode_unicode_escapes(text):
    """Source escapes (`\\uD83D\\uDD0D`, `\\u{1F50D}`) as the characters they write, so a glyph cannot hide behind an escape."""
    text = re.sub(r"\\u\{([0-9a-fA-F]+)\}", lambda m: chr(int(m.group(1), 16)), text)
    text = re.sub(r"\\u([dD][89abAB][0-9a-fA-F]{2})\\u([dD][c-fC-F][0-9a-fA-F]{2})",
                  lambda m: chr(0x10000 + ((int(m.group(1), 16) - 0xD800) << 10) + (int(m.group(2), 16) - 0xDC00)), text)
    return re.sub(r"\\u([0-9a-fA-F]{4})", lambda m: chr(int(m.group(1), 16)), text)


# The renderer strips the backend's own prefix from the suggestion text it receives; that call names the prefix and is not markup.
SERVER_PREFIX_STRIP = re.compile(r"\.replace\(\s*\"\\uD83D\\uDCA1 SUGGESTION: \"\s*,\s*\"\"\s*\)")


def markup_source(text):
    """Code only (no comments), with the server-prefix strip removed and escapes decoded."""
    return decode_unicode_escapes(SERVER_PREFIX_STRIP.sub("", strip_js_comments(text)))


def method_body(text, signature):
    """The text of a class method from its signature to the matching closing brace."""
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


def style_block():
    """The template literal that `createStyles()` of `doctor_ui.js` injects, and the method text around it (for its comments)."""
    method = method_body(read("web", "doctor_ui.js"), "    createStyles() {")
    literal = re.search(r"style\.textContent\s*=\s*`(.*?)`;", method, re.S)
    assert literal, "the injected style block was not found in createStyles()"
    return method, literal.group(1)


# Self-check of the finders: they must see a glyph behind an escape and must not count comments or the server-prefix strip.

def test_the_source_finders_see_escaped_glyphs_and_skip_comments_and_the_prefix_strip():
    assert decode_unicode_escapes("a \\uD83D\\uDD0D b \\u00d7 c \\u{1F4A1}") == "a \U0001F50D b \u00d7 c \U0001F4A1"
    assert markup_source('x = s.replace("\\uD83D\\uDCA1 SUGGESTION: ", "").trim();') == 'x = s.trim();'
    assert markup_source("/* \U0001F50D */ // \u00d7\nok") .strip() == "ok"
    assert markup_source("`\\uD83D\\uDD0D ${label}`") == "`\U0001F50D ${label}`"
    assert INLINE_STYLE.findall(strip_js_comments("// style=\"x\"\n<b style=\"y\">")) == ['style=']
    assert COLOUR_LITERAL.findall("color: #fff; background: rgba(0,0,0,.5); x: var(--a)") == ["#fff", "rgba("]


# K1 ─ the whole suggestion ──────────────────────────────────────────────────────────────────────────────────────────

def test_the_panel_shows_the_whole_suggestion_through_the_shared_helper():
    source = strip_js_comments(read("web", "doctor_right_panel.js"))
    assert not re.search(r"split\(\s*['\"]\.\s['\"]\s*\)", source), "the panel must not keep the last sentence only"
    assert re.search(r"import\s*\{[^}]*\bsuggestionText\b[^}]*\}\s*from\s*['\"]\./utils/doctor_suggestion\.js['\"]", source)
    assert "suggestionText(" in source


# K2 ─ no inline style ───────────────────────────────────────────────────────────────────────────────────────────────

def test_the_panel_renderer_carries_no_inline_style():
    """State is a class or an attribute (`hidden`, `aria-expanded`, `data-state`), never an inline style."""
    assert INLINE_STYLE.findall(strip_js_comments(read("web", "doctor_right_panel.js"))) == []


@pytest.mark.parametrize("signature", ["    createSidebar() {", "    updateInfoCard() {"])
def test_the_panel_markup_methods_of_doctor_ui_carry_no_inline_style(signature):
    body = strip_js_comments(method_body(read("web", "doctor_ui.js"), signature))
    assert INLINE_STYLE.findall(body) == [], signature


# K3 ─ no glyph literal ──────────────────────────────────────────────────────────────────────────────────────────────

def test_the_panel_renderer_has_no_emoji_or_arrow_literal():
    """Literals and `\\u` escapes alike; the one escape that names the server's own suggestion prefix is the exception."""
    source = markup_source(read("web", "doctor_right_panel.js"))
    assert [glyph for glyph in GLYPH_LITERALS if glyph in source] == []


@pytest.mark.parametrize("signature", ["    createSidebar() {", "    updateInfoCard() {"])
def test_the_panel_markup_methods_of_doctor_ui_have_no_emoji_or_arrow_literal(signature):
    """`createMenuButton` (the host menu entry) is not part of the panel and keeps its own label."""
    body = markup_source(method_body(read("web", "doctor_ui.js"), signature))
    assert [glyph for glyph in GLYPH_LITERALS if glyph in body] == [], signature


# K4 ─ the legacy block ──────────────────────────────────────────────────────────────────────────────────────────────

LEGACY_DECLARATIONS = (
    r"right:\s*-320px", r"width:\s*320px", r"height:\s*100vh", r"transition:\s*right\b",
    r"background:\s*#222\b", r"border-left:\s*1px solid #444", r"box-shadow:\s*-4px 0 15px",
)
REMOVED_SELECTORS = (
    ".doctor-header", ".doctor-title", ".doctor-close", ".doctor-content", ".doctor-card", ".doctor-card-title",
    ".doctor-card-body", ".doctor-action-btn", ".doctor-status-dot",
)


def test_the_legacy_declarations_of_the_panel_root_are_gone():
    _method, block = style_block()
    assert [pattern for pattern in LEGACY_DECLARATIONS if re.search(pattern, block)] == []


def test_the_root_rules_that_remain_carry_tokens_only():
    """The aside's own box rules stay in this block (the F20 contract admits only descendant theme rules), without colour literals."""
    _method, block = style_block()
    rules = re.findall(r"(#doctor-sidebar(?:\.visible)?)\s*\{([^}]*)\}", block)
    assert {selector for selector, _body in rules} == {"#doctor-sidebar", "#doctor-sidebar.visible"}, rules
    for selector, body in rules:
        assert COLOUR_LITERAL.findall(body) == [], (selector, body)


@pytest.mark.parametrize("selector", REMOVED_SELECTORS)
def test_the_other_legacy_selectors_are_absent_from_the_injected_block(selector):
    _method, block = style_block()
    # `.doctor-card` must not match `.doctor-card-title`: the name ends at a character that cannot continue it.
    assert not re.search(re.escape(selector) + r"(?![\w-])", block), selector


def test_the_style_block_keeps_a_guard_comment_for_the_root_rules():
    method, _block = style_block()
    comments = " ".join(re.findall(r"/\*.*?\*/|//[^\n]*", method, flags=re.S))
    assert "GUARD" in comments
    assert re.search(r"descendant", comments) and re.search(r"off-screen", comments), \
        "the guard must name both reasons: the contract admits descendant theme rules only, and a closed panel stays off-screen without the sheet"


@pytest.mark.parametrize("name", [selector.lstrip(".") for selector in REMOVED_SELECTORS if selector != ".doctor-card"])
def test_no_web_script_uses_a_removed_legacy_class_name(name):
    """A removed rule must not leave an element behind that still depends on it. `.doctor-card` is the shared name: it is guarded
    separately in the theme (the primitive resets it) and is not part of this scan."""
    offenders = []
    for path in sorted((ROOT / "web").rglob("*.js")):
        source = strip_js_comments(path.read_text(encoding="utf-8", errors="ignore"))
        for match in re.finditer(r"class(?:Name|List\.[a-z]+)?\s*[=(]\s*[^;\n]*", source):
            if re.search(r"(?<![\w-])" + re.escape(name) + r"(?![\w-])", match.group(0)):
                offenders.append(path.relative_to(ROOT).as_posix())
        for match in re.finditer(r"class\s*=\s*[\"'][^\"']*[\"']", source):
            if re.search(r"(?<![\w-])" + re.escape(name) + r"(?![\w-])", match.group(0)):
                offenders.append(path.relative_to(ROOT).as_posix())
    assert sorted(set(offenders)) == [], name


# K5 ─ what stays ────────────────────────────────────────────────────────────────────────────────────────────────────

def test_the_chat_keeps_its_reset_of_the_card_margin_and_border():
    css = read("web", "doctor_theme.css")
    assert re.search(r"\.doctor-surface \.doctor-chat \.doctor-card\s*\{\s*margin:\s*0;\s*border:\s*0;\s*\}", css)


# K6 ─ comments that describe the legacy panel sheet as present ───────────────────────────────────────────────────────

STALE_THEME_PHRASES = (
    "the legacy sidebar already uses names such as `.doctor-card`",
    "The legacy sidebar stylesheet that doctor_ui.js injects without any scope",
    "(the legacy rules still serve panels that are not restyled)",
    "the floating panel injects an UNSCOPED `.doctor-card",
    "The legacy `.doctor-card` margin and border are already reset by the primitive's own guard",
)


@pytest.mark.parametrize("phrase", STALE_THEME_PHRASES)
def test_the_theme_comments_no_longer_describe_the_legacy_panel_sheet_as_present(phrase):
    flattened = re.sub(r"\s+", " ", read("web", "doctor_theme.css").replace("\n *", " "))
    assert re.sub(r"\s+", " ", phrase) not in flattened, phrase


# I18N ─ the panel's interface strings ───────────────────────────────────────────────────────────────────────────────

LANGUAGES = ("en", "zh_TW", "zh_CN", "ja", "de", "fr", "it", "es", "ko")
NEW_PANEL_KEYS = ("panel_meta", "panel_close_label", "panel_aria_label")
# Keys the floating panel reads. `error_label` is also the chip text of the chat error card (the chat chip improves with it).
PANEL_KEYS = NEW_PANEL_KEYS + ("info_message", "suggestion_label", "latest_diagnosis_title", "error_label")
GLYPH = re.compile("[\U0001F300-\U0001FAFF\u2190-\u21FF\u2600-\u27BF\u25B6\u25BA\u25B8\u2B50\u2705\u274C\u26A1\u2713\u2714\u00D7]")

# The two values that are the same word as the English one in that language, kept on purpose. The exemption is the exact value: a changed
# or broken value still fails, and no other key or language is exempt.
SAME_AS_ENGLISH_ON_PURPOSE = {
    ("fr", "suggestion_label"): "Suggestion",  # French uses the same word
    ("es", "error_label"): "Error",  # Spanish uses the same word
}


def ui_text(lang):
    return json.loads((ROOT / "i18n_data" / f"{lang}.json").read_text(encoding="utf-8"))["ui_text"]


@pytest.mark.parametrize("lang", LANGUAGES)
@pytest.mark.parametrize("key", PANEL_KEYS)
def test_every_panel_string_exists_as_plain_text_without_a_glyph_in_every_language(lang, key):
    value = ui_text(lang).get(key)
    assert isinstance(value, str) and value.strip(), (lang, key)
    assert "<" not in value and ">" not in value, (lang, key)
    assert not GLYPH.search(value), (lang, key, value)


@pytest.mark.parametrize("lang", [lang for lang in LANGUAGES if lang != "en"])
@pytest.mark.parametrize("key", PANEL_KEYS)
def test_no_panel_string_is_an_untranslated_copy_of_the_english_one(lang, key):
    if (lang, key) in SAME_AS_ENGLISH_ON_PURPOSE:
        assert ui_text(lang)[key] == SAME_AS_ENGLISH_ON_PURPOSE[(lang, key)], (lang, key)
        return
    assert ui_text(lang)[key] != ui_text("en")[key], (lang, key)


def test_the_traditional_chinese_hint_is_the_board_copy():
    assert ui_text("zh_TW")["info_message"] == "\u8981\u7528 AI \u5206\u6790\uff0c\u8acb\u958b\u555f\u5de6\u5074\u7684 Doctor \u5074\u6b04\u3002"


def test_the_inline_english_fallbacks_of_the_panel_strings_equal_the_english_file():
    """A missing key must show the same glyph-free text as en.json; the table holds the hint and the three new keys."""
    ui = read("web", "doctor_ui.js")
    english = ui_text("en")
    for key in ("info_message",) + NEW_PANEL_KEYS:
        values = re.findall(rf'"{key}":\s*"([^"]*)"', ui)
        assert values, f"{key} is missing from the built-in English table"
        for value in values:
            assert value == english[key], (key, value)
