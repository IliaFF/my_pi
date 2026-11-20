---
name: writing-python
description: Python style rules from Google's guide, applied while writing or reviewing Python. Use when adding a Python module or function, when reviewing a Python diff for style, or before committing Python changes.
---

# Python that survives review

Google's style guide, cut to the lines a reviewer actually flags. Everything else in it — four-space
indent, no semicolons, `with` for files, a `__main__` guard — is what you write by default anyway.

**The test.** Read your own diff as the reviewer will: which line earns a comment? Every rule below
is one of those comments. Trigger none of them and the style half of the task is done.

## Check changed files

Run the project formatter, linter and type checks first. Run the read-only skill check on changed Python files and Python notebooks from the project root:

```bash
python3 ~/.pi/agent/skills/writing-python/check.py changed.py
```

Requires Python 3.11+ and the isolated Ruff installation (one-time setup):

```bash
python3 -m venv ~/.local/share/pi-skill-lint/venv
~/.local/share/pi-skill-lint/venv/bin/pip install ruff==0.11.13
```

The nearest Ruff config wins. Without one the bundled profile checks imports, logging, defaults, exception handlers, names, docstrings and optional types. The extra checks cover comprehension shape, multiline lambdas and conditional expressions, and username-only TODOs. Treat reports in untouched lines as context, not a reason to rewrite them. Explicit project requirements take priority.

## Review the contract

Read the callers. Preserve input validation, side effects, public defaults, and exception behavior. Judge whether imports name modules, exception handlers are sufficiently narrow, globals need to be mutable, strings are accumulated efficiently and a docstring explains the API. Public docs cover argument meanings and preconditions, result shape and interpretation, side effects and exceptions; keep implementation details in code comments. A linter cannot verify these promises.

## The rest of the guide

| File | Reach for it when |
|---|---|
| [references/rules.md](references/rules.md) | The line needs the house rule itself: import grouping and ordering, naming tables, docstring templates, layout and whitespace, type-annotation details, properties, decorators, threading, globals, module shape. |
| [references/examples.md](references/examples.md) | A rule reads clear but the shape of the fix does not. Six before/after rewrites. |
