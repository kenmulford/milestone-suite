#!/usr/bin/env node
'use strict';

// Runs `claude plugin eval` for one plugin with fixed flags and cost caps, then appends
// one row per case to the plugin's evals/RESULTS.md. Eval scores block nothing, so the
// exit code is 0 when rows were written and 1 otherwise, whatever `claude` returned.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const MODEL = 'claude-sonnet-5-5';
const JUDGE_MODEL = 'claude-sonnet-5-5';
const CAPS = {
  'milestone-bootstrapper': 20,
  'milestone-coherence-reviewer': 25,
  'milestone-driver': 40,
  'milestone-feeder': 120,
  'milestone-designer': 30,
};
const HEADER = [
  '| case | score | arm | model | judge model |',
  '| --- | --- | --- | --- | --- |',
].join('\n');

class RunError extends Error {}

function parseArgs(argv) {
  const opts = { plugin: null, old: false, caseGlob: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--old') opts.old = true;
    else if (arg === '--case') {
      i += 1;
      if (!argv[i]) throw new RunError('--case needs a glob');
      opts.caseGlob = argv[i];
    } else if (arg.startsWith('--') || opts.plugin) throw new RunError(`unexpected argument ${arg}`);
    else opts.plugin = arg;
  }
  return opts;
}

function resultDirs(target) {
  const dir = path.join(target, 'evals', 'results');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && fs.existsSync(path.join(dir, e.name, 'aggregate-result.json')))
    .map((e) => e.name);
}

// Reads meta.name from each workflows/*.js, so the allow list follows the scripts.
function allowToolsArgs(target, plugin) {
  const dir = path.join(target, 'workflows');
  if (!fs.existsSync(dir)) return [];
  const args = [];
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.js')).sort()) {
    const text = fs.readFileSync(path.join(dir, file), 'utf8');
    const block = /\bmeta\b[^{]*\{([\s\S]*?)\}/.exec(text);
    const name = block && /\bname\s*:\s*(['"`])(.+?)\1/.exec(block[1]);
    if (!name) throw new RunError(`workflows/${file} has no meta.name`);
    args.push('--allow-tools', `Workflow(${plugin}:${name[2]})`);
  }
  return args;
}

function claudeArgs({ target, plugin, caseGlob }) {
  return [
    'plugin', 'eval', target,
    '--runs', '3',
    '--ablation', 'none',
    '--scaffold',
    '--trust-plugin',
    '--no-publish',
    '--model', MODEL,
    '--judge-model', JUDGE_MODEL,
    '--max-cost-usd', String(CAPS[plugin]),
    ...(caseGlob ? ['--case', caseGlob] : []),
    ...allowToolsArgs(target, plugin),
  ];
}

function exportOld(root, plugin, env) {
  const ref = `refs/old/${plugin}`;
  const has = spawnSync('git', ['show-ref', '--verify', '--quiet', ref], { cwd: root, env });
  if (has.status !== 0) throw new RunError(`${ref} is missing, run node scripts/old-refs.js`);
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'evals-old-')));
  try {
    const archive = spawnSync('git', ['archive', ref], { cwd: root, env, maxBuffer: 1 << 30 });
    if (archive.status !== 0) throw new RunError(`git archive ${ref} failed`);
    const untar = spawnSync('tar', ['-x', '-C', tmp], { input: archive.stdout, env });
    if (untar.status !== 0) throw new RunError(`tar extract of ${ref} failed`);
    const src = path.join(root, 'plugins', plugin, 'evals');
    fs.cpSync(src, path.join(tmp, 'evals'), {
      recursive: true,
      filter: (p) => {
        const rel = path.relative(src, p);
        return rel !== 'results' && rel !== 'RESULTS.md' && !rel.startsWith(`results${path.sep}`);
      },
    });
  } catch (err) {
    fs.rmSync(tmp, { recursive: true, force: true });
    throw err;
  }
  return tmp;
}

function appendRows(file, rows) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const body = `${rows.join('\n')}\n`;
  if (!fs.existsSync(file)) {
    fs.writeFileSync(file, `${HEADER}\n${body}`);
    return;
  }
  const existing = fs.readFileSync(file, 'utf8');
  fs.appendFileSync(file, `${existing.endsWith('\n') ? '' : '\n'}${body}`);
}

// Returns { code, lines }; the CLI prints the lines.
function run({ root, argv, env = process.env }) {
  const lines = [];
  let tmp = null;
  try {
    const opts = parseArgs(argv);
    if (!opts.plugin || !(opts.plugin in CAPS)) {
      throw new RunError(`unknown plugin, valid names: ${Object.keys(CAPS).join(', ')}`);
    }
    const plugin = opts.plugin;
    const pluginDir = path.join(root, 'plugins', plugin);
    if (!fs.existsSync(pluginDir)) throw new RunError(`plugins/${plugin} does not exist`);

    let target = pluginDir;
    if (opts.old) {
      tmp = exportOld(root, plugin, env);
      target = tmp;
    }

    const before = new Set(resultDirs(target));
    spawnSync('claude', claudeArgs({ target, plugin, caseGlob: opts.caseGlob }), { env, stdio: 'ignore' });
    const added = resultDirs(target).filter((d) => !before.has(d)).sort();
    if (!added.length) throw new RunError('the eval run left no new aggregate-result.json');

    const aggregate = JSON.parse(fs.readFileSync(
      path.join(target, 'evals', 'results', added[added.length - 1], 'aggregate-result.json'), 'utf8'));
    const arm = opts.old ? 'old' : 'new';
    const rows = (aggregate.cases || []).map((c) => (
      `| ${c.name} | ${Number(c.aggregates.score).toFixed(2)} | ${arm} | ${MODEL} | ${JUDGE_MODEL} |`));
    if (!rows.length) throw new RunError('aggregate-result.json has no cases');
    appendRows(path.join(pluginDir, 'evals', 'RESULTS.md'), rows);
    if (aggregate.partial === true) lines.push(`partial run: ${aggregate.partialReason}`);
    return { code: 0, lines };
  } catch (err) {
    if (!(err instanceof RunError)) throw err;
    lines.push(err.message);
    return { code: 1, lines };
  } finally {
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  }
}

if (require.main === module) {
  const { code, lines } = run({ root: path.resolve(__dirname, '..'), argv: process.argv.slice(2) });
  for (const line of lines) process.stdout.write(`${line}\n`);
  process.exitCode = code;
}

module.exports = { run, CAPS };
