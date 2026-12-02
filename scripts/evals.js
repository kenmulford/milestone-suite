#!/usr/bin/env node
"use strict";

// Runs `claude plugin eval` for one plugin with fixed flags and cost caps, then appends
// one row per case to the plugin's evals/RESULTS.md. Eval scores block nothing, so the
// exit code is 0 when rows were written and 1 otherwise, whatever `claude` returned.
const fs = require("node:fs");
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
  const opts = { plugin: null, caseGlob: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--case") {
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

// Folders under evals/results/ that hold an aggregate-result.json.
function resultDirs(pluginDir) {
  const dir = path.join(pluginDir, "evals", "results");
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter(
      (e) =>
        e.isDirectory() &&
        fs.existsSync(path.join(dir, e.name, "aggregate-result.json")),
    )
    .map((e) => e.name);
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
function workflowGrants(pluginDir, plugin) {
  const args = [];
  const dir = path.join(pluginDir, "workflows");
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
function planRuns(pluginDir, plugin, caseGlob) {
  const all = caseDirs(path.join(pluginDir, "evals")).map(caseOf);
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

function claudeArgs({ pluginDir, plugin, caseGlob, tools, cap }) {
  return [
    "plugin",
    "eval",
    pluginDir,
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
    ...workflowGrants(pluginDir, plugin),
    ...tools.flatMap((tool) => ["--allow-tools", tool]),
  ];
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

    // One `claude plugin eval` invocation of the plan; returns its rows and partial-run notes, or throws a RunError.
    const runOne = (plan) => {
      const notes = [];
      const before = new Set(resultDirs(pluginDir));
      const spawned = spawnSync(
        "claude",
        claudeArgs({ pluginDir, plugin, ...plan }),
        {
          env,
          stdio: ["ignore", "ignore", "pipe"],
          encoding: "utf8",
          // The default 1 MB buffer kills a paid run on a long stderr.
          maxBuffer: 1 << 30,
        },
      );
      const added = resultDirs(pluginDir)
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
        pluginDir,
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
        return `| ${c.name.replace(/\s+/g, " ").trim().replaceAll("|", "\\|")} | ${text} | new | ${MODEL} | ${JUDGE_MODEL} |`;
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
    for (const plan of planRuns(pluginDir, plugin, opts.caseGlob)) {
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
