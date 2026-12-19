"""F20 design token contract: web/doctor_theme.css must equal the tracked token fixture exactly.

The fixture (tests/fixtures/doctor_design_tokens.json) holds values only. Where those values come from is
checked by a separate, untracked board check that runs against the approved design files; this test never
reads anything outside the repository, always runs and never skips, so a one-sided edit of the stylesheet
or of the fixture fails here.

Beyond the values, the stylesheet is a global file that no host page asked for, so it is pinned to stay
inside Doctor's own scope: every selector starts with `.doctor-`, custom properties live only in the two
token blocks, no colour literal appears outside them, nothing is fetched from the network, and the
accessibility fallbacks (forced colors, reduced motion, reduced transparency) exist.
"""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CSS_PATH = ROOT / "web" / "doctor_theme.css"
FIXTURE_PATH = ROOT / "tests" / "fixtures" / "doctor_design_tokens.json"

DARK_SELECTOR = ".doctor-ui"
LIGHT_SELECTOR = '.doctor-ui[data-doctor-theme="light"]'
PRIMITIVE_CLASSES = (
    "doctor-btn", "doctor-btn--primary", "doctor-btn--tinted", "doctor-btn--danger", "doctor-btn-row",
    "doctor-btn-row--end", "doctor-tile", "doctor-chip", "doctor-chip--ok", "doctor-chip--info",
    "doctor-chip--warn", "doctor-chip--error", "doctor-chip--neutral", "doctor-seg", "doctor-seg__key",
    "doctor-field", "doctor-select", "doctor-switch", "doctor-card", "doctor-nested", "doctor-row",
    "doctor-disclosure", "doctor-glass", "doctor-scroll",
)
RING_CLASSES = ("doctor-btn", "doctor-tile", "doctor-seg__key", "doctor-field", "doctor-select")


# ── a small CSS reader (comments, strings and parentheses aware) ─────────────────────────────────────────


def strip_comments(text):
    return re.sub(r"/\*.*?\*/", "", text, flags=re.S)


def split_top(text, separator):
    """Split on `separator` outside of parentheses, brackets and quotes."""
    parts, depth, quote, current = [], 0, "", []
    for char in text:
        if quote:
            current.append(char)
            if char == quote:
                quote = ""
            continue
        if char in "\"'":
            quote = char
        elif char in "([":
            depth += 1
        elif char in ")]":
            depth -= 1
        if char == separator and depth == 0:
            parts.append("".join(current))
            current = []
        else:
            current.append(char)
    parts.append("".join(current))
    return parts


def parse_declarations(body):
    declarations = {}
    for chunk in split_top(body, ";"):
        if ":" not in chunk:
            continue
        name, _, value = chunk.partition(":")
        declarations[name.strip().lower()] = value.strip()
    return declarations


def parse_blocks(text):
    """Return a list of {"prelude", "declarations", "children"}; at-rules with rules inside have children."""
    blocks, index, length = [], 0, len(text)
    while index < length:
        open_at = text.find("{", index)
        semi_at = text.find(";", index)
        if open_at == -1:
            break
        if 0 <= semi_at < open_at:  # a statement at-rule such as @import
            blocks.append({"prelude": text[index:semi_at].strip(), "declarations": {}, "children": [], "statement": True})
            index = semi_at + 1
            continue
        depth, cursor = 1, open_at + 1
        while cursor < length and depth:
            if text[cursor] == "{":
                depth += 1
            elif text[cursor] == "}":
                depth -= 1
            cursor += 1
        body = text[open_at + 1:cursor - 1]
        prelude = text[index:open_at].strip()
        if "{" in body:
            blocks.append({"prelude": prelude, "declarations": {}, "children": parse_blocks(body)})
        else:
            blocks.append({"prelude": prelude, "declarations": parse_declarations(body), "children": []})
        index = cursor
    return blocks


def normalize(value):
    value = re.sub(r"\s+", " ", value).strip().lower()
    value = re.sub(r"\s*,\s*", ",", value)
    value = re.sub(r"\(\s+", "(", value)
    value = re.sub(r"\s+\)", ")", value)
    return value


def walk(blocks, media=()):
    """Yield (media_conditions, block) for every style rule, descending into @media, @supports and @layer."""
    for block in blocks:
        prelude = block["prelude"]
        if block.get("statement"):
            yield media, block
        elif prelude.startswith("@media") or prelude.startswith("@supports") or prelude.startswith("@layer"):
            yield from walk(block["children"], media + (normalize(prelude),))
        elif prelude.startswith("@"):
            yield media, block
        else:
            yield media, block


SURFACE = ".doctor-surface"
PANE_SELECTOR = ".doctor-surface.doctor-tab-pane"
# Plan section 39: the clip containers that move their clip edge outward by the page padding. Each declares the cancelling
# pair `margin-inline: calc(var(--doctor-space-4) * -1)` and `padding-inline: var(--doctor-space-4)`, so its content box,
# and every block inside it, keeps the board's 528 px column.
CLIP_MOVERS = {PANE_SELECTOR, ".doctor-surface .doctor-chat", ".doctor-surface .doctor-chat .chat-messages"}
PAGE_PADDING = "var(--doctor-space-4)"
NEGATIVE_PAGE_PADDING = "calc(var(--doctor-space-4) * -1)"


def raw_selectors_of(block):
    return [normalize(part) for part in split_top(block["prelude"], ",") if part.strip()]


def selectors_of(block):
    """The block's selectors with the `.doctor-surface ` scope prefix removed, so older checks match bare class names."""
    return [selector[len(SURFACE) + 1:] if selector.startswith(SURFACE + " ") else selector for selector in raw_selectors_of(block)]


def load_fixture(path=FIXTURE_PATH):
    data = json.loads(path.read_text(encoding="utf-8"))
    by_theme = {"base": {}, "dark": {}, "light": {}}
    for row in data["tokens"]:
        assert row["theme"] in by_theme, row
        assert row["token"] not in by_theme[row["theme"]], f"duplicate token {row['token']} ({row['theme']})"
        by_theme[row["theme"]][row["token"]] = row["value"]
    return by_theme


def custom_properties(declarations):
    return {name: value for name, value in declarations.items() if name.startswith("--")}


def find_token_blocks(blocks):
    dark, light = [], []
    for media, block in walk(blocks):
        if media or block.get("statement"):
            continue
        for selector in selectors_of(block):
            if selector == normalize(DARK_SELECTOR):
                dark.append(block)
            if selector == normalize(LIGHT_SELECTOR):
                light.append(block)
    return dark, light


def surface_problems(css_text):
    """F20 changes nothing visible by construction: the root token blocks hold custom properties only, and every
    other rule applies only below a `.doctor-surface` element, which no existing root carries until a slice adds it."""
    problems = []
    blocks = parse_blocks(strip_comments(css_text))
    token_selectors = {DARK_SELECTOR, LIGHT_SELECTOR}
    surface_block = None
    for _media, block in walk(blocks):
        if block.get("statement") or block["prelude"].startswith("@"):
            continue
        selectors = raw_selectors_of(block)
        if set(selectors) <= token_selectors:
            for name in block["declarations"]:
                if not name.startswith("--doctor-"):
                    problems.append(f"root token block `{block['prelude']}` declares `{name}`, which would restyle every descendant")
            continue
        if selectors == [SURFACE]:
            surface_block = block
            continue
        for selector in selectors:
            # The one compound selector the contract accepts: a tab pane is itself the surface owner, so its own box is
            # styled by a rule on `.doctor-surface.doctor-tab-pane`, alone in its rule and declaring only the pair
            # checked by `pane_clip_problems` (plan section 39).
            if selector == PANE_SELECTOR and selectors == [PANE_SELECTOR]:
                continue
            if not selector.startswith(SURFACE + " "):
                problems.append(f"rule `{selector}` is not below `{SURFACE}`, so it could restyle an element today")
    if surface_block is None:
        problems.append(f"no `{SURFACE}` rule carries the base font and colour")
    else:
        for name in ("font", "color"):
            if name not in surface_block["declarations"]:
                problems.append(f"`{SURFACE}` does not declare `{name}`")
    return problems


def check_css(css_text, fixture):
    """Return the list of contract problems for a stylesheet (empty list: the stylesheet is fine)."""
    problems = []
    blocks = parse_blocks(strip_comments(css_text))
    dark_blocks, light_blocks = find_token_blocks(blocks)
    if len(dark_blocks) != 1:
        problems.append(f"expected exactly one `{DARK_SELECTOR}` token block, found {len(dark_blocks)}")
    if len(light_blocks) != 1:
        problems.append(f"expected exactly one `{LIGHT_SELECTOR}` token block, found {len(light_blocks)}")
    if problems:
        return problems

    def compare(label, actual, expected):
        for name in sorted(set(expected) - set(actual)):
            problems.append(f"{label}: token {name} is missing from the stylesheet")
        for name in sorted(set(actual) - set(expected)):
            problems.append(f"{label}: token {name} is not in the fixture")
        for name in sorted(set(actual) & set(expected)):
            if normalize(actual[name]) != normalize(expected[name]):
                problems.append(f"{label}: {name} is `{actual[name]}`, the fixture says `{expected[name]}`")

    dark_expected = {**fixture["base"], **fixture["dark"]}
    compare("dark", custom_properties(dark_blocks[0]["declarations"]), dark_expected)
    compare("light", custom_properties(light_blocks[0]["declarations"]), fixture["light"])
    problems.extend(surface_problems(css_text))
    # A var() reference without a fallback must resolve in the dark set, which is also the unknown-theme set.
    stripped = strip_comments(css_text)
    for match in re.finditer(r"var\(\s*(--doctor-[a-z0-9-]+)\s*([,)])", stripped):
        name, tail = match.groups()
        if tail == ")" and name not in dark_expected:
            problems.append(f"var({name}) has no fallback and is not defined in the dark set")
    return problems


# ── tests ──────────────────────────────────────────────────────────────────────────────────────────────


def css_text():
    assert CSS_PATH.is_file(), f"{CSS_PATH.name} does not exist"
    return CSS_PATH.read_text(encoding="utf-8")


def test_fixture_is_well_formed():
    fixture = load_fixture()
    names = set(fixture["base"]) | set(fixture["dark"]) | set(fixture["light"])
    assert names and all(name.startswith("--doctor-") for name in names)
    assert not set(fixture["base"]) & set(fixture["dark"]), "a token is theme-independent or dark, not both"
    for theme in fixture.values():
        for name, value in theme.items():
            assert isinstance(value, str) and value.strip(), name


def test_token_blocks_equal_the_fixture_exactly():
    assert check_css(css_text(), load_fixture()) == []


def test_the_contract_check_catches_a_one_sided_edit():
    """The check itself must fail on an edited value, an extra token and a missing token."""
    fixture = load_fixture()
    text = css_text()
    some_name = next(iter(fixture["dark"]))
    edited = text.replace(f"{some_name}:", f"{some_name}: 0 /* edited */;\n  --doctor-spare:", 1)
    assert check_css(edited, fixture) != []
    changed = {**fixture, "dark": {**fixture["dark"], some_name: "#000000"}}
    assert check_css(text, changed) != []
    missing = {**fixture, "dark": {k: v for k, v in fixture["dark"].items() if k != some_name}}
    assert check_css(text, missing) != []


def test_custom_properties_live_only_in_the_two_token_blocks():
    blocks = parse_blocks(strip_comments(css_text()))
    dark_blocks, light_blocks = find_token_blocks(blocks)
    allowed = {id(dark_blocks[0]), id(light_blocks[0])}
    for _media, block in walk(blocks):
        if id(block) in allowed or block.get("statement"):
            continue
        assert not custom_properties(block["declarations"]), f"custom property outside the token blocks in `{block['prelude']}`"


COLOUR_LITERAL = re.compile(r"#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(")


def test_no_colour_literal_outside_the_token_blocks():
    blocks = parse_blocks(strip_comments(css_text()))
    dark_blocks, light_blocks = find_token_blocks(blocks)
    allowed = {id(dark_blocks[0]), id(light_blocks[0])}
    for _media, block in walk(blocks):
        if id(block) in allowed or block.get("statement"):
            continue
        for name, value in block["declarations"].items():
            assert not COLOUR_LITERAL.search(value), f"colour literal in `{block['prelude']}` {name}: {value}"
            if name == "font-size":
                assert "px" not in value, f"px font size in `{block['prelude']}`"


def test_every_selector_is_scoped_to_doctor():
    blocks = parse_blocks(strip_comments(css_text()))
    seen = 0
    for _media, block in walk(blocks):
        prelude = block["prelude"]
        if block.get("statement"):
            raise AssertionError(f"statement at-rule is not allowed: {prelude}")
        if prelude.startswith("@keyframes"):
            assert prelude.split()[1].startswith("doctor-"), prelude
            continue
        assert not prelude.startswith("@font-face") and not prelude.startswith("@import"), prelude
        if prelude.startswith("@"):
            continue
        for selector in raw_selectors_of(block):  # the full selector, prefix included
            seen += 1
            assert re.match(r"^\.doctor-[a-z0-9_-]+", selector), f"selector escapes Doctor's scope: `{selector}`"
            assert not re.search(r"(^|[\s>+~,(])(html|body|:root|\*)($|[\s>+~,.:\[#])", selector.replace(".doctor-surface *", ".doctor-surface")), selector
    assert seen > 20, "stylesheet has too few rules to be the primitive set"


def test_nothing_is_fetched_from_the_network():
    text = strip_comments(css_text())
    assert "@import" not in text and "@font-face" not in text
    assert not re.search(r"url\(\s*['\"]?(?:https?:)?//", text, re.I)
    assert "http://" not in text and "https://" not in text


def test_every_primitive_class_exists():
    text = strip_comments(css_text())
    for name in PRIMITIVE_CLASSES:
        assert re.search(rf"\.{re.escape(name)}(?![\w-])", text), f".{name} is missing"


def test_hover_styles_are_limited_to_hover_capable_pointers():
    for media, block in walk(parse_blocks(strip_comments(css_text()))):
        if block.get("statement") or block["prelude"].startswith("@"):
            continue
        if any(":hover" in selector for selector in selectors_of(block)):
            assert any("hover:hover" in condition.replace(" ", "") for condition in media), f"unguarded hover rule `{block['prelude']}`"


def test_shadow_ring_components_keep_a_transparent_border_for_forced_colors():
    blocks = parse_blocks(strip_comments(css_text()))
    for name in RING_CLASSES:
        found = False
        for media, block in walk(blocks):
            if media or block.get("statement"):
                continue
            if f".{name}" in selectors_of(block):
                border = block["declarations"].get("border", "") + block["declarations"].get("border-color", "")
                found = found or "transparent" in border
        assert found, f".{name} must declare a transparent border under its shadow ring"


def test_scroll_containers_do_not_chain_scrolling_to_the_host():
    for _media, block in walk(parse_blocks(strip_comments(css_text()))):
        if ".doctor-scroll" in selectors_of(block):
            assert block["declarations"].get("overscroll-behavior") == "contain"
            return
    raise AssertionError(".doctor-scroll rule is missing")


def media_rules(condition_fragment):
    rules = []
    for media, block in walk(parse_blocks(strip_comments(css_text()))):
        if any(condition_fragment in condition.replace(" ", "") for condition in media) and not block["prelude"].startswith("@"):
            rules.append(block)
    return rules


def test_reduced_transparency_gives_glass_a_solid_face():
    glass = [b for b in media_rules("prefers-reduced-transparency:reduce") if ".doctor-glass" in selectors_of(b)]
    assert glass, "no reduced-transparency rule for .doctor-glass"
    declarations = glass[0]["declarations"]
    assert normalize(declarations.get("backdrop-filter", "")) == "none"
    assert "var(--doctor-glass-solid)" in normalize(declarations.get("background", ""))


def test_forced_colors_keeps_edges_and_focus_visible():
    rules = media_rules("forced-colors:active")
    assert rules, "no forced-colors rules"
    joined = " ".join(" ".join(r["declarations"].values()) for r in rules).lower()
    assert "buttontext" in joined or "canvastext" in joined or "highlight" in joined


def test_reduced_motion_removes_transitions():
    rules = media_rules("prefers-reduced-motion:reduce")
    assert rules, "no reduced-motion rules"
    assert any(re.sub(r"\s*!important", "", normalize(r["declarations"].get("transition", ""))) == "none" for r in rules)


# The gallery spec has a test-only switch that pretends the stylesheet is missing (the archived RED run). It
# must stay a spec-side switch: shipped code never reads it and no gate script sets it.
BLOCK_CSS_SWITCH = "DOCTOR_GALLERY_BLOCK_CSS"


def _files_mentioning(token, directories, suffixes):
    hits = []
    for directory in directories:
        base = ROOT / directory
        if not base.is_dir():
            continue
        for path in base.rglob("*"):
            if path.is_file() and path.suffix in suffixes and "node_modules" not in path.parts:
                try:
                    if token in path.read_text(encoding="utf-8", errors="ignore"):
                        hits.append(path.relative_to(ROOT).as_posix())
                except OSError:
                    continue
    return hits


def test_gallery_block_switch_is_read_only_by_the_spec():
    # Positive control: the scan does find the switch where it is meant to be read.
    assert _files_mentioning(BLOCK_CSS_SWITCH, ["tests/e2e/specs"], {".js"}) == ["tests/e2e/specs/ui-redesign-primitives.spec.js"]
    assert _files_mentioning(BLOCK_CSS_SWITCH, ["web"], {".js", ".css", ".html", ".mjs"}) == []
    gate_scripts = _files_mentioning(BLOCK_CSS_SWITCH, ["scripts", ".github"], {".ps1", ".sh", ".py", ".mjs", ".js", ".yml", ".yaml", ".cmd", ".bat"})
    assert gate_scripts == [], f"a gate script sets or reads {BLOCK_CSS_SWITCH}: {gate_scripts}"


# ── F20 changes nothing visible by construction (planner finding AF20-1 and the class-name collision) ────


def test_root_token_blocks_declare_only_custom_properties():
    problems = [p for p in surface_problems(css_text()) if p.startswith("root token block")]
    assert problems == []


def test_every_rule_applies_only_below_the_surface_class():
    problems = [p for p in surface_problems(css_text()) if "is not below" in p]
    assert problems == []


def test_the_surface_class_carries_the_base_font_and_colour():
    problems = [p for p in surface_problems(css_text()) if "doctor-surface" in p and "not below" not in p]
    assert problems == []


def test_the_surface_rules_catch_a_leak_and_a_missing_prefix():
    """Mutation control on a scratch copy: a colour on the root block, an unprefixed rule, a dropped surface rule."""
    text = css_text()
    assert surface_problems(text) == []
    leaked = text.replace(".doctor-ui {\n", ".doctor-ui {\n  color: red;\n", 1)
    assert any("declares `color`" in p for p in surface_problems(leaked))
    unprefixed = text.replace(".doctor-surface .doctor-btn {", ".doctor-btn {", 1)
    assert any("not below" in p for p in surface_problems(unprefixed))
    no_surface = text.replace(".doctor-surface {", ".doctor-surfaces {", 1)
    assert surface_problems(no_surface) != []


NEGATIVE_INLINE_MARGIN = re.compile(r"(^|[\s(])-\d|\* ?-1\)")
INLINE_MARGIN_NAMES = ("margin-inline", "margin-inline-start", "margin-inline-end", "margin-left", "margin-right")


def pane_clip_problems(css_text):
    """Section 39: the pane rule declares only the cancelling inline pair; every rule with a negative inline margin is one
    of the three clip movers and carries the same-token `padding-inline` longhand; each of the three exists."""
    problems = []
    seen = set()
    for _media, block in walk(parse_blocks(strip_comments(css_text))):
        if block.get("statement") or block["prelude"].startswith("@"):
            continue
        declarations = {name: normalize(value) for name, value in block["declarations"].items()}
        selectors = raw_selectors_of(block)
        if selectors == [PANE_SELECTOR]:
            seen.add(PANE_SELECTOR)
            if sorted(declarations) != ["margin-inline", "padding-inline"]:
                problems.append(f"`{PANE_SELECTOR}` declares {sorted(declarations)}, expected only margin-inline and padding-inline")
        negative = [name for name in INLINE_MARGIN_NAMES if name in declarations and NEGATIVE_INLINE_MARGIN.search(declarations[name])]
        if not negative:
            continue
        if len(selectors) != 1 or selectors[0] not in CLIP_MOVERS:
            problems.append(f"`{block['prelude']}` declares a negative inline margin but is not one of the clip movers")
            continue
        seen.add(selectors[0])
        if declarations.get("margin-inline") != normalize(NEGATIVE_PAGE_PADDING):
            problems.append(f"`{selectors[0]}` margin-inline is `{declarations.get('margin-inline')}`, expected `{NEGATIVE_PAGE_PADDING}`")
        if declarations.get("padding-inline") != normalize(PAGE_PADDING):
            problems.append(f"`{selectors[0]}` has no cancelling `padding-inline: {PAGE_PADDING}` longhand")
    for selector in sorted(CLIP_MOVERS - seen):
        problems.append(f"clip mover `{selector}` is missing")
    return problems


def test_the_pane_rule_declares_only_the_cancelling_inline_pair():
    assert [p for p in pane_clip_problems(css_text()) if PANE_SELECTOR in p and "missing" not in p] == []
    assert PANE_SELECTOR in css_text(), "the pane rule is missing"


def test_every_negative_inline_margin_is_a_clip_mover_with_the_cancelling_padding():
    """The pane, `.doctor-chat` and `.chat-messages` each move their clip edge out by the page padding (section 39)."""
    assert pane_clip_problems(css_text()) == []


def test_the_clip_mover_rules_catch_a_fourth_rule_and_a_dropped_padding():
    """Mutation control on a scratch stylesheet that holds exactly the three movers."""
    def rule(selector, margin="calc(var(--doctor-space-4) * -1)", padding="padding-inline: var(--doctor-space-4);"):
        return f"{selector} {{ margin-inline: {margin}; {padding} }}\n"
    movers = "".join(rule(selector) for selector in sorted(CLIP_MOVERS))
    assert pane_clip_problems(movers) == []
    assert any("not one of the clip movers" in p for p in pane_clip_problems(movers + rule(".doctor-surface .doctor-card", margin="-16px")))
    assert any("padding-inline" in p for p in pane_clip_problems(movers.replace("padding-inline: var(--doctor-space-4);", "padding: 0 16px;", 1)))
    assert any("is missing" in p for p in pane_clip_problems(movers.replace(".doctor-surface .doctor-chat .chat-messages", ".doctor-surface .doctor-chat .other", 1)))
    assert any("not below" in p for p in surface_problems(css_text() + "\n.doctor-surface.doctor-other { color: red; }\n"))
    assert any("not below" in p for p in surface_problems(css_text() + "\n.doctor-surface.doctor-tab-pane, .doctor-surface .doctor-x { color: red; }\n"))
