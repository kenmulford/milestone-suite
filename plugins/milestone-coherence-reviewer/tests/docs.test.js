"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { skillLines } = require("../../../tests/helpers/skill-lines.js");

const NAME = "milestone-coherence-reviewer";
const PLUGIN = path.resolve(__dirname, "..");
const ROOT = path.resolve(PLUGIN, "..", "..");
const read = (...parts) => fs.readFileSync(path.join(...parts), "utf8");
const readme = () => read(PLUGIN, "README.md");
const changelog = () => read(PLUGIN, "CHANGELOG.md");
const skill = skillLines(path.join(PLUGIN, "skills", "review", "SKILL.md"), {
  parts: { Route: "route.md", Propose: "propose.md" },
}).text;

// The README quotes printed lines, so each is read back from SKILL.md and the two cannot drift.
function skillLine(start) {
  const line = skill()
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l.startsWith(`\`${start}`) && l.endsWith("`"));
  assert.ok(line, `SKILL.md holds no line starting ${start}`);
  return line.slice(1, -1);
}

// The section runs from its `## ` heading to the next one or the end of the file.
function liveCheckSection() {
  const text = read(ROOT, "docs", "live-check.md");
  const start = text.indexOf(`\n## ${NAME}\n`);
  assert.ok(start >= 0, `live-check.md has no ## ${NAME} heading`);
  const body = text.slice(start + 1);
  const next = body.indexOf("\n## ", 1);
  return next < 0 ? body : body.slice(0, next);
}

test("README documents review with its argument forms and the scopes they resolve to", () => {
  const text = readme();
  assert.ok(text.includes("`/milestone-coherence-reviewer:review`"));
  assert.ok(text.includes("[branch | #pr | range | app [pattern]]"));
  for (const form of [
    "`<integrationBranch>...HEAD`",
    "`#<n>`",
    "pull request URL",
    "`<base>..<head>`",
    "`<base>...<head>`",
    "`app [pattern]`",
  ]) {
    assert.ok(text.includes(form), `README names no ${form}`);
  }
});

test("README says no argument reviews <integrationBranch>...HEAD", () => {
  assert.ok(
    readme().includes("| No argument | `<integrationBranch>...HEAD` |"),
  );
});

test("README states the off switch and that a disabled plugin starts no run", () => {
  const text = readme();
  assert.ok(
    text.includes(
      "claude plugin disable milestone-coherence-reviewer@milestone-suite --scope project",
    ),
  );
  assert.ok(text.includes("A disabled plugin starts no run."));
});

test("README quotes the two one-line stops exactly as SKILL.md prints them", () => {
  const text = readme();
  const noForm = skillLine("🔴 Argument not recognized");
  assert.ok(text.includes(noForm), `README lacks ${noForm}`);
  const missing = skillLine(
    "🔴 <root>/.milestone-config/driver.json <problem>",
  ).replace("<problem>", "is missing");
  assert.ok(text.includes(missing), `README lacks ${missing}`);
  assert.ok(missing.includes("/milestone-bootstrapper:plan"));
});

test("README says a second review of an unchanged head prints the write-up and runs no agent", () => {
  assert.ok(
    readme().includes(
      "A second `review` of an unchanged head prints the existing write-up and runs no agent.",
    ),
  );
  assert.ok(
    skill().includes("end with no agent run, no save and nothing filed"),
  );
});

test("README quotes the filing and proposal lines exactly as SKILL.md prints them", () => {
  const text = readme();
  for (const line of [
    "- Filed: <symbol>: <url>",
    "- Not filed: <symbol>: no remote",
    "- Not opened: <heading>: <reason>",
    "- Merged: <url>",
  ]) {
    assert.ok(skill().includes(`\`${line}\``), `SKILL.md prints no ${line}`);
    assert.ok(text.includes(`\`${line}\``), `README lacks ${line}`);
  }
  for (const start of [
    "🔴 <url> is open:",
    "🔴 <root> is still on chore/propose-",
    "🔴 <root> has files of <proposal base> in the working tree:",
    "🔴 chore/propose-<unit> has no open pull request:",
  ]) {
    const line = skillLine(start);
    assert.ok(text.includes(line), `README lacks ${line}`);
  }
});

test("README holds its sections in order", () => {
  const headings = readme()
    .split("\n")
    .filter((l) => l.startsWith("## "));
  assert.deepEqual(headings, [
    "## Skills",
    "## Scopes",
    "## What it needs",
    "## The write-up",
    "## Filing",
    "## Proposals",
    "## Off switch",
  ]);
});

test("CHANGELOG names the replaced skill and every removed part", () => {
  const text = changelog();
  for (const name of [
    "sweep [pattern]",
    "review app [pattern]",
    "coherenceReviewAgent",
    "resolve-config",
    "memory-mirror",
    "size budgets",
    "citation checkers",
    "old `docs/` folder",
    "Codex layer",
  ]) {
    assert.ok(text.includes(name), `CHANGELOG names no ${name}`);
  }
});

test("live-check section names the three reviews, each in a throwaway repo", () => {
  const section = liveCheckSection();
  assert.ok(
    section.includes(`claude --plugin-dir <clone>/plugins/${NAME}`),
    "no session start line",
  );
  assert.ok(section.includes("`/milestone-coherence-reviewer:review`"));
  assert.ok(section.includes("`/milestone-coherence-reviewer:review app`"));
  assert.match(section, /merged pull request/);
  assert.match(section, /gh repo create \S+ --public --source \. --push/);
  assert.ok(section.includes("Delete the throwaway repo."));
  assert.ok(section.includes("`- Not filed: <symbol>: no remote`"));
  assert.ok(section.includes("`- Filed: <symbol>: <url>`"));
});

test("every seed command of the live-check section runs the plugin's scaffold.js on a case folder that exists", () => {
  const section = liveCheckSection();
  const LIVE = "plugins/milestone-coherence-reviewer/tests/fixtures/live-check";
  const commands = [
    ...section.matchAll(
      /`node <clone>\/(\S+) <clone>\/(\S+?)(?: (\S+))?`/g,
    ),
  ];
  assert.ok(commands.length >= 2, "the section names fewer than two seed commands");
  for (const [, script, caseDir] of commands) {
    assert.equal(script, `${LIVE}/scaffold.js`);
    assert.ok(caseDir.startsWith(`${LIVE}/`), caseDir);
    assert.ok(
      fs.existsSync(path.join(ROOT, caseDir, "project")),
      `${caseDir}/project does not exist`,
    );
  }
  assert.ok(
    section.includes(
      `\`node <clone>/${LIVE}/scaffold.js <clone>/${LIVE}/sibling-divergence feature/refunds-report\``,
    ),
  );
  assert.ok(!section.includes("/evals/"), "the section names an evals/ path");
});

test("the plugin holds none of the files the old plugin had and this one does not carry over", () => {
  for (const rel of [
    "skills/sweep",
    "skills/runtime-codex.md",
    ".codex-plugin",
    "BRIEF.md",
    "docs",
    "scripts/resolve-config.sh",
    "scripts/resolve-config.ps1",
    "scripts/memory-mirror.sh",
    "scripts/memory-mirror.ps1",
    "scripts/check-size-budgets.sh",
    "scripts/check-version-citation.sh",
    "scripts/check-script-invocations.sh",
    "scripts/check-codex-manifest.sh",
    "sweep-progress.json",
  ]) {
    assert.equal(fs.existsSync(path.join(PLUGIN, rel)), false, `${rel} exists`);
  }
});

test("README states the pull request forms, the gh need and what happens without it", () => {
  const text = readme();
  assert.ok(text.includes("| `<n>`, `#<n>` or a pull request URL |"));
  assert.ok(
    text.includes("An open or closed one is reviewed against its base branch"),
  );
  assert.ok(
    text.includes(
      "A pull request argument, the filing and the proposal pull request need `gh` signed in.",
    ),
  );
  const prStop = skillLine("🔴 PR <n> cannot be reviewed");
  assert.ok(text.includes(prStop), `README lacks ${prStop}`);
});

test("README states when a proposal is made, merged, kept local and left open", () => {
  const text = readme();
  assert.ok(text.includes("three agreeing sites"));
  assert.ok(
    read(PLUGIN, "agents", "coherence-reviewer.md").includes(
      "three agreeing sites",
    ),
  );
  const merge =
    "or the repo requires no check or reports none, `review` squash-merges it";
  assert.ok(text.includes(merge));
  assert.ok(skill().includes("no required checks reported"));
  assert.ok(
    changelog().includes("or the repo requires no check or reports none"),
  );
  assert.ok(
    text.includes(
      "the commit stays on the local branch `chore/propose-<unit>`",
    ),
  );
  assert.ok(
    text.includes(
      "A required check that fails or is not finished after 10 minutes, and a denied merge, leave the pull request open.",
    ),
  );
  assert.ok(skill().includes("600000 ms"));
});

test("the live check names the title of the issue a merged pull request files, trivial drift included, and the changelog says open, closed or merged", () => {
  assert.ok(
    liveCheckSection().includes(
      "an issue titled `Coherence: <symbol>`, or `Coherence: trivial drift in pr-1` when its size is `drift-trivial`",
    ),
  );
  assert.ok(changelog().includes("(open, closed or merged)"));
});

test("the README states what the added guards show: a stale local branch, an ignored file and a merge state still unknown", () => {
  const text = readme();
  for (const words of [
    "A local `integrationBranch` that is behind `origin/<integrationBranch>` is replaced by the remote one.",
    "the base tracks a file where the working tree holds an ignored file of that name",
    "A merge that GitHub still reports as `UNKNOWN` after six reads counts as denied and leaves the pull request open.",
  ]) {
    assert.ok(text.includes(words), words);
  }
});

test("a pull request review's write-up is the pr-1 unit in the live check", () => {
  assert.ok(liveCheckSection().includes("starts `# Coherence: pr-1`"));
});
