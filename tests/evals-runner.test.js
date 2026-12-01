'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createRepo } = require('./helpers/repo.js');
const { run, CAPS } = require('../scripts/evals.js');

const REPO_ROOT = path.resolve(__dirname, '..');
const SKIP_STUB = process.platform === 'win32' && 'the stub claude is a POSIX executable';
const PLUGIN = 'milestone-driver';
const HEADER = '| case | score | arm | model | judge model |\n| --- | --- | --- | --- | --- |\n';

// The stub records its argv and the entries of <target>/evals, then writes one
// aggregate-result.json for a one-case fixture unless STUB_MODE says otherwise.
const STUB_SOURCE = `#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const argv = process.argv.slice(2);
const target = argv[2];
const evalsDir = path.join(target, 'evals');
const entries = fs.existsSync(evalsDir) ? fs.readdirSync(evalsDir).sort() : [];
fs.appendFileSync(path.join(__dirname, 'calls.log'), JSON.stringify({ argv, target, entries }) + '\\n');
const mode = process.env.STUB_MODE || 'ok';
if (mode === 'none') process.exit(3);
const dir = path.join(evalsDir, 'results', String(Date.now()));
fs.mkdirSync(dir, { recursive: true });
const aggregate = { cases: [{ name: 'case-one', aggregates: { score: 0.8333 } }] };
if (mode === 'partial') Object.assign(aggregate, { partial: true, partialReason: 'cost cap reached' });
fs.writeFileSync(path.join(dir, 'aggregate-result.json'), JSON.stringify(aggregate));
`;

function setup(t, { git = false } = {}) {
  const repo = git ? createRepo() : null;
  const root = repo ? repo.root : fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'evals-runner-')));
  const stubDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'claude-stub-')));
  fs.writeFileSync(path.join(stubDir, 'claude'), STUB_SOURCE, { mode: 0o755 });
  t.after(() => {
    if (repo) repo.dispose();
    else fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(stubDir, { recursive: true, force: true });
  });
  const evalsDir = path.join(root, 'plugins', PLUGIN, 'evals');
  fs.mkdirSync(path.join(evalsDir, 'case-one'), { recursive: true });
  fs.writeFileSync(path.join(evalsDir, 'case-one', 'prompt.md'), 'Say hello.\n');
  return {
    repo,
    root,
    evalsDir,
    results: path.join(evalsDir, 'RESULTS.md'),
    calls() {
      const log = path.join(stubDir, 'calls.log');
      if (!fs.existsSync(log)) return [];
      return fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    },
    exec(argv, mode = 'ok') {
      const base = repo ? repo.env : process.env;
      const env = { ...base, PATH: [stubDir, base.PATH].join(path.delimiter), STUB_MODE: mode };
      return run({ root, argv, env });
    },
  };
}

test('runs claude once with the target first and the fixed flags, then writes the row', { skip: SKIP_STUB }, (t) => {
  const s = setup(t);
  const out = s.exec([PLUGIN]);
  assert.equal(out.code, 0);
  const calls = s.calls();
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].argv, [
    'plugin', 'eval', path.join(s.root, 'plugins', PLUGIN),
    '--runs', '3', '--ablation', 'none', '--scaffold', '--trust-plugin', '--no-publish',
    '--model', 'claude-sonnet-5-5', '--judge-model', 'claude-sonnet-5-5',
    '--max-cost-usd', '40',
  ]);
  assert.equal(
    fs.readFileSync(s.results, 'utf8'),
    `${HEADER}| case-one | 0.83 | new | claude-sonnet-5-5 | claude-sonnet-5-5 |\n`,
  );
});

test('the cost caps match the brief', () => {
  assert.deepEqual(CAPS, {
    'milestone-bootstrapper': 20,
    'milestone-coherence-reviewer': 25,
    'milestone-driver': 40,
    'milestone-feeder': 120,
    'milestone-designer': 30,
  });
});

test('a second run appends below the first without a second header', { skip: SKIP_STUB }, (t) => {
  const s = setup(t);
  s.exec([PLUGIN]);
  s.exec([PLUGIN]);
  const text = fs.readFileSync(s.results, 'utf8');
  assert.equal(text.split('\n').filter((l) => l.startsWith('| case-one')).length, 2);
  assert.equal(text.split('| case | score').length, 2);
});

test('--case adds the glob to the argv and nothing else changes', { skip: SKIP_STUB }, (t) => {
  const s = setup(t);
  s.exec([PLUGIN]);
  s.exec([PLUGIN, '--case', 'case-*']);
  const [plain, filtered] = s.calls().map((c) => c.argv);
  assert.deepEqual(filtered.filter((a, i) => !(a === '--case' || filtered[i - 1] === '--case')), plain);
  assert.equal(filtered[filtered.indexOf('--case') + 1], 'case-*');
});

test('workflow scripts add one --allow-tools entry each, last in the argv', { skip: SKIP_STUB }, (t) => {
  const s = setup(t);
  const wf = path.join(s.root, 'plugins', PLUGIN, 'workflows');
  fs.mkdirSync(wf, { recursive: true });
  fs.writeFileSync(path.join(wf, 'a.js'), "export const meta = { name: 'alpha', description: 'x' };\n");
  fs.writeFileSync(path.join(wf, 'b.js'), "export const meta = {\n  description: 'y',\n  name: \"beta\",\n};\n");
  s.exec([PLUGIN, '--case', 'case-*']);
  const argv = s.calls()[0].argv;
  assert.deepEqual(argv.slice(-4), [
    '--allow-tools', `Workflow(${PLUGIN}:alpha)`,
    '--allow-tools', `Workflow(${PLUGIN}:beta)`,
  ]);
  assert.equal(argv.filter((a) => a === '--allow-tools').length, 2);
});

test('a plugin with no workflows gets no --allow-tools', { skip: SKIP_STUB }, (t) => {
  const s = setup(t);
  s.exec([PLUGIN]);
  assert.ok(!s.calls()[0].argv.includes('--allow-tools'));
});

test('--old runs the export, writes old rows, and removes the temp folder', { skip: SKIP_STUB }, (t) => {
  const s = setup(t, { git: true });
  const { repo } = s;
  fs.mkdirSync(path.join(repo.root, 'old-src'), { recursive: true });
  fs.writeFileSync(path.join(repo.root, 'old-src', 'skill.md'), 'old\n');
  repo.git(['add', 'old-src']);
  repo.git(['commit', '-m', 'old plugin']);
  repo.git(['update-ref', `refs/old/${PLUGIN}`, 'HEAD']);
  fs.writeFileSync(s.results, `${HEADER}| case-one | 0.50 | new | m | j |\n`);
  fs.mkdirSync(path.join(s.evalsDir, 'results', 'earlier'), { recursive: true });
  fs.writeFileSync(path.join(s.evalsDir, 'results', 'earlier', 'x.json'), '{}');

  const out = s.exec([PLUGIN, '--old']);
  assert.equal(out.code, 0);
  const [call] = s.calls();
  assert.notEqual(call.target, path.join(repo.root, 'plugins', PLUGIN));
  assert.equal(call.argv[2], call.target);
  assert.deepEqual(call.entries, ['case-one']);
  assert.equal(fs.existsSync(call.target), false);
  const text = fs.readFileSync(s.results, 'utf8');
  assert.match(text, /\| case-one \| 0\.50 \| new \|/);
  assert.match(text, /\| case-one \| 0\.83 \| old \| claude-sonnet-5-5 \| claude-sonnet-5-5 \|\n$/);
});

test('--old with no refs/old/<plugin> exits 1 naming old-refs.js and starts no claude', { skip: SKIP_STUB }, (t) => {
  const s = setup(t, { git: true });
  const out = s.exec([PLUGIN, '--old']);
  assert.equal(out.code, 1);
  assert.equal(out.lines.length, 1);
  assert.match(out.lines[0], /node scripts\/old-refs\.js/);
  assert.equal(s.calls().length, 0);
});

test('an unknown plugin exits 1 with one line listing the five names', { skip: SKIP_STUB }, (t) => {
  const s = setup(t);
  const out = s.exec(['nope']);
  assert.equal(out.code, 1);
  assert.equal(out.lines.length, 1);
  for (const name of Object.keys(CAPS)) assert.ok(out.lines[0].includes(name));
  assert.equal(s.calls().length, 0);
});

test('the CLI exits 1 on an unknown plugin and prints one line', () => {
  const out = spawnSync(process.execPath, [path.join(REPO_ROOT, 'scripts', 'evals.js'), 'nope'], { encoding: 'utf8' });
  assert.equal(out.status, 1);
  assert.equal(out.stdout.trim().split('\n').length, 1);
});

test('a run with no new aggregate-result.json exits 1 and leaves RESULTS.md unchanged', { skip: SKIP_STUB }, (t) => {
  const s = setup(t);
  fs.writeFileSync(s.results, `${HEADER}| case-one | 0.50 | new | m | j |\n`);
  const before = fs.readFileSync(s.results, 'utf8');
  const out = s.exec([PLUGIN], 'none');
  assert.equal(out.code, 1);
  assert.equal(out.lines.length, 1);
  assert.equal(fs.readFileSync(s.results, 'utf8'), before);
});

test('a partial run still writes its rows and prints partialReason on one line', { skip: SKIP_STUB }, (t) => {
  const s = setup(t);
  const out = s.exec([PLUGIN], 'partial');
  assert.equal(out.code, 0);
  assert.deepEqual(out.lines, ['partial run: cost cap reached']);
  assert.match(fs.readFileSync(s.results, 'utf8'), /\| case-one \| 0\.83 \| new \|/);
});

test('docs/live-check.md has the title, the sentence and the five sections in order', () => {
  const text = fs.readFileSync(path.join(REPO_ROOT, 'docs', 'live-check.md'), 'utf8');
  assert.match(text, /^# .+\n/);
  assert.ok(text.includes('Each section lists the commands of one live run on a throwaway repo.'));
  const headings = text.split('\n').filter((l) => l.startsWith('## '));
  assert.deepEqual(headings, [
    '## milestone-bootstrapper',
    '## milestone-designer',
    '## milestone-feeder',
    '## milestone-driver',
    '## milestone-coherence-reviewer',
  ]);
});
