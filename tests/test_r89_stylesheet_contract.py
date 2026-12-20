"""R89 stylesheet contract for the statistics label columns (plan R89 tests T9 and the fixed-track scan of T4).

The browser spec `tests/e2e/specs/r89-label-columns.spec.js` measures the labels. This file pins the declarations in the
text of `web/doctor_theme.css`, because a browser can silently drop an invalid declaration (the first draft of the plan
nested `fit-content()` inside `minmax()`, which no browser accepts) and because the `@supports not (grid-template-columns:
subgrid)` fallback is a path the repository's Chromium never takes.

* `fit-content(` never sits inside `minmax(` (not a `<track-breadth>`; the declaration would be dropped).
* Facts block: `fit-content(<cap>%) minmax(0, 1fr)`, the board's 64 px as the label's `min-width`.
* Categories: the container is the three-track grid `fit-content(<cap>%) minmax(0, 1fr) 28px`; each row spans it
  (`grid-column: 1 / -1`) on a `subgrid`; the name keeps the board's 72 px as `min-width` and wraps (no `nowrap`, no ellipsis).
* The fallback block sets the row's own three tracks and a column gap, and no `grid-column` (the row keeps `1 / -1`).
* Every selector of these rules is below `.doctor-surface`; the set of rules that declare a pixel track is exactly the known
  list, so a new fixed track cannot appear without a sweep measurement (plan 7.3).
The cap percentages are deliberately matched as any integer: a cap value change with the same formulation is an appended
note in the plan, not a new contract.
"""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CSS = ROOT / "web" / "doctor_theme.css"

FACTS = ".doctor-surface .doctor-stats-facts"
FACTS_LABEL = ".doctor-surface .doctor-stats-facts > .doctor-stats-hint"
CATEGORIES = ".doctor-surface .doctor-stats-categories"
BAR = ".doctor-surface .category-bar"
BAR_LABEL = ".doctor-surface .bar-label"
FALLBACK = "@supports not (grid-template-columns: subgrid)"

# Every rule of the stylesheet that declares a pixel track in `grid-template-columns`, as (at-rule context, selector) -> reason.
# The context is part of the key: the no-subgrid fallback repeats the 28 px count column of the categories grid for the row.
KNOWN_PIXEL_TRACKS = {
    ((), CATEGORIES): "the 28 px count column of the categories grid",
    ((FALLBACK,), BAR): "the 28 px count column of the no-subgrid fallback of the category row",
    ((), ".doctor-surface .doctor-stats-feedback__pair"): "the 110 px category select of the feedback form",
    ((), ".doctor-surface .doctor-stats-feedback__pair--wide"): "the 80 px priority input of the feedback form",
    ((), ".doctor-surface .doctor-settings-card"): "the 260 px control column of the settings card",
}


def strip_comments(text):
    return re.sub(r"/\*.*?\*/", "", text, flags=re.S)


def split_declarations(body):
    """Split declarations on `;` outside parentheses and quotes."""
    parts, depth, quote, current = [], 0, "", []
    for char in body:
        if quote:
            current.append(char)
            if char == quote:
                quote = ""
        elif char in "\"'":
            quote = char
            current.append(char)
        elif char == "(":
            depth += 1
            current.append(char)
        elif char == ")":
            depth -= 1
            current.append(char)
        elif char == ";" and depth == 0:
            parts.append("".join(current))
            current = []
        else:
            current.append(char)
    parts.append("".join(current))
    declarations = {}
    for part in parts:
        if ":" not in part:
            continue
        name, value = part.split(":", 1)
        declarations[name.strip()] = re.sub(r"\s+", " ", value.strip())
    return declarations


def parse_blocks(text, context=()):
    """Return [(context, prelude, declarations)] for every rule, descending into at-rules that hold rules."""
    blocks = []
    index = 0
    text = strip_comments(text) if not context else text
    while index < len(text):
        brace = text.find("{", index)
        if brace == -1:
            break
        prelude = re.sub(r"\s+", " ", text[index:brace].strip())
        depth, cursor = 1, brace + 1
        while cursor < len(text) and depth:
            if text[cursor] == "{":
                depth += 1
            elif text[cursor] == "}":
                depth -= 1
            cursor += 1
        body = text[brace + 1:cursor - 1]
        if prelude.startswith("@") and "{" in body:
            blocks.extend(parse_blocks(body, context + (prelude,)))
        else:
            for selector in prelude.split(","):
                blocks.append((context, re.sub(r"\s+", " ", selector.strip()), split_declarations(body)))
        index = cursor
    return blocks


BLOCKS = parse_blocks(CSS.read_text(encoding="utf-8"))


def rules(selector, context=()):
    return [declarations for ctx, sel, declarations in BLOCKS if sel == selector and ctx == context]


def one(selector, context=()):
    found = rules(selector, context)
    assert len(found) == 1, f"expected exactly one rule for `{selector}` in {context or 'the top level'}, found {len(found)}"
    return found[0]


def test_the_stylesheet_parses_and_holds_the_rules_this_contract_reads():
    assert BLOCKS, "the parser found no rule in web/doctor_theme.css"
    for selector in (FACTS, CATEGORIES, BAR, BAR_LABEL):
        assert rules(selector), f"no rule for `{selector}`"


def test_fit_content_is_never_nested_inside_minmax():
    problems = []
    for context, selector, declarations in BLOCKS:
        value = declarations.get("grid-template-columns", "") + " " + declarations.get("grid-template-rows", "")
        start = 0
        while True:
            start = value.find("minmax(", start)
            if start == -1:
                break
            depth, cursor = 0, start + len("minmax")
            end = cursor
            for end in range(cursor, len(value)):
                depth += value[end] == "("
                depth -= value[end] == ")"
                if depth == 0:
                    break
            if "fit-content(" in value[start:end + 1]:
                problems.append(f"{context}{selector}: {value[start:end + 1]}")
            start = end + 1
    assert not problems, "fit-content() is not a <track-breadth>; the browser drops the whole declaration: " + "; ".join(problems)


def test_the_facts_block_is_a_capped_two_track_grid_with_the_board_floor_on_its_labels():
    facts = one(FACTS)
    assert re.fullmatch(r"fit-content\(\d+%\) minmax\(0, ?1fr\)", facts["grid-template-columns"]), facts["grid-template-columns"]
    label = one(FACTS_LABEL)
    assert label.get("min-width") == "64px", "the board's 64 px floor is carried by the label's min-width"
    assert label.get("overflow-wrap") == "anywhere"


def test_the_categories_container_is_the_three_track_grid_and_every_row_spans_it_on_a_subgrid():
    container = one(CATEGORIES)
    assert container.get("display") == "grid"
    assert re.fullmatch(r"fit-content\(\d+%\) minmax\(0, ?1fr\) 28px", container["grid-template-columns"]), container["grid-template-columns"]
    bar = one(BAR)
    assert bar.get("grid-column", "").replace(" ", "") == "1/-1", "the row spans the container"
    assert bar.get("grid-template-columns") == "subgrid"
    assert bar.get("display") == "grid"


def test_a_category_name_keeps_the_board_floor_and_wraps_instead_of_being_cut():
    label = one(BAR_LABEL)
    assert label.get("min-width") == "72px", "the board's 72 px floor is carried by the name's min-width"
    assert label.get("overflow-wrap") == "anywhere"
    assert "text-overflow" not in label, "no ellipsis"
    assert label.get("white-space") != "nowrap", "the name wraps"
    assert label.get("overflow") != "hidden", "nothing is clipped"


def test_the_no_subgrid_fallback_sets_the_rows_own_tracks_and_gap_and_never_a_grid_column():
    fallback = rules(BAR, (FALLBACK,))
    assert len(fallback) == 1, f"expected the `{FALLBACK}` block with one `{BAR}` rule"
    block = fallback[0]
    assert re.fullmatch(r"fit-content\(\d+%\) minmax\(0, ?1fr\) 28px", block.get("grid-template-columns", "")), block
    assert block.get("column-gap"), "the row no longer inherits the container's gap from a subgrid"
    assert "grid-column" not in block, "the row keeps `grid-column: 1 / -1` from the main rule (plan 6.2, review finding F4)"
    others = [(ctx, sel) for ctx, sel, _ in BLOCKS if ctx == (FALLBACK,) and sel != BAR]
    assert not others, f"the fallback block holds only the row rule: {others}"


def test_the_new_rules_are_scoped_below_the_surface_class():
    """The selectors this contract reads are written below `.doctor-surface`; a rule that exists only without it would not match."""
    for selector in (FACTS, FACTS_LABEL, CATEGORIES, BAR, BAR_LABEL):
        assert rules(selector), f"no rule for `{selector}` below .doctor-surface"


def test_only_the_known_rules_declare_a_pixel_track():
    """The sweep (plan 7.3) measures each fixed column in nine languages; a new fixed track must be added there first."""
    found = {}
    for context, selector, declarations in BLOCKS:
        value = declarations.get("grid-template-columns", "")
        if re.search(r"\d+px", value):
            found[(context, selector)] = value
    assert set(found) == set(KNOWN_PIXEL_TRACKS), (
        "the rules with a pixel track changed: " + str({selector: found.get(selector) for selector in sorted(set(found) ^ set(KNOWN_PIXEL_TRACKS))})
    )
