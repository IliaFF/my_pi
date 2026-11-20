"""Report simple-style commands in authored math; never rewrite notation."""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

COMMAND = re.compile(
    r"\\(?:left|right|[bB]igg?[lrm]?|boxed|mathsf|operatorname|mathcal|q?quad|displaystyle|widehat|overline|xrightarrow)(?![A-Za-z])|\\(?:hat|bar|sqrt|frac)(?![A-Za-z])(?!(?:\s*\{|\s*\[))"
)
MATH = re.compile(
    r"(?<!\\)(\${1,2})(?!\s*$)(.+?)(?<!\\)\1|\\\((.*?)\\\)|\\\[(.*?)\\\]", re.S
)
CODE = re.compile(
    r"^ {0,3}(`{3,}|~{3,})[^\n]*\n.*?^ {0,3}\1[ \t]*$|(`+)[^\n]*?\2", re.M | re.S
)


def check(source, label, tex):
    def mask(match):
        return re.sub(r"[^\n]", " ", match[0])

    if tex:
        source = re.sub(
            r"(?<!\\)%[^\n]*|\\begin\{(verbatim\*?|lstlisting|minted)\}.*?\\end\{\1\}|\\verb\*?([^\w\s]).*?\2",
            mask,
            source,
            flags=re.S,
        )
        ranges = [(0, len(source))]
    else:
        source = CODE.sub(mask, source)
        ranges = [m.span() for m in MATH.finditer(source)]
    failed = False
    if not tex:
        for line, content in enumerate(source.splitlines(), 1):
            if content.rstrip().endswith((".", ",")):
                print(f"{label}:{line}: trailing punctuation")
                failed = True
    for start, end in ranges:
        for match in COMMAND.finditer(source, start, end):
            line = source.count("\n", 0, match.start()) + 1
            print(f"{label}:{line}: {match[0]}")
            failed = True
    return failed


def main(paths):
    failed = False
    for path in map(Path, paths):
        source = path.read_text()
        if path.suffix == ".ipynb":
            for index, cell in enumerate(json.loads(source)["cells"], 1):
                if cell["cell_type"] == "markdown":
                    failed |= check(
                        "".join(cell["source"]), f"{path}:cell {index}", False
                    )
        else:
            failed |= check(source, str(path), path.suffix == ".tex")
    return failed


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit("Pass changed Markdown, TeX or notebook files explicitly.")
    sys.exit(main(sys.argv[1:]))
