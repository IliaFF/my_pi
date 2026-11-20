"""Read-only Python house checks. Invoke on explicit changed files."""

from __future__ import annotations

import ast
import io
import json
from pathlib import Path
import subprocess
import sys
import tokenize
import tomllib


def config(path):
    for parent in path.resolve().parents:
        for name in (".ruff.toml", "ruff.toml", "pyproject.toml"):
            file = parent / name
            if file.is_file() and (
                name != "pyproject.toml"
                or "ruff" in tomllib.loads(file.read_text()).get("tool", {})
            ):
                return file
    return Path(__file__).with_name("ruff.toml")


def check(source, label):
    tree = ast.parse(source, filename=label)
    errors = []
    for node in ast.walk(tree):
        clauses = getattr(node, "generators", [])
        if len(clauses) > 1 or any(len(c.ifs) > 1 for c in clauses):
            errors.append((node.lineno, "one loop and filter per comprehension"))
        if isinstance(node, (ast.Lambda, ast.IfExp)) and node.end_lineno != node.lineno:
            errors.append((node.lineno, "multiline lambda or conditional expression"))
    for token in tokenize.generate_tokens(io.StringIO(source).readline):
        if (
            token.type == tokenize.COMMENT
            and token.string.startswith("# TODO(")
            and ")" in token.string
            and token.string[7 : token.string.index(")")].isidentifier()
        ):
            errors.append((token.start[0], "TODO needs context rather than a username"))
    for line, message in errors:
        print(f"{label}:{line}: {message}")
    return bool(errors)


def main(paths):
    failed = False
    ruff = Path.home() / ".local/share/pi-skill-lint/venv/bin/ruff"
    for path in map(Path, paths):
        for args in (["check", "--no-fix"], ["format", "--check"]):
            failed |= bool(
                subprocess.run(
                    [ruff, *args, "--no-cache", "--config", config(path), "--", path]
                ).returncode
            )
        if path.suffix == ".ipynb":
            for index, cell in enumerate(json.loads(path.read_text())["cells"], 1):
                if cell["cell_type"] == "code":
                    source = "".join(cell["source"])
                    try:
                        failed |= check(source, f"{path}:cell {index}")
                    except SyntaxError:
                        # IPython syntax is handled by Ruff's notebook parser.
                        continue
        else:
            failed |= check(path.read_text(), str(path))
    return failed


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit("Pass changed Python files or Python notebooks explicitly.")
    sys.exit(main(sys.argv[1:]))
