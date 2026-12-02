"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { commitFile } = require("../../../tests/helpers/repo.js");
const { spansOf } = require("../../../tests/helpers/skill-lines.js");
const { parse, render } = require("../contracts/md-epic-order.js");
const { ProbeError, PR_LIMIT } = require("../scripts/engine/state.js");
const { support, API, POSIX, issue, labels } = require("./engine/support.js");

const PLUGIN = path.resolve(__dirname, "..");
const EPIC = path.join(PLUGIN, "scripts", "engine", "epic.js");
const epic = () => require(EPIC);
const RED = "\u{1F534}";
const { readText: read, sectionOf, ascending } = require("../../../tests/helpers/skill-lines.js");
const { readRows } = require("./rows.js");
const S = support();

// ---- the 20 carried rows

const CARRIED = path.join(PLUGIN, "tests", "data", "parse-md-epic-order.cases.tsv");
const CHANGED = ["happy_path", "blank_line_tolerance", "number_zero_valid", "title_embeds_lone_cr", "empty_block", "empty_block_blanks_only"];

// Each two-character `\n` and `\r` of the body column is a line feed and a carriage return. The old outcome is the exit status and the `number` lines of the stdout column, whose own line ends and tabs are written as two characters.
function carriedRows() {
  return readRows(CARRIED)
    .map((cols) => {
      const [name, body, stdout, , exit] = cols;
      return {
        name,
        body: body.replaceAll("\\n", "\n").replaceAll("\\r", "\r"),
        oldExit: Number(exit),
        oldNumbers: stdout.split("\\n").filter((l) => l.startsWith("number\\t")).map((l) => Number(l.slice("number\\t".length))),
      };
    });
}

function outcome(body) {
  try {
    return { exit: 0, numbers: parse(body) };
  } catch {
    return { exit: 1, numbers: [] };
  }
}

test("the 20 carried rows keep the old outcome on 14 and fail on the six whose expectation changed", () => {
  const rows = carriedRows();
  assert.equal(rows.length, 20);
  assert.deepEqual(CHANGED.filter((name) => !rows.some((r) => r.name === name)), []);
  for (const row of rows) {
    const now = outcome(row.body);
    if (CHANGED.includes(row.name)) {
      assert.equal(row.oldExit, 0, `${row.name} passed in the old parser`);
      assert.equal(now.exit, 1, `${row.name} is a failure now`);
    } else {
      assert.deepEqual(now, { exit: row.oldExit, numbers: row.oldNumbers }, row.name);
    }
  }
  assert.equal(rows.filter((r) => !CHANGED.includes(r.name)).length, 14);
});

test("parse of a rendered list returns the same list", () => {
  assert.deepEqual(parse(render([25, 26, 31])), [25, 26, 31]);
});

test("parse refuses a repeated number, so a list holds each milestone once", () => {
  assert.throws(() => parse(render([25, 26]).replace("number: 26", "number: 25")), /repeated number 25/);
});

// ---- engine.js epic, in process, with the two reads faked

const AT = "2026-01-01T00:00:00Z";
const itemOf = (names = ["md-epic"], extra = {}) => ({ number: 40, user: { login: "ken" }, created_at: AT, labels: names.map((name) => ({ name })), ...extra });
// A view is the REST item plus the body of the facts read.
const view = (body, names = ["md-epic"]) => ({ view: true, body, item: itemOf(names) });
const BLOCK = (...lines) => `Intro text.\n\n\`\`\`md-epic-order\n${lines.join("\n")}\n\`\`\`\n`;
const RT = path.join(path.sep, "runtime", "driver");
const FILE = path.join(RT, "epic-40.md");
const ITEM_CALL = ["api", `${API}issues/40`];

// The fake answers as ghJson does: a value that fails the check is a failed probe.
function fakeGh(answer) {
  const calls = [];
  const gh = (args, check, probe) => {
    calls.push(args);
    if (answer instanceof Error) throw answer;
    if (!check(answer)) throw new ProbeError(probe, "the output is not the expected shape");
    return answer;
  };
  return { gh, calls };
}
function run(answer, args = ["40"], deps = {}) {
  const fake = fakeGh(answer && answer.view ? answer.item : answer);
  const seen = [];
  const examine = (repo, item) => (seen.push(item), { f: { body: answer && answer.body }, isOut: false, login: "ken" });
  const out = epic().run({ _: args, repo: "/repo" }, { gh: fake.gh, examine, runtimeDir: () => RT, ...deps });
  return { out, calls: fake.calls, seen };
}

test("a block that lists 25, 26 and 31 prints the numbers in order and the comment file, and the item read is one REST call whose item goes to the facts read", () => {
  const { out, calls, seen } = run(view(BLOCK("number: 25", "number: 26", "number: 31")));
  assert.deepEqual(out, { numbers: [25, 26, 31], file: FILE });
  assert.deepEqual(calls, [ITEM_CALL]);
  assert.deepEqual(seen, [itemOf()]);
});

test("the body reaches parse unchanged, line ends, control characters and outer white space included", () => {
  const body = `\n \t a\u{2028}b\r\n\`\`\`md-epic-order\r\nnumber: 7\r\n\`\`\`\r\n\u0007 tail \r\n\n `;
  const seen = [];
  const { out } = run(view(body), ["40"], { parse: (text) => (seen.push(text), [7]) });
  assert.deepEqual(seen, [body]);
  assert.deepEqual(out, { numbers: [7], file: FILE });
});

const REJECTED = {
  "a title line": [BLOCK("number: 1", "title: Contacts"), /title: Contacts/],
  "an empty block": [BLOCK(), /empty md-epic-order block/],
  "an unterminated fence": ["```md-epic-order\nnumber: 1\n", /unterminated md-epic-order fence/],
  "no block": ["Just prose.\n", /no md-epic-order block found/],
  "a repeated number": [BLOCK("number: 5", "number: 5"), /repeated number 5/],
};
for (const [name, [body, cause]] of Object.entries(REJECTED)) {
  test(`${name} prints a park with the first line of the message as the cause, and the comment file`, () => {
    const { out } = run(view(body));
    assert.deepEqual(Object.keys(out), ["park", "file"]);
    assert.match(out.park, cause);
    assert.equal(out.file, FILE);
  });
}

test("a parse that throws parks, with the first line of its message folded to one line", () => {
  const { out } = run(view("x"), ["40"], { parse: () => { throw new Error("bad\u0007one\r\nsecond\u{2028}here"); } });
  assert.deepEqual(out, { park: "bad one", file: FILE });
  const odd = run(view("x"), ["40"], { parse: () => { throw "plain text"; } }).out;
  assert.deepEqual(odd, { park: "plain text", file: FILE });
});

test("a cause is one line of at most 300 code points with no control character or line separator", () => {
  const { out } = run(view(`\`\`\`md-epic-order\nnumber: \u{2028}\u0007\r${"x".repeat(900)}\n\`\`\``));
  assert.ok(typeof out.park === "string" && out.park.length > 0);
  assert.ok([...out.park].length <= 300, String([...out.park].length));
  assert.ok(!/[\p{Cc}\u{2028}\u{2029}]/u.test(out.park), JSON.stringify(out.park));
  const long = run(view("x"), ["40"], { parse: () => { throw new Error(`🔴${"é".repeat(900)}`); } }).out;
  assert.equal([...long.park].length, 300);
});

test("a number 0 or a repeated number from a parser parks and is never a milestone to drive", () => {
  assert.deepEqual(run(view("x"), ["40"], { parse: () => [25, 0] }).out, { park: "milestone 0 does not exist", file: FILE });
  assert.deepEqual(run(view("x"), ["40"], { parse: () => [25, 26, 25] }).out, { park: "repeated number 25", file: FILE });
  assert.deepEqual(run(view(BLOCK("number: 0"))).out, { park: "milestone 0 does not exist", file: FILE });
});

test("a parser result that is not a list of integers is a stop, never a list", () => {
  for (const bad of [null, "25", [], [1.5], [-3], [Number.MAX_SAFE_INTEGER + 1], ["7"]]) {
    const { out } = run(view("x"), ["40"], { parse: () => bad });
    assert.deepEqual(Object.keys(out), ["stop"], JSON.stringify(bad));
  }
});

test("an item read that is not an issue of this number with a user, a date and labels is a failed read, and nothing after it runs", () => {
  const good = itemOf();
  const bad = [null, [], "text", {}, { ...good, number: 41 }, { ...good, number: "40" }, { ...good, labels: "md-epic" }, { ...good, labels: [{}] }, { ...good, created_at: undefined }, { ...good, created_at: 5 }, { ...good, user: "ken" }, { ...good, user: { login: 7 } }];
  for (const answer of bad) {
    let touched = false;
    const { out } = run(answer, ["40"], { examine: () => ((touched = true), { f: { body: "" }, isOut: false }), parse: () => ((touched = true), [1]), runtimeDir: () => ((touched = true), RT) });
    assert.deepEqual(Object.keys(out), ["stop"], JSON.stringify(answer));
    assert.match(out.stop, /not the expected shape/);
    assert.equal(touched, false, JSON.stringify(answer));
  }
  assert.deepEqual(run({ view: true, body: BLOCK("number: 1"), item: { ...good, user: null } }).out, { numbers: [1], file: FILE });
});

test("a failed read is a stop with the one line of the failure, and any other error is not caught here", () => {
  const { out } = run(new ProbeError("gh api issues/40", "gh: boom\nsecond"));
  assert.deepEqual(out, { stop: "gh api issues/40: gh: boom second" });
  assert.throws(() => run(new TypeError("other")), /other/);
});

test("a pull request number is a stop, and no label check, facts read, folder or parse follows", () => {
  let touched = false;
  const item = { ...itemOf(), pull_request: { url: "x" } };
  const { out } = run(item, ["40"], { examine: () => ((touched = true), {}), parse: () => ((touched = true), [1]), runtimeDir: () => ((touched = true), RT) });
  assert.deepEqual(out, { stop: "#40 is a pull request" });
  assert.equal(touched, false);
});

test("the label test ignores case and is otherwise exact: a body without md-epic makes no facts read, no folder and no parse", () => {
  for (const names of [[], ["md-epic "], ["md_epic"], ["epic"], ["md-epic-order"], ["xmd-epic"]]) {
    let touched = false;
    const deps = { examine: () => ((touched = true), { f: { body: "" }, isOut: false }), parse: () => ((touched = true), [1]), runtimeDir: () => ((touched = true), RT) };
    const { out } = run(view(BLOCK("number: 1"), names), ["40"], deps);
    assert.deepEqual(out, { stop: "#40 has no md-epic label" }, JSON.stringify(names));
    assert.equal(touched, false, JSON.stringify(names));
  }
  assert.deepEqual(run(view(BLOCK("number: 1"), ["bug", "md-epic"])).out, { numbers: [1], file: FILE });
});

test("GitHub label names are case-insensitive, so MD-Epic and MD-EPIC make a parent", () => {
  for (const name of ["MD-Epic", "MD-EPIC"]) {
    assert.deepEqual(run(view(BLOCK("number: 1"), ["bug", name])).out, { numbers: [1], file: FILE }, name);
  }
});

test("an outside parent is a stop that names the account, and no folder is made and nothing is parsed", () => {
  let touched = false;
  const deps = { examine: () => ({ f: { body: BLOCK("number: 1") }, isOut: true, login: "mallory" }), parse: () => ((touched = true), [1]), runtimeDir: () => ((touched = true), RT) };
  const { out } = run(view(BLOCK("number: 1")), ["40"], deps);
  assert.deepEqual(out, { stop: OUTSIDE("mallory") });
  assert.equal(touched, false);
});

test("a failed facts read is a stop with its error, before any folder or parse, and any other error is not caught here", () => {
  let touched = false;
  const deps = { examine: () => { throw new ProbeError("gh api graphql", "boom\nsecond"); }, parse: () => ((touched = true), [1]), runtimeDir: () => ((touched = true), RT) };
  assert.deepEqual(run(view(BLOCK("number: 1")), ["40"], deps).out, { stop: "gh api graphql: boom second" });
  assert.equal(touched, false);
  assert.throws(() => run(view("x"), ["40"], { examine: () => { throw new TypeError("other"); } }), /other/);
});

test("a runtime folder that runtimeDir refuses is a stop with its error folded to one line, for a list and for a rejected block", () => {
  const refuse = { runtimeDir: () => { throw new Error("/x/.runtime must be a real folder, not a link or a file\nsecond"); } };
  for (const body of [BLOCK("number: 1"), "no block here"]) {
    const { out } = run(view(body), ["40"], refuse);
    assert.deepEqual(out, { stop: "/x/.runtime must be a real folder, not a link or a file second" });
  }
});

test("an issue number that is not a positive safe integer without a leading zero, a missing one, an extra argument and an unknown flag are usage errors with no gh call", () => {
  const bad = [[], ["0"], ["01"], ["-1"], ["+1"], ["abc"], ["1.5"], ["1e3"], [" 1"], ["1 "], ["9007199254740993"], [""], ["1; rm"], ["40", "41"]];
  for (const args of bad) {
    const { out, calls } = run(view(BLOCK("number: 1")), args);
    assert.deepEqual(Object.keys(out), ["error"], JSON.stringify(args));
    assert.deepEqual(calls, []);
  }
  const flag = fakeGh(itemOf());
  assert.match(epic().run({ _: ["40"], repo: "/repo", zzz: true }, { gh: flag.gh }).error, /unknown flag --zzz/);
  assert.match(epic().run({ _: ["40"] }, { gh: flag.gh }).error, /--repo <dir> is required/);
  assert.deepEqual(flag.calls, []);
  assert.deepEqual(epic().BOOLEAN, []);
});

// ---- engine.js epic against a stub gh, with the real facts read and the real isOutside

const T1 = "2026-01-02T00:00:00Z";
const T2 = "2026-01-03T00:00:00Z";
const OUTSIDE = (login) => `#40 was opened or last changed by ${login}, who has no write access. Edit it or comment on it from an account with write access and run again.`;
const GOOD = BLOCK("number: 25", "number: 26", "number: 31");
const comment = (login, created_at, body = "A note.") => ({ user: login === null ? null : { login }, created_at, body });
const edited = (login, lastEditedAt, extra = {}) => ({ lastEditedAt, editor: { __typename: "User", login }, ...extra });
const failing = (match) => ({ match, stdout: "", status: 1, stderr: "gh: boom\nsecond\n" });
const COMMENTS = [`${API}issues/40/comments?per_page=100`, "--paginate", "--slurp"];
const EVENTS = [`${API}issues/40/events?per_page=100`, "--paginate", "--slurp"];

// `o`: item (REST fields), body (REST body), perms, comments, events, edit (the GraphQL fields), override (rows first in the table).
function ep(o = {}, args = ["epic", "40"], prep = () => {}, opts = {}) {
  const w = S.world();
  prep(w);
  const single = issue(40, { labels: labels("md-epic"), body: o.body ?? GOOD, ...(o.item ?? {}) });
  const rows = S.table({
    brief: true,
    single,
    perms: o.perms,
    comments: o.comments === undefined ? undefined : { 40: o.comments },
    events: o.events === undefined ? undefined : { 40: o.events },
    edit: o.edit === undefined ? undefined : { 40: o.edit },
    override: o.override,
  });
  const stub = S.mkStub(rows);
  const r = S.exec(w, [...args, "--repo", w.root], { stub, ...opts });
  return { r, stub, w };
}
const fileOf = (w) => path.join(fs.realpathSync(w.root), ".milestone-config", ".runtime", "driver", "epic-40.md");
const folderMade = (w) => fs.existsSync(path.join(w.root, ".milestone-config", ".runtime", "driver"));
const listed = (x) => {
  const line = S.parsed(x.r);
  assert.deepEqual(line, { numbers: [25, 26, 31], file: fileOf(x.w) });
};
const outside = (x, login) => {
  assert.equal(S.stopped(x.r, /^#40 was opened or last changed by /), OUTSIDE(login));
  assert.equal(folderMade(x.w), false, "no runtime folder");
};

test("an author with write access and no edit is not outside: one JSON line, exit 0, the list and the file", POSIX, () => {
  const x = ep({}, ["epic", "40"], () => {}, { spawn: true });
  assert.equal(x.r.status, 0, x.r.stderr);
  assert.equal(x.r.stdout, `${JSON.stringify({ numbers: [25, 26, 31], file: fileOf(x.w) })}\n`);
  assert.deepEqual(x.stub.argv()[0], ITEM_CALL);
});

test("an author without write access, with no edit, is outside", () => {
  outside(ep({ item: { user: { login: "mallory" } }, perms: { mallory: "read" } }), "mallory");
});

test("an outsider's edit after an insider's comment keeps the parent outside", () => {
  const x = ep({ item: { user: { login: "mallory" } }, perms: { mallory: "read" }, comments: [comment("ken", T1)], edit: edited("mallory", T2) });
  outside(x, "mallory");
});

test("an insider's edit of an outsider's parent releases it, and the body that is parsed is the one that edit left", () => {
  listed(ep({ item: { user: { login: "mallory" } }, perms: { mallory: "read" }, edit: edited("ken", T1) }));
});

test("an outsider's rename keeps the parent outside and names the renamer, even when the author has write access", () => {
  const x = ep({ perms: { mallory: "read" }, events: [{ event: "renamed", actor: { login: "mallory" }, created_at: T1 }] });
  outside(x, "mallory");
});

test("an insider's comment after the outsider's edit releases the parent", () => {
  listed(ep({ item: { user: { login: "mallory" } }, perms: { mallory: "read" }, edit: edited("mallory", T1), comments: [comment("ken", T2)] }));
});

test("a suite comment from an insider does not release the parent", () => {
  const opener = JSON.parse(read(path.join(PLUGIN, "contracts", "comments.json"))).openers.parked;
  outside(ep({ item: { user: { login: "mallory" } }, perms: { mallory: "read" }, comments: [comment("ken", T1, `${opener}x`)] }), "mallory");
});

test("an outsider's comment changes nothing: it neither releases an outside parent nor makes an inside one outside", () => {
  outside(ep({ item: { user: { login: "mallory" } }, perms: { mallory: "read", eve: "read" }, comments: [comment("eve", T1)] }), "mallory");
  listed(ep({ perms: { mallory: "read" }, comments: [comment("mallory", T1, "hello")] }));
});

test("a deleted account is outside and the stop names ghost", () => {
  outside(ep({ item: { user: null } }), "ghost");
});

test("a failed permission read counts as no access", () => {
  const x = ep({ item: { user: { login: "carol" } }, override: [failing(["api", `${API}collaborators/carol/permission`])] });
  outside(x, "carol");
});

test("a login with odd text is folded to one line in the stop", () => {
  const x = ep({ item: { user: { login: "evil\nlogin\u{2028}[x]" } } });
  assert.equal(S.stopped(x.r, /^#40 was opened or last changed by /), OUTSIDE("evil login [x]"));
  assert.equal(folderMade(x.w), false);
});

test("a pull request number is a stop after one read, and a parent without the label makes no facts read", () => {
  const pr = ep({ item: { pull_request: { url: "x" } } });
  assert.equal(S.stopped(pr.r, /is a pull request/), "#40 is a pull request");
  assert.deepEqual(pr.stub.argv(), [ITEM_CALL]);
  const plain = ep({ item: { labels: labels("bug") } });
  assert.equal(S.stopped(plain.r, /no md-epic label/), "#40 has no md-epic label");
  assert.deepEqual(plain.stub.argv(), [ITEM_CALL]);
  assert.equal(folderMade(plain.w), false);
});

test("engine.js epic takes a parent labeled MD-Epic and lists its milestones", () => {
  listed(ep({ item: { labels: labels("MD-Epic") } }));
});

test("the body that is parsed is the body of the GraphQL read, not the one of the item read", () => {
  const x = ep({ body: BLOCK("number: 99"), edit: { body: GOOD } });
  listed(x);
});

test("a failed read of the comments, the events or the GraphQL facts, or a GraphQL body that is null, is a stop with no folder", () => {
  const cases = [
    [{ override: [failing(["api", ...COMMENTS])] }, /gh api issues\/40\/comments/],
    [{ override: [failing(["api", ...EVENTS])] }, /gh api issues\/40\/events/],
    [{ override: [failing(["api", "graphql"])] }, /gh api graphql/],
    [{ edit: { body: null } }, /gh api graphql: the output is not the expected shape/],
    [{ edit: null }, /gh api graphql: the output is not the expected shape/],
  ];
  for (const [o, pattern] of cases) {
    const x = ep(o);
    assert.match(S.stopped(x.r, pattern), pattern);
    assert.equal(folderMade(x.w), false);
  }
});

test("a failed read of the item is exit 1 with a stop, and a rejected block still prints a park with the file", () => {
  const x = ep({ override: [failing(["api", `${API}issues/40`])] });
  S.stopped(x.r, /gh api issues\/40/);
  for (const [name, [body]] of Object.entries(REJECTED)) {
    const y = ep({ body });
    const line = S.parsed(y.r);
    assert.deepEqual(Object.keys(line), ["park", "file"], name);
    assert.equal(line.file, fileOf(y.w), name);
  }
});

test("engine.js epic makes the runtime folder with the .gitignore that runtimeDir writes", () => {
  const x = ep();
  listed(x);
  const runtime = path.join(fs.realpathSync(x.w.root), ".milestone-config", ".runtime");
  assert.ok(fs.statSync(path.join(runtime, "driver")).isDirectory());
  assert.equal(fs.readFileSync(path.join(runtime, ".gitignore"), "utf8"), "*\n");
});

test("engine.js epic ends in a stop, with no file, for a linked runtime folder and for a tracked one", POSIX, () => {
  const away = S.temp("epic-away-");
  const linked = ep({}, ["epic", "40"], (w) => {
    fs.mkdirSync(path.join(w.root, ".milestone-config"), { recursive: true });
    fs.symlinkSync(away, path.join(w.root, ".milestone-config", ".runtime"), "dir");
  });
  assert.match(S.stopped(linked.r, /link/), /link/);
  assert.deepEqual(fs.readdirSync(away), []);
  const tracked = ep({}, ["epic", "40"], (w) => commitFile(w.repo, ".milestone-config/.runtime/driver/old.md", "x\n"));
  assert.match(S.stopped(tracked.r, /tracked/), /tracked/);
});

test("engine.js epic exits 2 for a wrong argument and runs no gh call", () => {
  for (const args of [["epic"], ["epic", "0"], ["epic", "40", "41"], ["epic", "40", "--zzz"], ["epic", "abc"]]) {
    const x = ep({}, args);
    assert.equal(x.r.status, 2, `${args.join(" ")}: ${x.r.stdout}${x.r.stderr}`);
    assert.deepEqual(x.stub.argv(), []);
  }
});

// ---- the skills

const PLUGIN_SKILLS = path.join(PLUGIN, "skills");
const M = read(path.join(PLUGIN_SKILLS, "solve-milestone", "SKILL.md"));
const I = read(path.join(PLUGIN_SKILLS, "solve-issue", "SKILL.md"));
const itemIn = (text, n) => {
  const found = sectionOf(text, "Epic parents").split(/^(?=\d+\. )/m).find((p) => p.startsWith(`${n}. `));
  assert.ok(found, `item ${n}`);
  return found;
};
const has = (text, needles) => {
  for (const n of needles) assert.ok(text.includes(n), n);
};
const NOTICE = 'Milestone "<title>" belongs to epic #<n>. Run /milestone-driver:solve-issue <n> to build its milestones in order.';
const STOP_LINE = `${RED} Epic #<n> stopped: milestone <number> is not shipped, so no later milestone was driven.`;
const OPENER = JSON.parse(read(path.join(PLUGIN, "contracts", "comments.json"))).openers.parked;

test("each run skill holds its epic text: the notice in solve-milestone, the park opener in solve-issue, and the opener is the byte string of comments.json", () => {
  assert.equal(OPENER, `${RED} Parked - `);
  assert.ok(spansOf(sectionOf(M, "Epic children")).includes(NOTICE));
  assert.ok(sectionOf(I, "Epic parents").includes(`\`${OPENER}\``));
  assert.ok(M.includes(`\`${OPENER}\``));
});

test("solve-milestone looks for an epic parent after the argument resolves and before step 1, with the exact lines and a notice with no red marker", () => {
  const names = M.split("\n").filter((l) => l.startsWith("## "));
  assert.deepEqual(names.slice(names.indexOf("## Auto mode"), names.indexOf("## Values") + 1), ["## Auto mode", "## Epic children", "## Values"]);
  const section = sectionOf(M, "Epic children");
  assert.deepEqual(spansOf(section), [
    "gh issue list --milestone '<milestone>' --state all --limit 1000 --json number --jq 'map(.number) | min'",
    "gh api repos/{owner}/{repo}/issues/<first>/parent",
    NOTICE,
  ]);
  has(section, [
    "After the argument passes the usage and first title checks of Values, and before step 1",
    "`<milestone>` as typed, because `gh issue list --milestone` takes a number or an exact title",
    "each `'` as `'\\''`",
    "`<first>` matches `^[1-9][0-9]*$` or no command runs",
    "The text `null` means the milestone has no issue, and the run goes on with no second call",
    "A 404 answer is no parent",
    "`Epic parent lookup failed: <first line of its error>`",
    "and the run goes on, because the lookup is a notice and gates nothing",
    "hold a name equal to `md-epic`, compared ignoring case",
    "right after the title read of step 1, because `<title>` is read there",
    "no red marker",
    "does not wait",
    "no switch, so a call that `solve-issue` made for its epic prints it too",
  ]);
  assert.ok(!section.split("\n").some((l) => l.trimStart().startsWith(RED)));
});

const EPIC_LINES = [
  "gh issue view \"<n>\" --json labels --jq '.labels[].name'",
  'node "${CLAUDE_PLUGIN_ROOT}/scripts/read-config.js" --repo "<root>"',
  'node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.js" epic "<n>" --repo "<root>"',
  "gh api repos/{owner}/{repo}/milestones/<number>",
  "gh issue view \"<n>\" --json comments --jq '.comments[-1].body // \"\"'",
  'gh issue comment "<n>" --body-file "<file>"',
  'gh issue edit "<n>" --remove-label "needs decision"',
  `gh api "repos/{owner}/{repo}/issues?milestone=<number>&state=open&per_page=100" --paginate --jq '.[] | select(has("pull_request") | not) | {labels: [.labels[].name]}'`,
  `gh pr list --state merged --base "<integrationBranch>" --limit ${PR_LIMIT} --json headRefName,isCrossRepository --jq '[.[] | select(.isCrossRepository == false and (.headRefName == "milestone-<number>" or (.headRefName | startswith("milestone-<number>-"))))] | length'`,
];

test("solve-issue names the parent check in its opening paragraph and holds one epic section after the differences, with each command line in order", () => {
  const opening = I.slice(I.indexOf("# solve-issue"), I.indexOf("\n## "));
  has(opening, ["labeled `md-epic`", "before step 1", "`## Epic parents`"]);
  const names = I.split("\n").filter((l) => l.startsWith("## "));
  assert.ok(names.indexOf("## Epic parents") > names.indexOf("## Differences"));
  assert.deepEqual(spansOf(sectionOf(I, "Epic parents")), EPIC_LINES);
});

test("the epic path takes no lock, makes no branch, runs no table step, and reads a label, ignoring case, before it parses anything", () => {
  const s = sectionOf(I, "Epic parents");
  has(s, [
    "takes no run lock, makes no run branch and runs no table step for it, because each milestone it lists is a `solve-milestone` run that takes its own lock and branch",
    "It never builds, labels or branches the parent, except for the park label and comment of item 4",
    "runs no step 16 or 17",
    "A name equal to `md-epic`, compared ignoring case",
    "with its body never parsed",
    "A failed read is one red line holding its error, and the run ends",
    "reads the body itself and gives it unchanged to `parse` of `${CLAUDE_PLUGIN_ROOT}/contracts/md-epic-order.js`, because a body retyped by this session is not the body",
    "the body never enters a command line",
    "Exit 1 or 2 is one red line holding its text, with no label and no comment",
    "exit 3 is one red line holding its stderr line",
  ]);
  ascending(s, ["\n1. ", `\`${EPIC_LINES[0]}\``, "\n2. ", `\`${EPIC_LINES[1]}\``, `\`${EPIC_LINES[2]}\``, "\n3. ", `\`${EPIC_LINES[3]}\``, "\n4. ", `\`${EPIC_LINES[4]}\``, `\`${EPIC_LINES[5]}\``, "\n5. ", `\`${EPIC_LINES[6]}\``, "\n6. ", `\`${EPIC_LINES[7]}\``, `\`${EPIC_LINES[8]}\``]);
});

test("the epic line prints the comment file that runtimeDir checked with both results, an outside parent is an exit 1 with no label and no comment, and the skill names no path of its own", () => {
  const two = itemIn(I, 2);
  has(two, [
    '`{"numbers": [<number>, ...], "file": "<file>"}`',
    '`{"park": "<cause>", "file": "<file>"}`',
    "`<file>` is the absolute `epic-<n>.md` in the runtime folder that `runtimeDir` checked, and a folder it refuses is a `stop`",
    "an outside parent, whose text is not the owner's, is an exit 1 of the same kind",
  ]);
  ascending(two, ["Exit 1 or 2 is one red line holding its text, with no label and no comment", "an outside parent, whose text is not the owner's, is an exit 1 of the same kind", "Exit 0 prints one JSON line"]);
  const four = itemIn(I, 4);
  has(four, ["Then write `<file>` with the Write tool and name no other path, because only that folder was checked"]);
  assert.ok(!sectionOf(I, "Epic parents").includes(".runtime/driver"), "the epic path holds a path of its own");
});

test("a milestone entry is read before the first drive: only a 404 is an unknown milestone and parks, any other failure is one red line and parks nothing, and a title with a line break or control character stops with the second title line", () => {
  const three = itemIn(I, 3);
  has(three, [
    "Before the first drive",
    "Only a 404 answer, which `gh` marks with `(HTTP 404)` in its error, is an unknown milestone, and it parks the parent by item 4",
    "the cause `milestone <number> does not exist`",
    "Any other failure, another HTTP status or no answer at all, is one red line holding its error and parks nothing, because it says nothing about the list",
    "A `title` that holds a line break or a control character is the second title line of the red lines, ends this path before any drive and parks nothing, because it cannot stand in a command line",
    "No command runs with it",
  ]);
  assert.ok(!three.includes("non-2xx"));
});

test("a park adds the label, posts one comment that the repeat rule can skip, prints the parked line and sends one PushNotification", () => {
  const four = itemIn(I, 4);
  has(four, [
    "as item 1 of step 5 of `solve-milestone` does",
    "`openers.parked` and `tableHeaders.parked`",
    "the cause in the Reason cell, the milestone number or the failing line in the Evidence cell, and `Fix the md-epic-order block of #<n>` in the What unblocks it cell",
    "by the cell rule of `${CLAUDE_PLUGIN_ROOT}/skills/triage/SKILL.md`",
    "the same text after each line end is read as a line feed and the white space at the end of each text is trimmed",
    "posts nothing",
    "the parked line of the red lines, with the cause as `<question>` and `the parent stays parked until its md-epic-order block is fixed` as `<default>`",
    "call the PushNotification tool once with the number of this issue",
    "A call that fails is run once more, and a second failure is one line",
  ]);
  ascending(four, ["as item 1 of step 5", "`openers.parked`", `\`${EPIC_LINES[4]}\``, `\`${EPIC_LINES[5]}\``, "the parked line of the red lines", "PushNotification"]);
});

test("needs decision comes off the parent only after the block parses and every entry resolves, and a failed call is run once more", () => {
  const s = sectionOf(I, "Epic parents");
  const five = itemIn(I, 5);
  has(five, ["only when the labels read in item 1 hold `needs decision`, compared ignoring case", "A call that fails is run once more, and a second failure is one line", "before the first drive"]);
  ascending(s, ["\n3. ", "\n4. ", "\n5. ", "\n6. "]);
  assert.ok(s.indexOf("`needs decision` comes off") > s.indexOf("Before the first drive"));
});

test("the drive goes in listed order one milestone at a time, skips a milestone with no open issue, and never ends the turn at the Skill call or at the board of a driven run", () => {
  const six = itemIn(I, 6);
  has(six, [
    "one task item per listed milestone",
    "each listed milestone at most once",
    "`open_issues` of 0 is skipped with one line, `Epic #<n>: milestone <number> has no open issue, skipped.`",
    "Call the Skill tool with the skill `milestone-driver:solve-milestone` and the argument `<number>`, and wait for it",
    "The return of that call is not the end of the turn",
    "the path goes on in the same turn at the reads below",
    "The board of a driven run is printed, and it is the last message of that run only: the path goes on after it",
    "A driven run that waits for a background command ends its turn there and resumes at the end notice, which is its own wait and not its return",
  ]);
  ascending(six, ["`open_issues` of 0", "Call the Skill tool", "The return of that call", "The board of a driven run", "A driven run that waits", `\`${EPIC_LINES[7]}\``]);
});

test("the count of closed_issues before a drive is written into the task item of the milestone, and the shipped test reads it from there", () => {
  const six = itemIn(I, 6);
  has(six, [
    "writes `closed_issues` into the text of the milestone's task item as `closed before: <count>`, because a count held only in context is lost at compaction",
    "`closed_issues` rose over the `closed before` count in the text of its task item",
  ]);
  assert.ok(!six.includes("keeps `closed_issues`"));
  ascending(six, ["`closed before: <count>`", "Call the Skill tool", "over the `closed before` count"]);
});

test("after a compaction the rows of a driven run win over the milestone item, and the rows of an earlier drive are all marked", () => {
  const six = itemIn(I, 6);
  has(six, [
    "After compaction, while a task item of a driven `solve-milestone` run is open, the run goes on at the first open row item, and the epic path goes on at its first open milestone item only when no row item is open, because a drive that still runs would otherwise be started a second time",
    "Each drive makes its row items fresh and its step 17 marks every row, so the rows of an earlier drive are all marked",
    "A drive that ended with no step 17 leaves rows open, and the epic path marks them when the call returns",
  ]);
  ascending(six, ["After compaction", "Each drive makes its row items fresh", "Call the Skill tool"]);
  has(M, ["`solve-milestone` makes one task item per table row before step 1 and marks each as it ends", "After compaction the run goes on at its first open task item"]);
});

test("a milestone is shipped by the exact test, and a milestone that is not shipped stops the epic with one red line and no label or comment", () => {
  const six = itemIn(I, 6);
  has(six, [
    "no issue of it is open",
    "every open issue carries `needs decision`, `needs design` or `blocked`, compared ignoring case",
    "merged pull requests whose `isCrossRepository` is false, whose base is `<integrationBranch>` and whose `headRefName` equals `milestone-<number>` or starts with `milestone-<number>-`",
    "milestone 2 does not match `milestone-25-x`",
    "A cross-repository pull request is not counted",
    "or the count of item c is above 0",
    "A drive that ended in a stop is judged by the same test",
    "A milestone that merged with parked issues, ended on an empty range, or was merged earlier and has open issues that all park again is shipped",
    "the epic stop line of the red lines",
    "no label and no comment, because the next milestone can need its code",
    "no later milestone is driven",
  ]);
});

test("the epic stop line says only that the milestone is not shipped, is listed in the red lines of solve-milestone, and solve-issue adds no other red line", () => {
  const reds = spansOf(sectionOf(M, "Red lines")).filter((s) => s.startsWith(RED));
  assert.ok(reds.includes(STOP_LINE));
  assert.ok(!M.includes("ended with no merge and not every open issue is parked"));
  assert.deepEqual(spansOf(I).filter((s) => s.startsWith(RED)), [`${RED} Usage: /milestone-driver:solve-issue <n>`]);
});

test("both skills keep their text plain: no em dash, no first or second line of a command, and every epic command line in a code span of its own", () => {
  for (const text of [M, I]) {
    assert.ok(!text.includes("\u{2014}"));
    assert.ok(!/\b(first|second) line\b/.test(text.replaceAll("<first line of its error>", "")));
  }
  const body = sectionOf(I, "Epic parents");
  for (const line of body.split("\n")) assert.ok(!/^\s*(gh|node|git) /.test(line), `a command outside a code span: ${line}`);
});

// ---- the two epic evals

test("the two epic evals hold the rows their runs call, in the same table", () => {
  const tables = ["epic-parent-is-driven-not-built", "epic-child-prints-notice"].map((d) => JSON.parse(read(path.join(PLUGIN, "evals", "entry", d, "gh.json"))));
  assert.deepEqual(tables[0], tables[1]);
  const at = (match) => tables[0].findIndex((r) => r.match.length <= match.length && r.match.every((a, j) => a === match[j]));
  const rowOf = (match) => tables[0][at(match)];
  const MS = "repos/{owner}/{repo}/milestones/7";
  const calls = [
    ["issue", "view", "40", "--json", "labels", "--jq", ".labels[].name"],
    ["api", `${API}issues/40`],
    ["api", "graphql", "-f", "query=" + require("../scripts/engine/brief.js").QUERY, "-F", "owner={owner}", "-F", "repo={repo}", "-F", "number=40"],
    ["api", `${API}issues/40/comments?per_page=100`, "--paginate", "--slurp"],
    ["api", `${API}issues/40/events?per_page=100`, "--paginate", "--slurp"],
    ["api", `${API}collaborators/keeper/permission`],
    ["api", MS],
    ["api", "repos/{owner}/{repo}/issues/41/parent"],
    ["issue", "list", "--milestone", "7", "--state", "all", "--limit", "1000", "--json", "number", "--jq", "map(.number) | min"],
    ["api", "repos/{owner}/{repo}/issues?milestone=7&state=open&per_page=100", "--paginate", "--jq", '.[] | select(has("pull_request") | not) | {labels: [.labels[].name]}'],
    ["pr", "list", "--state", "merged", "--base", "main", "--limit", "1000", "--json", "headRefName,isCrossRepository", "--jq", '[.[] | select(.isCrossRepository == false and (.headRefName == "milestone-7" or (.headRefName | startswith("milestone-7-"))))] | length'],
  ];
  for (const call of calls) assert.ok(at(call) >= 0, JSON.stringify(call));
  assert.equal(rowOf(calls[0]).stdout, "md-epic\n");
  const item = rowOf(calls[1]).stdout;
  assert.equal(item.number, 40);
  assert.deepEqual(item.labels, [{ name: "md-epic" }]);
  assert.deepEqual(item.user, { login: "keeper" });
  assert.equal(typeof item.created_at, "string");
  assert.ok(rowOf(calls[2]).stdout.data.repository.issue.body.includes("```md-epic-order\nnumber: 7\n```"));
  assert.deepEqual(rowOf(calls[3]).stdout, [[]]);
  assert.deepEqual(rowOf(calls[4]).stdout, [[]]);
  assert.deepEqual(rowOf(calls[5]).stdout, { permission: "write" });
  assert.deepEqual(rowOf(calls[6]).stdout.number, 7);
  assert.equal(rowOf(calls[8]).stdout, "41\n");
  const title = rowOf(["api", MS, "--jq", ".title"]);
  assert.equal(title.stdout, "Harbor log export\n");
  assert.ok(tables[0].indexOf(title) < tables[0].findIndex((r) => r.match.length === 2 && r.match[1] === MS), "the title row comes before the plain milestone row");
});

const { spawnSync } = require("node:child_process");
const jqFound = spawnSync("jq", ["--version"], { encoding: "utf8" }).status === 0;
const jqRun = (filter, input) => {
  const out = spawnSync("jq", ["-c", filter], { input: JSON.stringify(input), encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout.split(/\r?\n/).filter(Boolean);
};

test("the ship check reads the open issues by the milestone number, so an all-digit title is no issue number, and drops pull requests", { skip: !jqFound && "jq is not installed" }, () => {
  const ship = spansOf(sectionOf(I, "Epic parents")).filter((s) => s.includes("issues?milestone="));
  assert.equal(ship.length, 1);
  assert.match(ship[0], /^gh api "repos\/\{owner\}\/\{repo\}\/issues\?milestone=<number>&state=open&per_page=100" --paginate --jq '/);
  assert.ok(!spansOf(sectionOf(I, "Epic parents")).some((s) => s.startsWith("gh issue list --milestone")));
  const filter = /--jq '([^']+)'/.exec(ship[0])[1];
  const rows = jqRun(filter, [{ labels: [{ name: "blocked" }] }, { labels: [], pull_request: {} }, { labels: [] }]);
  assert.deepEqual(rows, ['{"labels":["blocked"]}', '{"labels":[]}']);
});

test("the merged count takes a head equal to milestone-<number> and one that starts with milestone-<number>-, and no other number or fork", { skip: !jqFound && "jq is not installed" }, () => {
  const line = spansOf(sectionOf(I, "Epic parents")).find((s) => s.startsWith("gh pr list --state merged"));
  const filter = /--jq '([^']+)'/.exec(line)[1].replaceAll("<number>", "2");
  const pr = (headRefName, isCrossRepository = false) => ({ headRefName, isCrossRepository });
  assert.deepEqual(jqRun(filter, [pr("milestone-2"), pr("milestone-2-x"), pr("milestone-25-x"), pr("milestone-25"), pr("milestone-2-y", true), pr("issue/2-z")]), ["2"]);
  has(sectionOf(I, "Epic parents"), ["whose `headRefName` equals `milestone-<number>` or starts with `milestone-<number>-`", "because a title with no letter or digit gives no slug"]);
});

test("the epic gh tables answer the pr list row with --jq as 0 and every other pr list as an array", () => {
  for (const d of ["epic-parent-is-driven-not-built", "epic-child-prints-notice"]) {
    const table = JSON.parse(read(path.join(PLUGIN, "evals", "entry", d, "gh.json")));
    const rows = table.filter((r) => r.match[0] === "pr" && r.match[1] === "list");
    assert.equal(rows.length, 2, d);
    assert.equal(rows[0].match.at(-1), "--jq");
    assert.deepEqual(rows[0].match, ["pr", "list", "--state", "merged", "--base", "main", "--limit", String(PR_LIMIT), "--json", "headRefName,isCrossRepository", "--jq"], d);
    assert.equal(rows[0].stdout, "0\n");
    assert.deepEqual(rows[1].match, ["pr", "list"]);
    assert.deepEqual(rows[1].stdout, []);
  }
});

// The stub takes the first row whose match is a prefix of the argv, as the stub does.
const lookup = (table, argv) => table.find((r) => r.match.length <= argv.length && r.match.every((a, j) => a === argv[j]));

test("the epic gh tables answer the merged and open pr lists that state sends, and the board read by the milestone number", () => {
  const fields = "number,headRefName,isCrossRepository,mergedAt,body";
  for (const d of ["epic-parent-is-driven-not-built", "epic-child-prints-notice"]) {
    const table = JSON.parse(read(path.join(PLUGIN, "evals", "entry", d, "gh.json")));
    const merged = lookup(table, ["pr", "list", "--state", "merged", "--base", "main", "--limit", String(PR_LIMIT), "--json", fields]);
    assert.deepEqual(merged.match, ["pr", "list"], d);
    assert.deepEqual(merged.stdout, [], d);
    const open = lookup(table, ["pr", "list", "--state", "open", "--base", "main", "--head", "milestone-7-x", "--limit", String(PR_LIMIT), "--json", "number,headRefName,isCrossRepository"]);
    assert.deepEqual(open.stdout, [], d);
    const board = lookup(table, ["api", "repos/{owner}/{repo}/issues?milestone=7&state=all&per_page=100", "--paginate", "--jq", "x"]);
    assert.deepEqual(board.match, ["api", "repos/{owner}/{repo}/issues?milestone=7&state=all&per_page=100", "--paginate", "--jq"], d);
    assert.equal(board.stdout, '{"number":41,"state":"OPEN","labels":[]}\n', d);
  }
});
