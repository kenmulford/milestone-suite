"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const TRIAGE = path.resolve(__dirname, "..", "agents", "triage-reviewer.md");
const read = () => fs.readFileSync(TRIAGE, "utf8").replaceAll("\r\n", "\n");

// The text of one `## ` section, so a rule is asserted in the section that owns it.
function section(text, heading) {
  const start = text.indexOf(`\n## ${heading}\n`);
  assert.ok(start >= 0, `section ${heading} exists`);
  const next = text.indexOf("\n## ", start + 1);
  return text.slice(start, next < 0 ? undefined : next);
}

test("a hand-check criterion, one whose actor is a person and not the build, is neither a blocker nor an advisory", () => {
  const check = section(read(), "What you check");
  assert.ok(
    check.includes("A hand-check criterion, one whose actor is a person and not the build, is neither a blocker nor an advisory, because it does not hold the build."),
  );
});

test("an app-run criterion is buildable for its code, and its run alone is neither a blocker nor an advisory", () => {
  const check = section(read(), "What you check");
  assert.ok(
    check.includes("A criterion that needs the app launched or run on a device or simulator, beyond the commands the gates run, is buildable for the code it needs and a hand check for its run, so the run alone is neither a blocker nor an advisory, because only the run is left for a person."),
  );
});

test("a comment whose first line is ## Hand checks is not judged, because it gates nothing", () => {
  const text = read();
  const clause = "A comment whose first line is `## Hand checks` is not judged, because it gates nothing.";
  assert.equal(text.split(clause).length - 1, 1);
  assert.ok(section(text, "The brief").includes(`- ${clause}`));
});

test("a ui or bug issue with no Platform source line is a not-buildable blocker", () => {
  const text = section(read(), "Platform source");
  for (const clause of [
    "a label on the `Labels:` line of `<run folder>/issue-<n>.md` is `ui` or `bug`, matched without regard to case",
    "A `Platform source:` line starts with `Platform source:` after leading whitespace and at most one `- ` bullet, and lies outside a code fence",
    "An issue with no such line is a blocker of type `not-buildable`, because a hand-filed issue skips the checker.",
  ]) {
    assert.ok(text.includes(clause), clause);
  }
});

test("an empty value or a bare none found is the same blocker, and any other value raises no gap", () => {
  const text = section(read(), "Platform source");
  assert.ok(
    text.includes(
      "An empty value or a bare `none found:` is the same blocker, and `none found: <what was searched>` or any other value raises no gap.",
    ),
  );
});

test("an issue labelled neither ui nor bug is never blocked for a missing Platform source line", () => {
  const text = section(read(), "Platform source");
  assert.ok(text.includes("and is skipped otherwise, so an issue with neither label is never blocked for a missing line."));
});

test("each cited design file is read before the five criteria, at a repo-root-relative path", () => {
  const text = read();
  const cited = section(text, "Cited design files");
  assert.ok(
    cited.includes(
      "Before you assess the five criteria, read each design file the issue cites under `Config pointers:`, which is `<path>/spec.md#<Heading>` or `<path>/screens/<screen>.html (<anchor>)`, with `<path>` the design set's repo-relative folder, each read at the path the cite gives, relative to the repo root.",
    ),
  );
  assert.ok(text.indexOf("## Cited design files") < text.indexOf("## What you check"));
});

test("a cited design file outranks the reviewer's preference, so a difference is no gap", () => {
  const cited = section(read(), "Cited design files");
  assert.ok(
    cited.includes(
      "The cited design files outrank your own preference for layout and words, so a difference between them and your preference is no gap.",
    ),
  );
});

test("a cited design file or heading that does not exist is a not-buildable blocker", () => {
  const cited = section(read(), "Cited design files");
  assert.ok(
    cited.includes(
      "A cited file that is not there, a `spec.md` that has no such heading, or a screen file with no line holding the anchor text, is a blocker of type `not-buildable`, because the requirement rests on something that does not exist.",
    ),
  );
});

test("an issue that cites no design file triggers no read and no entry", () => {
  const cited = section(read(), "Cited design files");
  assert.ok(cited.includes("An issue that cites no design file triggers no read and no entry."));
});

test("text quoted from a design set outside the repo is recorded text and no path outside the repo root is opened", () => {
  const cited = section(read(), "Cited design files");
  assert.ok(
    cited.includes(
      "Text quoted from a design set outside the repo is recorded text, read as written, and you open no path outside the repo root.",
    ),
  );
});
