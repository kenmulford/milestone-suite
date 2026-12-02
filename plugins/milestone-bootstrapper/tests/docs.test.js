"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const {
  readText,
  sectionOf,
} = require("../../../tests/helpers/skill-lines.js");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const LIVE = "plugins/milestone-bootstrapper/tests/fixtures/live-check";
const CASES = [
  "fresh-repo-apply",
  "apply-without-plan",
  "rerun-keeps-keys",
  "filled-doc-propose-only",
];

const liveSection = () =>
  sectionOf(
    readText(path.join(ROOT, "docs", "live-check.md")),
    "milestone-bootstrapper",
  );
const stepOf = (section, n) => {
  const line = section.split("\n").find((l) => l.startsWith(`${n}. `));
  assert.ok(line, `missing: step ${n}`);
  return line;
};

test("the bootstrapper live-check seed command names scaffold.js and steps 1 to 4 each seed from a case folder that exists", () => {
  const section = liveSection();
  assert.ok(
    fs.existsSync(path.join(ROOT, LIVE, "scaffold.js")),
    `missing: ${LIVE}/scaffold.js`,
  );
  assert.ok(
    section.includes(
      `\`node <clone>/${LIVE}/scaffold.js <clone>/${LIVE}/<case>/project\``,
    ),
    "missing: the seed command of steps 1 to 4",
  );
  CASES.forEach((name, i) => {
    const step = stepOf(section, i + 1);
    assert.ok(
      step.startsWith(`${i + 1}. \`${name}\`: `),
      `wrong: step ${i + 1} is not ${name}`,
    );
    assert.ok(
      step.includes(`seeded from \`${LIVE}/${name}/project/\``),
      `wrong: step ${i + 1} seeds from another folder`,
    );
    assert.ok(
      fs.statSync(path.join(ROOT, LIVE, name, "project")).isDirectory(),
      `missing: ${LIVE}/${name}/project`,
    );
  });
  assert.ok(
    !section.includes("/evals/"),
    "wrong: the section names an evals/ path",
  );
});

test("bootstrapper live-check step 5 runs scaffold.js on a case's project folder that exists", () => {
  const step = stepOf(liveSection(), 5);
  const command = /`node <clone>\/(\S+) <clone>\/(\S+)`/.exec(step);
  assert.ok(command, "missing: the node command of step 5");
  assert.equal(command[1], `${LIVE}/scaffold.js`);
  assert.ok(
    command[2].startsWith(`${LIVE}/`) && command[2].endsWith("/project"),
    command[2],
  );
  assert.ok(
    fs.statSync(path.join(ROOT, command[2])).isDirectory(),
    `missing: ${command[2]}`,
  );
});
