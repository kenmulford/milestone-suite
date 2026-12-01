'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const PREFLIGHT = path.join(__dirname, '..', 'scripts', 'preflight.js');
const FIXTURES = path.join(__dirname, 'fixtures', 'preflight');
const opts = { skip: process.platform === 'win32' && 'the stub claude is a POSIX shebang script' };

// Exits 1 for a target whose plugin.json has no author key, like the real validator.
const STUB = `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.STUB_LOG, JSON.stringify({ args, cwd: process.cwd() }) + '\\n');
const manifest = path.join(process.cwd(), args[args.length - 1], '.claude-plugin', 'plugin.json');
if (fs.existsSync(manifest)) {
  let json = {};
  try { json = JSON.parse(fs.readFileSync(manifest, 'utf8')); } catch {}
  if (!('author' in json)) {
    console.log('plugin.json: author: Required');
    process.exit(1);
  }
}
`;

const temps = [];
function tempDir() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'preflight-')));
  temps.push(dir);
  return dir;
}
test.after(() => {
  for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true });
});

function write(root, rel, text) {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function run(root, { claude = true } = {}) {
  const bin = tempDir();
  const log = path.join(bin, 'argv.log');
  if (claude) {
    fs.writeFileSync(path.join(bin, 'claude'), STUB, { mode: 0o755 });
  }
  const out = spawnSync(process.execPath, [PREFLIGHT, root], {
    env: { ...process.env, PATH: claude ? bin + path.delimiter + process.env.PATH : bin, STUB_LOG: log },
    encoding: 'utf8',
  });
  const calls = fs.existsSync(log)
    ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
    : [];
  const fails = out.stdout.split('\n').filter((l) => l.startsWith('FAIL '));
  return { status: out.status, stdout: out.stdout, stderr: out.stderr, calls, fails };
}

const CATALOG = (plugins) => JSON.stringify({ name: 'm', plugins }, null, 2);
const MANIFEST = JSON.stringify({ name: 'p', version: '0.0.0', author: { name: 'A' } });

// A temp root holding one plugin `p`, with `files` written under plugins/p.
function plugin(files, { manifest = MANIFEST, catalog } = {}) {
  const root = tempDir();
  write(root, '.claude-plugin/marketplace.json', catalog || CATALOG([{ name: 'p', source: './plugins/p' }]));
  if (manifest !== null) write(root, 'plugins/p/.claude-plugin/plugin.json', manifest);
  for (const [rel, text] of Object.entries(files)) write(root, `plugins/p/${rel}`, text);
  return root;
}

const skill = (front, body = 'Body.\n') => `---\n${front}\n---\n${body}`;

test('valid fixture runs the root and plugin validates with root as cwd and exits 0', opts, () => {
  const root = path.join(FIXTURES, 'valid');
  const r = run(root);
  assert.equal(r.status, 0, r.stdout);
  assert.deepEqual(r.calls.map((c) => c.args), [
    ['plugin', 'validate', '--strict', '.'],
    ['plugin', 'validate', '--strict', '--profile', 'directory', 'plugins/sample'],
  ]);
  assert.ok(r.calls.every((c) => c.cwd === fs.realpathSync(root)));
});

test('a root with no plugins folder and url catalog entries runs only the root validate', opts, () => {
  const r = run(path.join(FIXTURES, 'empty'));
  assert.equal(r.status, 0, r.stdout);
  assert.deepEqual(r.calls.map((c) => c.args), [['plugin', 'validate', '--strict', '.']]);
});

test('every failure prints one FAIL line, all checks run, and the exit is 1', opts, () => {
  const root = plugin(
    {
      'skills/a/SKILL.md': 'no frontmatter\n',
      'workflows/w.js': 'const = ;\n',
    },
    { manifest: JSON.stringify({ name: 'p', author: 'A', dependencies: [] }) },
  );
  const r = run(root);
  assert.equal(r.status, 1);
  assert.equal(r.fails.length, 3, r.stdout);
  for (const line of r.fails) assert.match(line, /^FAIL \S+: [\w.-]+: .+/);
  assert.ok(r.fails.some((l) => l.startsWith('FAIL p: dependencies:')));
  assert.ok(r.fails.some((l) => l.startsWith('FAIL p: frontmatter:')));
  assert.ok(r.fails.some((l) => l.startsWith('FAIL p: workflow:')));
});

test('a plugin with no author fails by folder name through the validate exit', opts, () => {
  const r = run(path.join(FIXTURES, 'no-author'));
  assert.equal(r.status, 1);
  assert.deepEqual(r.fails, ['FAIL no-author: validate: plugin.json: author: Required']);
});

test('an unquoted ": " in a SKILL.md description fails naming the file and key', opts, () => {
  const r = run(path.join(FIXTURES, 'unquoted-colon'));
  assert.equal(r.status, 1);
  assert.equal(r.fails.length, 1, r.stdout);
  assert.match(r.fails[0], /^FAIL unquoted-colon: frontmatter: .*skills[\\/]hello[\\/]SKILL\.md.*description/);
});

test('a workflow script that does not parse fails naming the file', opts, () => {
  const r = run(path.join(FIXTURES, 'bad-workflow'));
  assert.equal(r.status, 1);
  assert.equal(r.fails.length, 1, r.stdout);
  assert.match(r.fails[0], /^FAIL bad-workflow: workflow: .*workflows[\\/]run\.js/);
});

test('quoted, block, flow, list and colon-free plain values pass the frontmatter check', opts, () => {
  const root = plugin({
    'skills/a/SKILL.md': skill('name: a\ndescription: "Use when: quoted"\nnote: \'single: quoted\'\nplain: no colon here\nblock: |\n  line: one\nfold: >\n  line: two\nflow: [a: b]\ntools:\n  - Read: yes'),
    'agents/b.md': skill('name: b\ndescription: Plain text'),
  });
  const r = run(root);
  assert.equal(r.status, 0, r.stdout);
});

test('no opening ---, no closing --- or a duplicate key fails the frontmatter check', opts, () => {
  const cases = {
    'skills/open/SKILL.md': 'name: x\n---\nBody\n',
    'skills/close/SKILL.md': '---\nname: x\nBody\n',
    'agents/dup.md': skill('name: x\nname: y'),
  };
  const r = run(plugin(cases));
  assert.equal(r.status, 1);
  assert.equal(r.fails.length, 3, r.stdout);
  for (const rel of ['open[\\\\/]SKILL', 'close[\\\\/]SKILL', 'dup']) {
    assert.ok(r.fails.some((l) => new RegExp(`frontmatter: .*${rel}`).test(l)), r.stdout);
  }
});

test('a workflow with export const meta, top-level await and return parses', opts, () => {
  const root = plugin({
    'workflows/w.js': "export const meta = { name: 'w' };\nconst x = await Promise.resolve(1);\nreturn x;\n",
  });
  const r = run(root);
  assert.equal(r.status, 0, r.stdout);
});

test('catalog sources: a ./plugins string and a url object pass, others fail by entry', opts, () => {
  const good = plugin({}, {
    catalog: CATALOG([
      { name: 'p', source: './plugins/p' },
      { name: 'u', source: { source: 'url', url: 'https://example.test/u.git' } },
    ]),
  });
  assert.equal(run(good).status, 0);

  const bad = plugin({}, {
    catalog: CATALOG([
      { name: 'p', source: './plugins/p' },
      { name: 'git', source: { source: 'github', repo: 'a/b' } },
      { name: 'nourl', source: { source: 'url' } },
      { name: 'path', source: './elsewhere/x' },
    ]),
  });
  const r = run(bad);
  assert.equal(r.status, 1);
  assert.deepEqual(r.fails.map((l) => l.split(':')[1].trim()), ['source', 'source', 'source']);
  for (const name of ['git', 'nourl', 'path']) assert.ok(r.fails.some((l) => l.includes(name)), r.stdout);
});

test('a missing marketplace.json fails the catalog and a plugin with no plugin.json fails by folder', opts, () => {
  const root = plugin({ 'README.md': 'x\n' }, { manifest: null });
  fs.rmSync(path.join(root, '.claude-plugin'), { recursive: true });
  const r = run(root);
  assert.equal(r.status, 1);
  assert.ok(r.fails.some((l) => l.startsWith('FAIL catalog: marketplace:')), r.stdout);
  assert.ok(r.fails.some((l) => l.startsWith('FAIL p: plugin.json:')), r.stdout);
});

test('a dependencies key in plugin.json or a catalog entry fails naming it', opts, () => {
  const root = plugin({}, {
    manifest: JSON.stringify({ name: 'p', author: 'A', dependencies: ['x'] }),
    catalog: CATALOG([{ name: 'p', source: './plugins/p', dependencies: ['x'] }]),
  });
  const r = run(root);
  assert.equal(r.status, 1);
  assert.ok(r.fails.some((l) => /^FAIL p: dependencies: .*plugin\.json/.test(l)), r.stdout);
  assert.ok(r.fails.some((l) => /^FAIL catalog: dependencies: .*\bp\b/.test(l)), r.stdout);
});

test('a plugin-folder path without ${CLAUDE_PLUGIN_ROOT}/ fails naming the file and path', opts, () => {
  const root = plugin({
    'skills/a/SKILL.md': skill('name: a', 'Read `scripts/run.js` and [guide](references/g.md).\n'),
    'scripts/run.js': '',
    'references/g.md': '',
  });
  const r = run(root);
  assert.equal(r.status, 1);
  assert.equal(r.fails.length, 2, r.stdout);
  assert.ok(r.fails.some((l) => /^FAIL p: path: .*SKILL\.md.*scripts\/run\.js/.test(l)), r.stdout);
  assert.ok(r.fails.some((l) => /^FAIL p: path: .*SKILL\.md.*references\/g\.md/.test(l)), r.stdout);
});

test('a prefixed path and a consumer path pass the path rule', opts, () => {
  const root = plugin({
    'skills/a/SKILL.md': skill('name: a', 'Run `${CLAUDE_PLUGIN_ROOT}/scripts/run.js` then read `docs/plan.md`.\n'),
    'scripts/run.js': '',
  });
  const r = run(root);
  assert.equal(r.status, 0, r.stdout);
});

test('without claude on PATH it prints the not-found line and exits 1', opts, () => {
  const r = run(path.join(FIXTURES, 'valid'), { claude: false });
  assert.equal(r.status, 1);
  assert.deepEqual(r.fails, ['FAIL root: claude: not found on PATH']);
});
