"""A Windows user name stays private however the path around it is written.

The prompts quote JSON, dict text and Python error text. All of them double the backslashes, and JSON and ascii()
also write a non-ASCII letter as an escape, so a rule for the plain path alone lets the name through.
"""

from __future__ import annotations

import json
import re
import time

import pytest

from sanitizer import PIISanitizer, SanitizationLevel
from telemetry import contains_pii

# Each name with the parts that must not be left over, in plain and in escaped form.
NAMES = {
    "plain": "SYNTHETICUSER",
    "dotted": "synthetic.user-01",
    "space": "Synthetic Persona",
    "three-spaces": "Synthetic Persona della Prova",
    "apostrophe": "Synthetic O'Persona",
    "chinese": "合成測試者",
    "accents": "Sÿnthétique",
    "hangul-space": "합성 사용자",
    "ideographic-space": "合成者甲\u3000測試者乙",
    "no-break-space": "Synthetic\u00a0Persona",
}
NAMES_WITH_SPACE = {key for key, name in NAMES.items() if any(letter.isspace() for letter in name)}


def _oserror(path: str) -> str:
    return str(FileNotFoundError(2, "No such file or directory", path))


FORMS = {
    "plain": lambda path: f"cannot load {path}",
    "json": lambda path: json.dumps({"lora": path, "after": "KEPT"}),
    "json-unicode": lambda path: json.dumps({"lora": path, "after": "KEPT"}, ensure_ascii=False),
    "json-indent": lambda path: json.dumps([{"lora": path}], indent=2),
    "json-in-json": lambda path: json.dumps(json.dumps({"lora": path})),
    "json-three-deep": lambda path: json.dumps(json.dumps(json.dumps({"lora": path}))),
    "dict-text": lambda path: str({"lora": path, "after": "KEPT"}),
    "ascii-text": lambda path: ascii({"lora": path}),
    "oserror": _oserror,
    "forward-slashes": lambda path: "cannot load " + path.replace("\\", "/"),
    "escaped-slashes": lambda path: json.dumps({"lora": path.replace("\\", "/")}).replace("/", "\\/"),
}


def _parts(name: str) -> list[str]:
    """Everything of the name that could be left over.

    Its words, the plain letters between accented ones, and every way a non-ASCII letter is written as an escape
    (Latin-1 letters included: ascii() writes them as \\xNN and JSON as \\u00NN).
    """
    words = [word for word in re.split(r"[\s']", name) if len(word) > 2]
    fragments = [piece for word in words for piece in re.split(r"[^\x00-\x7f]+", word) if len(piece) > 2]
    escapes = [f"u{ord(letter):04x}" for letter in name if ord(letter) > 0x7F]
    escapes += [f"x{ord(letter):02x}" for letter in name if 0x7F < ord(letter) <= 0xFF]
    return words + fragments + escapes


def _left(name: str, text: str) -> list[str]:
    return [part for part in _parts(name) if part.lower() in text.lower()]


def _basic(text: str) -> str:
    return PIISanitizer(SanitizationLevel.BASIC).sanitize(text).sanitized_text


def _strict(text: str) -> str:
    return PIISanitizer(SanitizationLevel.STRICT).sanitize(text).sanitized_text


@pytest.mark.parametrize("level", [SanitizationLevel.BASIC, SanitizationLevel.STRICT], ids=lambda level: level.value)
@pytest.mark.parametrize("form", FORMS)
@pytest.mark.parametrize("name", NAMES)
@pytest.mark.parametrize("tail", ["\\ComfyUI\\models\\kept.safetensors", ""], ids=["file", "bare-folder"])
def test_no_part_of_the_name_is_left(level, form, name, tail):
    if form in ("plain", "forward-slashes") and not tail and name in NAMES_WITH_SPACE:
        pytest.skip("without a separator or a quote after it, nothing marks where such a name ends")
    text = FORMS[form](f"D:\\Users\\{NAMES[name]}{tail}")

    result = PIISanitizer(level).sanitize(text)

    assert not _left(NAMES[name], result.sanitized_text), result.sanitized_text
    assert result.pii_found and result.replacements["windows_user_path"] == 1
    assert "<USER_PATH>" in result.sanitized_text
    if tail:
        assert "kept.safetensors" in result.sanitized_text, "the rest of the path helps to find the cause"
    if "KEPT" in text:
        assert "KEPT" in result.sanitized_text


@pytest.mark.parametrize("form", ["json", "json-unicode", "json-indent"])
@pytest.mark.parametrize("name", NAMES)
@pytest.mark.parametrize("tail", ["\\kept.txt", ""], ids=["file", "bare-folder"])
def test_json_stays_json(form, name, tail):
    text = FORMS[form](f"C:\\Users\\{NAMES[name]}{tail}")

    assert json.loads(_basic(text))


@pytest.mark.parametrize(
    "text, expected",
    [
        ("C:\\Users\\bob\\a.py and C:\\Users\\eve\\my notes\\b.py", "<USER_PATH>\\a.py and <USER_PATH>\\my notes\\b.py"),
        ("'C:\\\\Users\\\\bob' is not a folder, see D:\\\\log", "'<USER_PATH>' is not a folder, see D:\\\\log"),
        ("C:\\Users\\bob: access denied for D:\\data", "<USER_PATH> access denied for D:\\data"),
        ("C:\\Users\\bob\nnext line \\ here", "<USER_PATH>\nnext line \\ here"),
        ("D:\\ComfyUI\\Users guide\\a.txt", "D:\\ComfyUI\\Users guide\\a.txt"),
        ("E:\\models\\Users.safetensors", "E:\\models\\Users.safetensors"),
        # A list of paths: the first name must not run over the next path's drive.
        ("C:\\Users\\bob;C:\\Users\\eve\\x", "<USER_PATH>;<USER_PATH>\\x"),
        ("C:\\\\Users\\\\bob;C:\\\\Users\\\\eve", "<USER_PATH>;<USER_PATH>"),
        # A folder that only looks like an escaped letter.
        ("C:\\Users\\bob\\x64\\tool.exe", "<USER_PATH>\\x64\\tool.exe"),
    ],
    ids=[
        "two-paths", "quoted", "colon", "newline", "users-guide", "users-file",
        "path-list", "escaped-path-list", "x64-folder",
    ],
)
def test_the_text_around_the_name_is_kept(text, expected):
    assert _basic(text) == expected


SHARE_FORMS = ["plain", "json", "json-unicode", "json-indent", "dict-text", "json-in-json", "escaped-slashes"]


@pytest.mark.parametrize("name", NAMES)
@pytest.mark.parametrize("form", SHARE_FORMS)
def test_strict_covers_a_network_share(name, form):
    text = FORMS[form](f"\\\\server\\Users\\{NAMES[name]}\\kept.txt")

    result = _strict(text)

    assert not _left(NAMES[name], result), result
    assert "<USER>" in result and "kept.txt" in result and "server" in result
    if form.startswith("json") or form == "escaped-slashes":
        value = json.loads(result)
        assert json.loads(value) if form == "json-in-json" else value


def test_a_regex_about_user_folders_is_left_alone():
    """A community feedback pattern is a regular expression; no name stands in it."""
    pattern = r"C:\\Users\\[^\\]+\\models"

    assert _strict(pattern) == pattern


def test_strict_keeps_the_separators_of_the_path():
    assert _strict("\\\\server\\Users\\bob\\a.txt") == "\\\\server\\Users\\<USER>\\a.txt"
    assert _strict("\\home\\bob\\a.txt") == "\\home\\<USER>\\a.txt"
    assert _strict(_strict("\\home\\bob\\a.txt")) == "\\home\\<USER>\\a.txt"


def test_the_strict_preview_shows_the_name_and_a_plain_replacement():
    preview = PIISanitizer(SanitizationLevel.STRICT).preview_diff("\\\\server\\Users\\Synthetic Persona\\a.txt")

    entry = next(item for item in preview if item["type"] == "generic_username")
    assert entry["replacement"] == "<USER>"
    assert entry["examples"] == ["Synthetic Persona"]
    assert entry["total_count"] == 1


@pytest.mark.parametrize(
    "text",
    [
        "C:\\Users\\" + "a" * 200_000,
        "C:\\Users\\" + "a b" * 60_000,
        "C:\\Users\\a" + " " * 200_000,
        "C:" + "\\" * 100_000 + "Users" + "\\" * 100_000,
        "/" * 100_000 + "Users" + "/" * 100_000,
        "C:" + "/" * 100_000 + "Users" + "/" * 100_000,
        "\\/" * 50_000 + "Users" + "\\/" * 50_000,
        "C:\\Users\\a" * 20_000,
        "C:\\Users\\" + "\\u738b" * 30_000,
        "\\\\server\\Users\\" + "\\u738b" * 30_000,
    ],
    ids=[
        "long-name", "many-spaces", "spaces-after-a-name", "backslash-runs", "slash-runs",
        "slash-runs-after-a-drive", "mixed-runs", "many-paths", "many-escapes", "many-escapes-on-a-share",
    ],
)
def test_long_text_is_not_slow(text):
    started = time.perf_counter()
    PIISanitizer(SanitizationLevel.STRICT).sanitize(text)

    assert time.perf_counter() - started < 5


@pytest.mark.parametrize("form", ["plain", "json", "json-in-json", "dict-text", "forward-slashes"])
@pytest.mark.parametrize("path", ["C:\\Users\\SYNTHETICUSER\\a.txt", "c:\\users\\SYNTHETICUSER\\a.txt"], ids=["upper", "lower"])
def test_telemetry_refuses_the_path_in_every_form(form, path):
    assert contains_pii(FORMS[form](path))
