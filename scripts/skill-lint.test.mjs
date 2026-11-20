import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'skill-lint-'));
function check(skill, file, data, status, patterns = []) {
  const path = join(dir, file);
  writeFileSync(path, data);
  const cmd = spawnSync('python3', [resolve('profile/skills', skill, 'check.py'), path], {encoding:'utf8'});
  const output = cmd.stdout + cmd.stderr;
  assert.equal(cmd.status, status, output);
  for (const pattern of patterns) assert.ok(output.includes(pattern), output);
  return output;
}
try {
  const py = 'writing-python', tex = 'latex-simple-style';
  check(py, 'demo.py', '"""Example."""\n\nfrom __future__ import annotations\n\nVALUES = [x for x in range(3) if x]\n', 0);
  check(py, 'demo.py', 'def f(a=[]):\n    return [x for x in a for y in a]\n', 1, ['B006', 'one loop']);
  check(py, 'demo.py', 'VALUE = (lambda x:\n x)\n# TODO(alex): fix\n', 1, ['multiline lambda', 'TODO needs context']);
  check(py, 'demo.py', 'VALUE = (1 if True\n else 2)\n', 1, ['conditional expression']);
  check(tex, 'demo.md', '`$\\quad$`\n```tex\n$\\quad$\n```\n$\\leftarrow \\bigcup \\hat{x}$', 0);
  check(tex, 'demo.md', '$$\na\\qquad b \\Bigl( \\hat x\n$$', 1, ['\\qquad', '\\Bigl', '\\hat']);
  check(tex, 'demo.tex', '% \\quad\n\\verb|\\boxed|\n\\begin{verbatim}\n\\quad\n\\end{verbatim}', 0);
  const notebook = (md, code) => JSON.stringify({nbformat:4,nbformat_minor:5,metadata:{language_info:{name:'python'}},cells:[{id:'doc',cell_type:'markdown',metadata:{},source:[md]},{id:'code',cell_type:'code',metadata:{},execution_count:null,outputs:[],source:[code]}]});
  check(tex, 'demo.ipynb', notebook('$x$', 's = r"$\\boxed{x}$"'), 0);
  check(tex, 'demo.ipynb', notebook('$\\boxed{x}$', 'x = 1'), 1, ['cell 1:1']);
  check(py, 'demo.ipynb', notebook('def f(a=[]):', 'VALUE = 1'), 0);
  check(py, 'demo.ipynb', notebook('text', 'def f(a=[]):\n    return a'), 1, ['B006']);
  check(tex, 'demo.md', 'Решение.\n```text\nпример.\n```', 1, ['trailing punctuation']);
  for (const lead of ['Стоит отметить', 'Важно понимать', 'Важно отметить']) {
    check(tex, 'demo.tex', `Ответ. ${lead}, что предел существует`, 0, [':1: предупреждение: Начните']);
  }
  check(tex, 'demo.md', 'Ответ\n\nНадеюсь, помог', 0, [':3: предупреждение: Реплика']);
  check(tex, 'demo.ipynb', notebook('Давайте разберёмся', 'Важно отметить, что'), 0, ['cell 1:1: предупреждение: Реплика']);
  check(tex, 'demo.md', 'Важно отметить, что $\\boxed{x}$', 1, ['предупреждение', '\\boxed']);
  assert.equal(check(tex, 'demo.md', '> Важно отметить, что\n\n`Надеюсь, помог`\n\n$\\text{Давайте разберёмся}$\n\n«Важно отметить, что»\n\nДля доказательства\nважно понимать, что это предел', 0), '');
  assert.equal(check(tex, 'demo.tex', '\\begin{align}\n\nДавайте разберёмся\n\\end{align}\n% Надеюсь, помог', 0), '');
  writeFileSync(join(dir, '.clang-format'), 'BasedOnStyle: LLVM\n');
  for (const [code, status] of [['int f(){return 1;}', 1], ['int f() { return 1; }', 0]]) {
    writeFileSync(join(dir, 'demo.cpp'), code + '\n');
    assert.equal(spawnSync('clang-format', ['--style=file', '--dry-run', '--Werror', join(dir, 'demo.cpp')]).status, status);
  }
  writeFileSync(join(dir, 'ruff.toml'), '[lint]\nselect = []\n');
  check(py, 'demo.py', 'value = 1\n', 0);
  console.log('PASS');
} finally { rmSync(dir, {recursive:true,force:true}); }
