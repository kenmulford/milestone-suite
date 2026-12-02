#!/usr/bin/env node
"use strict";

// Runs `claude plugin eval` for one plugin with fixed flags and cost caps, then appends
// one row per case to the plugin's evals/RESULTS.md. Eval scores block nothing, so the
// exit code is 0 when rows were written and 1 otherwise, whatever `claude` returned.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { parseFrontmatter, parseYaml } = require("./frontmatter.js");

const MODEL = "claude-sonnet-5-5";
const JUDGE_MODEL = "claude-sonnet-5-5";
const CAPS = {
  "milestone-bootstrapper": 20,
  "milestone-coherence-reviewer": 25,
  "milestone-driver": 40,
  "milestone-feeder": 120,
  "milestone-designer": 30,
};
const HEADER = [
  "| case | score | arm | model | judge model |",
  "| --- | --- | --- | --- | --- |",
].join("\n");

class RunError extends Error {}

function parseArgs(argv) {
  const opts = { plugin: null, old: false, caseGlob: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--old") opts.old = true;
    else if (arg === "--case") {
      i += 1;
      if (!argv[i] || argv[i].startsWith("--"))
        throw new RunError("--case needs a glob");
      opts.caseGlob = argv[i];
    } else if (arg.startsWith("--") || opts.plugin)
      throw new RunError(`unexpected argument ${arg}`);
    else opts.plugin = arg;
  }
  return opts;
}

// Folders under evals/results/, except old-* copies of an old arm; with `aggregate` only those holding an aggregate-result.json, otherwise any with content.
function resultDirs(target, { aggregate = true } = {}) {
  const dir = path.join(target, "evals", "results");
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter(
      (e) =>
        e.isDirectory() &&
        !e.name.startsWith("old-") &&
        (aggregate
          ? fs.existsSync(path.join(dir, e.name, "aggregate-result.json"))
          : fs.readdirSync(path.join(dir, e.name)).length > 0),
    )
    .map((e) => e.name);
}

// A paid run's output is not repeated for free, so it is copied out before anything is read or the temp folder goes.
function copyOldResults(target, pluginDir, names) {
  const from = path.join(target, "evals", "results");
  const into = path.join(pluginDir, "evals", "results");
  if (!names.length) return;
  fs.mkdirSync(into, { recursive: true });
  for (const name of names) {
    let dest = path.join(into, `old-${name}`);
    for (let n = 2; fs.existsSync(dest); n += 1)
      dest = path.join(into, `old-${name}-${n}`);
    fs.cpSync(path.join(from, name), dest, { recursive: true });
  }
}

function stringEnd(text, start) {
  const quote = text[start];
  let i = start + 1;
  while (i < text.length && text[i] !== quote) i += text[i] === "\\" ? 2 : 1;
  return i;
}

// Blanks comments so a word inside one never matches; strings are kept as written.
function stripComments(text) {
  let out = "";
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '"' || ch === "'" || ch === "`") {
      const end = stringEnd(text, i);
      out += text.slice(i, end + 1);
      i = end;
    } else if (ch === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i += 1;
      out += "\n";
    } else if (ch === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end === -1 ? text.length : end + 1;
      out += " ";
    } else out += ch;
  }
  return out;
}

// The top-level `name` of `export const meta = {...}`, or null.
function metaName(text) {
  const src = stripComments(text);
  const anchor = /\bexport\s+const\s+meta\s*=\s*\{/.exec(src);
  if (!anchor) return null;
  let depth = 0;
  let prev = "";
  for (let i = anchor.index + anchor[0].length - 1; i < src.length; i += 1) {
    const ch = src[i];
    if (depth === 1 && (prev === "{" || prev === ",")) {
      const m = /^(['"]?)name\1\s*:\s*(['"`])((?:\\.|(?!\2).)*)\2/.exec(
        src.slice(i),
      );
      if (m) return m[3];
    }
    if (ch === '"' || ch === "'" || ch === "`") i = stringEnd(src, i);
    else if (ch === "{" || ch === "[" || ch === "(") depth += 1;
    else if (ch === "}" || ch === "]" || ch === ")") {
      depth -= 1;
      if (depth === 0) return null;
    }
    if (!/\s/.test(src[i])) prev = src[i];
  }
  return null;
}

// A case's allowed_tools pre-approves only these read-only tools; any other built-in tool without a grant is removed from the session, and --allow-tools applies to every case of the run (https://code.claude.com/docs/en/plugin-evals).
const READ_ONLY_TOOLS = new Set([
  "Read",
  "Glob",
  "Grep",
  "NotebookRead",
  "Skill",
  "AskUserQuestion",
  "Agent",
  "TodoWrite",
]);
const isReadOnlyTool = (entry) => {
  const name = entry.split("(")[0];
  return READ_ONLY_TOOLS.has(name) || name.startsWith("Task");
};
// Folders under results/ hold run output and mocks/ mock files; neither is a case.
const NOT_CASES = new Set(["results", "mocks"]);

const hasCaseFile = (dir) =>
  fs.existsSync(path.join(dir, "prompt.md")) ||
  fs.existsSync(path.join(dir, "case.yaml"));

// Cases as tests/evals.test.js loads them: a folder holding prompt.md or case.yaml, which is not searched below.
function caseDirs(dir) {
  if (!fs.existsSync(dir)) return [];
  if (hasCaseFile(dir)) return [dir];
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory() && !NOT_CASES.has(entry.name))
      found.push(...caseDirs(path.join(dir, entry.name)));
  }
  return found;
}

// A string-form allowed_tools splits on commas outside parentheses, so Bash(npm run a,b) stays one entry.
function splitTools(text) {
  const parts = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "(") depth += 1;
    else if (text[i] === ")") depth = Math.max(0, depth - 1);
    else if (text[i] === "," && depth === 0) {
      parts.push(text.slice(from, i));
      from = i + 1;
    }
  }
  parts.push(text.slice(from));
  return parts;
}

// The case name and its tools outside the read-only set, sorted. The name is the frontmatter or case.yaml `name`, else the folder name, as `--case` globs match it.
function caseOf(dir) {
  const read = (file) =>
    fs.readFileSync(path.join(dir, file), "utf8").replace(/^﻿/, "");
  const docs = [];
  if (fs.existsSync(path.join(dir, "prompt.md"))) {
    const text = read("prompt.md");
    if (text.startsWith("---")) docs.push(parseFrontmatter(text).data);
  }
  if (fs.existsSync(path.join(dir, "case.yaml")))
    docs.push(parseYaml(read("case.yaml")).data);
  const named = docs.find((data) => typeof data.name === "string" && data.name !== "");
  const tools = docs
    .flatMap((data) => {
      const value = data.allowed_tools;
      const list = Array.isArray(value)
        ? value
        : typeof value === "string"
          ? splitTools(value)
          : [];
      return list.filter((t) => typeof t === "string").map((t) => t.trim());
    })
    .filter((t) => t !== "" && !isReadOnlyTool(t));
  return {
    name: named ? named.name : path.basename(dir),
    tools: [...new Set(tools)].sort(),
  };
}

// `*` and `?` as a shell glob reads them, against the whole name.
function globMatches(glob, name) {
  const source = glob
    .split("")
    .map((ch) =>
      ch === "*" ? ".*" : ch === "?" ? "." : ch.replace(/[\\^$.|+()[\]{}]/g, "\\$&"),
    )
    .join("");
  return new RegExp(`^${source}$`).test(name);
}

// Reads meta.name from each workflows/*.js, so the allow list follows the scripts.
function workflowGrants(target, plugin) {
  const args = [];
  const dir = path.join(target, "workflows");
  if (fs.existsSync(dir)) {
    for (const file of fs
      .readdirSync(dir)
      .filter((f) => f.endsWith(".js"))
      .sort()) {
      const text = fs.readFileSync(path.join(dir, file), "utf8");
      const name = metaName(text);
      if (!name) throw new RunError(`workflows/${file} has no meta.name`);
      args.push("--allow-tools", `Workflow(${plugin}:${name})`);
    }
  }
  return args;
}

// --allow-tools applies to every case of an invocation, and a case that leaves out Write or Edit must not get them. So cases are grouped by their set of tools outside the read-only set. One group runs as one invocation, with the user's glob or none. Several groups run one invocation per case, because --case takes one glob, each with its own grants. An invocation's cost cap is the plugin's cap times its share of the selected cases, so the plugin's cap holds.
function planRuns(target, plugin, caseGlob) {
  const all = caseDirs(path.join(target, "evals")).map(caseOf);
  const picked = caseGlob ? all.filter((c) => globMatches(caseGlob, c.name)) : all;
  const groups = new Set(picked.map((c) => c.tools.join("\n")));
  const cap = CAPS[plugin];
  if (groups.size <= 1) {
    const tools = picked.length ? picked[0].tools : [];
    return [{ caseGlob, tools, cap: String(cap), label: caseGlob || "all cases" }];
  }
  return picked.map((c) => ({
    caseGlob: c.name,
    tools: c.tools,
    cap: String(Math.floor((cap * 10000) / picked.length) / 10000),
    label: c.name,
  }));
}

function claudeArgs({ target, plugin, caseGlob, tools, cap }) {
  return [
    "plugin",
    "eval",
    target,
    "--runs",
    "3",
    "--ablation",
    "none",
    "--scaffold",
    "--trust-plugin",
    "--no-publish",
    "--model",
    MODEL,
    "--judge-model",
    JUDGE_MODEL,
    "--max-cost-usd",
    cap,
    ...(caseGlob ? ["--case", caseGlob] : []),
    ...workflowGrants(target, plugin),
    ...tools.flatMap((tool) => ["--allow-tools", tool]),
  ];
}

function exportOld(root, plugin, env) {
  const ref = `refs/old/${plugin}`;
  if (!fs.existsSync(path.join(root, "plugins", plugin, "evals"))) {
    throw new RunError(`plugins/${plugin}/evals does not exist`);
  }
  const has = spawnSync("git", ["show-ref", "--verify", "--quiet", ref], {
    cwd: root,
    env,
  });
  if (has.status !== 0)
    throw new RunError(`${ref} is missing, run node scripts/old-refs.js`);
  const tmp = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "evals-old-")),
  );
  try {
    const archive = spawnSync("git", ["archive", ref], {
      cwd: root,
      env,
      maxBuffer: 1 << 30,
    });
    if (archive.status !== 0) throw new RunError(`git archive ${ref} failed`);
    // -f - keeps TAPE, which tar reads as the default archive, from replacing stdin.
    const untar = spawnSync("tar", ["-x", "-f", "-", "-C", tmp], {
      input: archive.stdout,
      env,
    });
    if (untar.status !== 0) throw new RunError(`tar extract of ${ref} failed`);
    const src = path.join(root, "plugins", plugin, "evals");
    // The old tree may hold its own evals/, and a copy over it would keep cases the plugin no longer has.
    fs.rmSync(path.join(tmp, "evals"), { recursive: true, force: true });
    fs.cpSync(src, path.join(tmp, "evals"), {
      recursive: true,
      filter: (p) => {
        const rel = path.relative(src, p);
        return rel !== "results" && rel !== "RESULTS.md";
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
  const body = `${rows.join("\n")}\n`;
  const existing = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  if (existing.trim() === "") {
    fs.writeFileSync(file, `${HEADER}\n${body}`);
    return;
  }
  fs.appendFileSync(file, `${existing.endsWith("\n") ? "" : "\n"}${body}`);
}

// Returns { code, lines }; the CLI prints the lines.
function run({ root, argv, env = process.env }) {
  const lines = [];
  let tmp = null;
  let keep = false;
  try {
    const opts = parseArgs(argv);
    if (!opts.plugin || !Object.hasOwn(CAPS, opts.plugin)) {
      throw new RunError(
        `unknown plugin, valid names: ${Object.keys(CAPS).join(", ")}`,
      );
    }
    const plugin = opts.plugin;
    const pluginDir = path.join(root, "plugins", plugin);
    if (!fs.existsSync(pluginDir))
      throw new RunError(`plugins/${plugin} does not exist`);

    let target = pluginDir;
    if (opts.old) {
      tmp = exportOld(root, plugin, env);
      target = tmp;
    }

    // One `claude plugin eval` invocation of the plan; returns its rows and partial-run notes, or throws a RunError.
    const runOne = (plan) => {
      const notes = [];
      const before = new Set(resultDirs(target));
      const beforeAny = new Set(resultDirs(target, { aggregate: false }));
      const spawned = spawnSync(
        "claude",
        claudeArgs({ target, plugin, ...plan }),
        {
          env,
          stdio: ["ignore", "ignore", "pipe"],
          encoding: "utf8",
          // The default 1 MB buffer kills a paid run on a long stderr.
          maxBuffer: 1 << 30,
        },
      );
      if (opts.old) {
        try {
          const folders = resultDirs(target, { aggregate: false })
            .filter((d) => !beforeAny.has(d))
            .sort();
          copyOldResults(target, pluginDir, folders);
        } catch (err) {
          keep = true;
          throw new RunError(
            `could not copy the eval results, they stay in ${tmp}: ${String(err.message).replace(/\s*\n\s*/g, " ")}`,
          );
        }
      }
      const added = resultDirs(target)
        .filter((d) => !before.has(d))
        .sort();
      if (!added.length) {
        const stderrLast = String(spawned.stderr || "")
          .split("\n")
          .map((l) => l.trim())
          .filter(Boolean)
          .pop();
        const cause = (spawned.error && spawned.error.message) || stderrLast;
        throw new RunError(
          `the eval run left no new aggregate-result.json${cause ? `: ${cause}` : ""}`,
        );
      }

      const resultFile = path.join(
        target,
        "evals",
        "results",
        added[added.length - 1],
        "aggregate-result.json",
      );
      let aggregate;
      try {
        aggregate = JSON.parse(fs.readFileSync(resultFile, "utf8"));
      } catch (err) {
        throw new RunError(
          `aggregate-result.json is not valid JSON: ${err.message}`,
        );
      }
      const isObject = (v) =>
        v !== null && typeof v === "object" && !Array.isArray(v);
      if (
        !isObject(aggregate) ||
        !Array.isArray(aggregate.cases) ||
        !aggregate.cases.every(isObject)
      ) {
        throw new RunError(
          "aggregate-result.json does not hold a cases array of objects",
        );
      }
      const arm = opts.old ? "old" : "new";
      const unnamed = aggregate.cases.findIndex(
        (c) => typeof c.name !== "string",
      );
      if (unnamed !== -1) {
        throw new RunError(
          `aggregate-result.json case ${unnamed + 1} has no string name`,
        );
      }
      const rows = aggregate.cases.map((c) => {
        const score = isObject(c.aggregates) ? c.aggregates.score : undefined;
        const text =
          typeof score === "number" && Number.isFinite(score)
            ? score.toFixed(2)
            : "n/a";
        return `| ${c.name.replace(/\s+/g, " ").trim().replaceAll("|", "\\|")} | ${text} | ${arm} | ${MODEL} | ${JUDGE_MODEL} |`;
      });
      if (!rows.length) throw new RunError("aggregate-result.json has no cases");
      // A killed claude can leave rows behind, and a run that ended that way is not a complete one.
      if (spawned.error || spawned.signal) {
        notes.push(
          `partial run: claude ended by ${spawned.signal || spawned.error.message}`,
        );
      }
      if (aggregate.partial === true) {
        const reason = aggregate.partialReason;
        const given = typeof reason === "string" && reason.trim() !== "";
        notes.push(`partial run: ${given ? reason : "no reason given"}`);
      }
      return { rows, notes };
    };

    const rows = [];
    const failures = [];
    for (const plan of planRuns(target, plugin, opts.caseGlob)) {
      try {
        const out = runOne(plan);
        rows.push(...out.rows);
        lines.push(...out.notes);
      } catch (err) {
        if (!(err instanceof RunError)) throw err;
        failures.push(err.message);
      }
    }
    // Paid rows are kept when a later invocation fails; a run with no row at all is the error.
    if (!rows.length) throw new RunError(failures[0]);
    appendRows(path.join(pluginDir, "evals", "RESULTS.md"), rows);
    for (const failure of failures) lines.push(`partial run: ${failure}`);
    return { code: 0, lines };
  } catch (err) {
    if (!(err instanceof RunError)) throw err;
    lines.push(err.message);
    return { code: 1, lines };
  } finally {
    if (tmp && !keep) fs.rmSync(tmp, { recursive: true, force: true });
  }
}

if (require.main === module) {
  const { code, lines } = run({
    root: path.resolve(__dirname, ".."),
    argv: process.argv.slice(2),
  });
  for (const line of lines) process.stdout.write(`${line}\n`);
  process.exitCode = code;
}

module.exports = { run, CAPS };
