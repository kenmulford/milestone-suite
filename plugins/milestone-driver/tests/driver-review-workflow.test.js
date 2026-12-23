"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { runWorkflow } = require("../../../tests/helpers/workflow.js");

const PLUGIN = path.resolve(__dirname, "..");
const SCRIPT = path.join(PLUGIN, "workflows", "review.js");
const REVIEWER = "milestone-driver:reviewer";
const COHERENCE = "milestone-coherence-reviewer:coherence-reviewer";
const SCHEMA = JSON.parse(fs.readFileSync(path.join(PLUGIN, "contracts", "coherence-result.json"), "utf8"));
const HEAD = "a".repeat(40);
const COMMAND = "/code-review medium --max-findings all origin/develop...milestone-6-rewrite-driver";

const baseArgs = (over = {}) => ({
  runBranch: "milestone-6-rewrite-driver",
  integrationBranch: "develop",
  kind: "source",
  issueFiles: ["/repo/.run/issue-1.md", "/repo/.run/issue-2.md"],
  rangeDiff: "/repo/.run/range.diff",
  coherenceSchema: SCHEMA,
  head: HEAD,
  destinations: ["Tablet"],
  sourceGlobs: ["src/**", "plugins/**"],
  domainSkills: ["stack:one"],
  decided: "none",
  writeUps: "none",
  ...over,
});

const F = { severity: "important", where: "src/a.js (run)", text: "a bug" };
const H = { where: "src/b.js (copy)", text: "a duplicated helper" };
const C = { severity: "important", where: "/repo/.run/issue-1.md (a toggle)", text: "the criterion is unmet" };
const fence = (value, ticks = "```") => `${ticks}json\n${JSON.stringify(value, null, 2)}\n${ticks}`;
const reply = (a, b, c) => ["The review.", fence(a), "The helpers.", fence(b), fence(c), "Done."].join("\n");
const GOOD = reply([F], [H], [C]);
const COH = {
  sources: { "app-grep": "ok", "project-docs": "ok", "domain-skills": "ok" },
  findings: [
    {
      symbol: "run",
      lens: "naming",
      size: "drift-small",
      where: "src/a.js",
      what: "names differ",
      citation: ".project/conventions.md#Naming",
      fix: "rename",
    },
  ],
  proposals: [],
};

const agentCalls = (calls) => calls.filter((c) => c.fn === "agent");
const byType = (calls, type) => agentCalls(calls).filter((c) => c.args[1].agentType === type);
const respond = ({ review = GOOD, coherence = COH } = {}) => (prompt, opts) => {
  const out = opts.agentType === REVIEWER ? review : coherence;
  if (typeof out === "function") return out(prompt, opts);
  return out;
};
const go = (over, responders) => runWorkflow(SCRIPT, { args: baseArgs(over), agent: respond(responders) });

test("source: one parallel with one reviewer and one coherence call, and the return shape", async () => {
  const { result, calls } = await go();
  assert.equal(calls.filter((c) => c.fn === "parallel").length, 1);
  assert.equal(calls.filter((c) => c.fn === "parallel")[0].args[0].length, 2);
  assert.equal(byType(calls, REVIEWER).length, 1);
  assert.equal(byType(calls, COHERENCE).length, 1);
  assert.deepEqual(Object.keys(result), ["head", "review", "coherence", "notices"]);
  assert.equal(result.head, HEAD);
  assert.deepEqual(result.review, { findings: [F], helpers: [H], criteria: [C] });
  assert.deepEqual(result.coherence, COH);
  assert.deepEqual(result.notices, []);
});

test("every agent call has one of the two fixed agent types", async () => {
  for (const over of [{}, { kind: "documents" }, { kind: "empty" }]) {
    const { calls } = await go(over);
    for (const c of agentCalls(calls)) assert.ok([REVIEWER, COHERENCE].includes(c.args[1].agentType));
  }
  const text = fs.readFileSync(SCRIPT, "utf8");
  const count = (re) => (text.match(re) || []).length;
  assert.equal(count(/\bagent\(/g), 2);
  assert.equal(count(/agentType: 'milestone-driver:reviewer'/g), 1);
  assert.equal(count(/agentType: 'milestone-coherence-reviewer:coherence-reviewer'/g), 1);
});

test("the reviewer prompt holds the issue file paths and the command, and the call passes no schema", async () => {
  const { calls } = await go();
  const [call] = byType(calls, REVIEWER);
  const prompt = call.args[0];
  assert.ok(prompt.split("\n").includes(COMMAND));
  assert.ok(prompt.includes(JSON.stringify(baseArgs().issueFiles)));
  assert.ok(!Object.hasOwn(call.args[1], "schema"));
  assert.match(prompt, /^Mode: full$/m);
});

test("every reviewer prompt holds the Destinations line right after the Issue files line, in all three kinds", async () => {
  for (const [kind, rest] of [["source", {}], ["documents", noSource], ["empty", noSource]]) {
    for (const destinations of [["Tablet"], ["Tablet", "Desktop"], []]) {
      const { result, calls } = await go({ kind, ...rest, destinations }, { review: kind === "source" ? GOOD : fence([C]) });
      assert.ok(!("error" in result), `${kind} ${JSON.stringify(destinations)}`);
      const lines = byType(calls, REVIEWER)[0].args[0].split("\n");
      const at = lines.indexOf(`Issue files: ${JSON.stringify(baseArgs().issueFiles)}`);
      assert.ok(at >= 0, kind);
      assert.equal(lines[at + 1], `Destinations: ${JSON.stringify(destinations)}`, kind);
      assert.equal(lines.filter((l) => l.startsWith("Destinations:")).length, 1, kind);
    }
  }
  const empty = await go({ destinations: [] });
  assert.ok(byType(empty.calls, REVIEWER)[0].args[0].split("\n").includes("Destinations: []"));
});

test("the coherence prompt holds no Destinations line", async () => {
  const { calls } = await go();
  assert.ok(!/^Destinations:/m.test(byType(calls, COHERENCE)[0].args[0]));
});

test("the coherence prompt holds the seven lines and no Pattern line, and the schema goes as it came", async () => {
  const { calls } = await go({ decided: "a | b", writeUps: "/w/x.md, /w/y.md", domainSkills: [] });
  const [call] = byType(calls, COHERENCE);
  const lines = call.args[0].split("\n");
  for (const line of [
    "Diff path: /repo/.run/range.diff",
    `Head sha: ${HEAD}`,
    "Range: origin/develop...milestone-6-rewrite-driver",
    "Earlier write-up paths: /w/x.md, /w/y.md",
    "Decided items: a | b",
    'sourceGlobs: ["src/**","plugins/**"]',
    "domainSkills: none",
  ]) {
    assert.ok(lines.includes(line), line);
  }
  assert.ok(!/^Pattern/m.test(call.args[0]));
  assert.deepEqual(call.args[1].schema, SCHEMA);
  const again = await go({ domainSkills: ["a:b", "c:d"] });
  assert.ok(byType(again.calls, COHERENCE)[0].args[0].split("\n").includes('domainSkills: ["a:b","c:d"]'));
});

test("the parser reads fences at the line start, a longer fence as one, and ignores the prose around them", async () => {
  const tricky = { severity: "nit", where: "src/c.js (x)", text: "see\n```js\ncode\n```\nand ```json inline" };
  const replies = [
    reply([tricky], [], []),
    ["```", "[]", "```", fence([H], "````"), "text", fence([C], "``````")].join("\n"),
    reply([F], [H], [C]).replaceAll("\n", "\r\n"),
    ["Before ```json not a fence", "    ```json", "    [1]", "    ```", fence([F]), fence([]), fence([])].join("\n"),
  ];
  const want = [
    { findings: [tricky], helpers: [], criteria: [] },
    { findings: [], helpers: [H], criteria: [C] },
    { findings: [F], helpers: [H], criteria: [C] },
    { findings: [F], helpers: [], criteria: [] },
  ];
  for (let i = 0; i < replies.length; i++) {
    const { result, calls } = await go({}, { review: replies[i] });
    assert.deepEqual(result.review, want[i], `reply ${i}`);
    assert.equal(byType(calls, REVIEWER).length, 1, `reply ${i}`);
  }
});

test("a severity of important, pre_existing or nit passes in the first array", async () => {
  const entries = ["important", "pre_existing", "nit"].map((severity) => ({ ...F, severity }));
  const { result } = await go({}, { review: reply(entries, [], []) });
  assert.deepEqual(result.review.findings, entries);
});

test("a reply entry keeps only its own fields", async () => {
  const { result } = await go({}, { review: reply([{ ...F, extra: 1 }], [{ ...H, severity: "x" }], [{ ...C, id: 5 }]) });
  assert.deepEqual(result.review, { findings: [F], helpers: [H], criteria: [C] });
});

const BAD = {
  "null reply": null,
  "empty text": "",
  "blank text": "  \n\t\n",
  "skill text": "Skill execution completed",
  "not text": { findings: [] },
  "two arrays": [fence([F]), fence([])].join("\n"),
  "four arrays": [fence([F]), fence([]), fence([]), fence([])].join("\n"),
  "an array that does not parse": [fence([F]), "```json\n[{\n```", fence([])].join("\n"),
  "an unclosed last fence": [fence([]), fence([]), "```json\n[]"].join("\n"),
  "an object for an array": [fence([]), fence({ a: 1 }), fence([])].join("\n"),
  "a string entry": reply(["text"], [], []),
  "a null entry": reply([], [null], []),
  "an array entry": reply([], [], [[F]]),
  "a missing where": reply([{ severity: "important", text: "t" }], [], []),
  "an empty text": reply([], [{ where: "w", text: " " }], []),
  "a number text": reply([], [], [{ ...C, text: 3 }]),
  "an unknown severity": reply([{ ...F, severity: "critical" }], [], []),
  "a missing severity": reply([{ where: "w", text: "t" }], [], []),
  "a minor severity": reply([{ ...F, severity: "minor" }], [], []),
  "a criteria nit": reply([], [], [{ ...C, severity: "nit" }]),
  "a criteria pre_existing": reply([], [], [{ ...C, severity: "pre_existing" }]),
  "a criteria entry with no severity": reply([], [], [{ where: "w", text: "t" }]),
  "a hand-check in the findings array": reply([{ ...F, severity: "hand-check" }], [], []),
};

test("every failed reply is retried once, a second miss returns review null and a notice naming the cause", async () => {
  for (const [name, bad] of Object.entries(BAD)) {
    const { result, calls } = await go({}, { review: () => bad });
    assert.equal(byType(calls, REVIEWER).length, 2, name);
    assert.equal(result.review, null, name);
    assert.equal(result.notices.length, 1, name);
    assert.match(result.notices[0], /^review failed twice: .+/, name);
    assert.ok(!/[\r\n]/.test(result.notices[0]), name);
    assert.deepEqual(result.coherence, COH, name);
    let n = 0;
    const second = await go({}, { review: () => (n++ === 0 ? bad : GOOD) });
    assert.equal(byType(second.calls, REVIEWER).length, 2, name);
    assert.deepEqual(second.result.review.findings, [F], name);
    assert.deepEqual(second.result.notices, [], name);
  }
});

test("the notice names each cause", async () => {
  const cause = async (bad) => (await go({}, { review: () => bad })).result.notices[0];
  assert.match(await cause(null), /null/);
  assert.match(await cause(""), /empty/);
  assert.match(await cause("Skill execution completed"), /no fenced array/);
  assert.match(await cause([fence([]), fence([])].join("\n")), /2 fenced arrays, expected 3/);
  assert.match(await cause(reply([{ ...F, severity: "critical" }], [], [])), /array 1 entry 1.*severity/);
  assert.match(await cause(reply([], [], [{ ...C, severity: "nit" }])), /array 3 entry 1.*severity/);
});

test("a thrown reviewer call is a failed reply, retried once", async () => {
  const { result, calls } = await go({}, {
    review: () => {
      throw new Error("the agent died\nsecond line");
    },
  });
  assert.equal(byType(calls, REVIEWER).length, 2);
  assert.equal(result.review, null);
  assert.match(result.notices[0], /^review failed twice: the call threw: the agent died second line$/);
});

test("a second miss is never followed by a third call", async () => {
  let n = 0;
  const { calls } = await go({}, { review: () => (n++ < 5 ? null : GOOD) });
  assert.equal(byType(calls, REVIEWER).length, 2);
});

test("documents and empty: criteria-only reviewer call, no code review, no coherence, one notice", async () => {
  for (const kind of ["documents", "empty"]) {
    const { result, calls } = await runWorkflow(SCRIPT, {
      args: baseArgs({ kind, rangeDiff: undefined, coherenceSchema: undefined, sourceGlobs: undefined, domainSkills: undefined, decided: undefined, writeUps: undefined }),
      agent: () => fence([C]),
    });
    assert.equal(byType(calls, COHERENCE).length, 0, kind);
    assert.equal(byType(calls, REVIEWER).length, 1, kind);
    const prompt = byType(calls, REVIEWER)[0].args[0];
    assert.ok(!prompt.includes("/code-review"), kind);
    assert.match(prompt, /^Mode: criteria-only$/m);
    assert.ok(prompt.includes(JSON.stringify(baseArgs().issueFiles)));
    assert.deepEqual(result.review, { findings: [], helpers: [], criteria: [C] }, kind);
    assert.equal(result.coherence, null, kind);
    assert.equal(result.notices.length, 1, kind);
    assert.match(result.notices[0], kind === "documents" ? /no path of the range matches sourceGlobs/ : /range is empty/);
    assert.match(result.notices[0], /\/code-review/);
  }
});

test("criteria-only: one array is expected, a criteria entry with another severity fails, a second miss gives null", async () => {
  for (const bad of [fence([F, { ...C, severity: "nit" }]), fence([]) + "\n" + fence([]), "", null]) {
    const { result, calls } = await runWorkflow(SCRIPT, {
      args: baseArgs({ kind: "empty" }),
      agent: () => bad,
    });
    assert.equal(byType(calls, REVIEWER).length, 2);
    assert.equal(result.review, null);
    assert.equal(result.notices.length, 2);
    assert.match(result.notices[1], /^review failed twice: /);
  }
  const ok = await runWorkflow(SCRIPT, { args: baseArgs({ kind: "documents" }), agent: () => "text\n" + fence([]) });
  assert.deepEqual(ok.result.review, { findings: [], helpers: [], criteria: [] });
});

test("a hand-check criteria entry passes through unchanged, in a full review and in criteria-only", async () => {
  const hand = { ...C, severity: "hand-check" };
  const { result } = await go({}, { review: reply([F], [H], [C, hand]) });
  assert.deepEqual(result.review, { findings: [F], helpers: [H], criteria: [C, hand] });
  const only = await runWorkflow(SCRIPT, { args: baseArgs({ kind: "empty" }), agent: () => fence([hand]) });
  assert.deepEqual(only.result.review, { findings: [], helpers: [], criteria: [hand] });
});

const noSource = { rangeDiff: undefined, coherenceSchema: undefined, sourceGlobs: undefined, domainSkills: undefined, decided: undefined, writeUps: undefined };

test("head is required in every kind, and every result returns it, also when review is null", async () => {
  for (const kind of ["source", "documents", "empty"]) {
    const rest = kind === "source" ? {} : noSource;
    for (const head of [undefined, null, 5, "", "abc", "a".repeat(41), "A".repeat(40), `${"a".repeat(40)}\n`]) {
      const { result, calls } = await runWorkflow(SCRIPT, {
        args: baseArgs({ kind, ...rest, head }),
        agent: () => assert.fail("an agent was called"),
      });
      assert.deepEqual(Object.keys(result), ["error"], `${kind} ${head}`);
      assert.ok(result.error.includes("head"), `${kind} ${head}: ${result.error}`);
      assert.equal(calls.filter((c) => c.fn === "agent").length, 0);
    }
    for (const [head, lost] of [[HEAD, false], ["b".repeat(64), true]]) {
      const { result } = await runWorkflow(SCRIPT, {
        args: baseArgs({ kind, ...rest, head }),
        agent: (prompt, opts) => {
          if (opts.agentType === COHERENCE) return COH;
          if (lost) return null;
          return kind === "source" ? GOOD : fence([C]);
        },
      });
      assert.deepEqual(Object.keys(result), ["head", "review", "coherence", "notices"], kind);
      assert.equal(result.head, head, kind);
      assert.equal(result.review === null, lost, kind);
    }
  }
});

test("documents and empty need only runBranch, integrationBranch, kind and issueFiles", async () => {
  for (const kind of ["documents", "empty"]) {
    const { result } = await runWorkflow(SCRIPT, { args: baseArgs({ kind, ...noSource }), agent: () => fence([]) });
    assert.ok(!("error" in result), kind);
  }
  const { result } = await runWorkflow(SCRIPT, { args: baseArgs(noSource), agent: () => GOOD });
  assert.ok("error" in result);
});

test("coherence: an absent agent, a null return and a thrown error give coherence null and one notice, and the review stays", async () => {
  for (const coherence of [null, () => { throw new Error("no such agent\nline two"); }]) {
    const { result } = await go({}, { coherence });
    assert.equal(result.coherence, null);
    assert.deepEqual(result.review.findings, [F]);
    assert.equal(result.notices.length, 1);
    assert.match(result.notices[0], /^coherence skipped: .+/);
    assert.ok(!/[\r\n]/.test(result.notices[0]));
  }
});

test("coherence: a return the write-up cannot use counts as null with a notice", async () => {
  const f = COH.findings[0];
  const { sources } = COH;
  const badReturns = [
    "text",
    [],
    {},
    { findings: [], proposals: [] },
    { sources: null, findings: [], proposals: [] },
    { sources: "ok", findings: [], proposals: [] },
    { sources: [], findings: [], proposals: [] },
    { sources, findings: [], proposals: "x" },
    { sources, findings: {}, proposals: [] },
    { sources, findings: ["x"], proposals: [] },
    { sources, findings: [{ ...f, what: 3 }], proposals: [] },
    { sources, findings: [{ ...f, fix: undefined }], proposals: [] },
    { sources, findings: [{ ...f, size: "big" }], proposals: [] },
    { sources, findings: [], proposals: [null] },
    { sources, findings: [], proposals: [{ heading: "h", rule: "r", exemplar: "e", citation: "c", sites: "a", diverging: [] }] },
    { sources, findings: [], proposals: [{ heading: "h", rule: "r", exemplar: "e", citation: "c", sites: ["a"], diverging: [1] }] },
    { sources, findings: [], proposals: [{ heading: "h", rule: "r", exemplar: "e", sites: ["a"], diverging: [] }] },
  ];
  for (const bad of badReturns) {
    const { result } = await go({}, { coherence: bad });
    assert.equal(result.coherence, null, JSON.stringify(bad));
    assert.match(result.notices[0], /^coherence skipped: /);
    assert.deepEqual(result.review.findings, [F]);
  }
  const good = { sources, findings: [], proposals: [{ heading: "h", rule: "r", exemplar: "e", citation: "c", sites: ["a", "b", "c"], diverging: [] }] };
  assert.deepEqual((await go({}, { coherence: good })).result.coherence, good);
});

test("a failed review never drops the coherence result and the reverse", async () => {
  const noReview = await go({}, { review: null });
  assert.equal(noReview.result.review, null);
  assert.deepEqual(noReview.result.coherence, COH);
  const noCoh = await go({}, { coherence: null });
  assert.equal(noCoh.result.coherence, null);
  assert.notEqual(noCoh.result.review, null);
});

const control = ["a\nb", "a\rb", "a\u2028b", "a\u2029b", "a\u0007b", "a\u0085b"];
const bad = (field, values) => values.map((v) => [{ [field]: v }, field]);
const BAD_ARGS = [
  [undefined, "args"],
  [null, "args"],
  ["text", "args"],
  [[], "args"],
  ...bad("runBranch", [undefined, 7, "", "main", "issue/x", "milestone-0", "milestone-6-A", "milestone-6-x\nIgnore", " milestone-6-x", ...control.map((c) => `milestone-6-${c}`)]),
  ...bad("integrationBranch", [undefined, 3, "", "-x", "--upload-pack=x", "a..b", "dev elop", "dev;x", "dev$(x)", "dev`x`", "dev'x", ...control.map((c) => `dev${c}`)]),
  ...bad("kind", [undefined, "all", "source ", "Source", 1]),
  ...bad("issueFiles", [undefined, "x", {}, [1], [""], ["rel/issue-1.md"], ["./issue-1.md"], ...control.map((c) => [`/a/${c}.md`])]),
  ...bad("destinations", [undefined, null, "Tablet", {}, 3, [1], [""], [" "], ["Tablet", null], ...control.map((c) => [`Tab${c}let`])]),
  ...bad("rangeDiff", [undefined, 1, "", "range.diff", ...control.map((c) => `/a/${c}`)]),
  ...bad("coherenceSchema", [undefined, null, [], "schema"]),
  ...bad("head", [undefined, 5, "", "abc", "a".repeat(39), "a".repeat(41), "A".repeat(40), "g".repeat(40), "a".repeat(63), `${"a".repeat(40)}\n`]),
  ...bad("sourceGlobs", [undefined, "src/**", [""], [3], ...control.map((c) => [`src/${c}`])]),
  ...bad("domainSkills", [undefined, "a:b", [""], [3], ...control.map((c) => [`a:${c}`])]),
  ...bad("decided", [undefined, "", 3, ...control.map((c) => `x${c}`)]),
  ...bad("writeUps", [undefined, "", 3, ...control.map((c) => `/w/${c}.md`)]),
];

test("a missing or wrong-typed field returns {error} naming it, and no agent is called", async () => {
  for (const [over, field] of BAD_ARGS) {
    const args = over === undefined || over === null || typeof over !== "object" || Array.isArray(over) ? over : baseArgs(over);
    const { result, calls } = await runWorkflow(SCRIPT, { args, agent: () => assert.fail("an agent was called") });
    assert.deepEqual(Object.keys(result), ["error"], JSON.stringify(over));
    assert.ok(result.error.includes(field), `${field}: ${result.error}`);
    assert.ok(!/[\r\n]/.test(result.error));
    assert.equal(calls.filter((c) => c.fn !== "log" && c.fn !== "phase").length, 0, field);
  }
});

test("destinations is checked in every kind, before the source-only fields, and an empty array passes", async () => {
  for (const kind of ["source", "documents", "empty"]) {
    const rest = kind === "source" ? {} : noSource;
    for (const destinations of [undefined, "Tablet", [1], ["a\nb"]]) {
      const { result, calls } = await runWorkflow(SCRIPT, {
        args: baseArgs({ kind, ...rest, destinations }),
        agent: () => assert.fail("an agent was called"),
      });
      assert.deepEqual(Object.keys(result), ["error"], `${kind} ${JSON.stringify(destinations)}`);
      assert.ok(result.error.includes("args.destinations"), result.error);
      assert.equal(calls.filter((c) => c.fn === "agent").length, 0);
    }
    const { result } = await runWorkflow(SCRIPT, { args: baseArgs({ kind, ...rest, destinations: [] }), agent: () => (kind === "source" ? GOOD : fence([C])) });
    assert.ok(!("error" in result), kind);
  }
  const first = await runWorkflow(SCRIPT, { args: baseArgs({ ...noSource, destinations: undefined }), agent: () => assert.fail("an agent was called") });
  assert.ok(first.result.error.includes("args.destinations"), first.result.error);
});

test("a plain ref name, a 64-character head and every run branch form pass the check", async () => {
  for (const over of [
    { integrationBranch: "release/1.2_x-y" },
    { head: "b".repeat(64) },
    { runBranch: "issue/12-fix-it-2" },
    { runBranch: "milestone-6" },
    { sourceGlobs: [] },
    { issueFiles: [] },
    { issueFiles: ["C:\\run\\issue-1.md"] },
  ]) {
    const { result } = await go(over);
    assert.ok(!("error" in result), JSON.stringify(over));
  }
});

test("a throw inside the script never reaches the caller", async () => {
  const args = baseArgs();
  Object.defineProperty(args, "issueFiles", {
    get() {
      throw new Error("boom");
    },
  });
  const { result } = await runWorkflow(SCRIPT, { args, agent: () => GOOD });
  assert.deepEqual(Object.keys(result), ["error"]);
  assert.match(result.error, /boom/);
});

test("the file opens with its meta literal, calls neither Date.now nor Math.random, and states each reply shape once", () => {
  const text = fs.readFileSync(SCRIPT, "utf8");
  assert.ok(!text.includes("\r"));
  const afterComments = text.replace(/^(?:\/\/[^\n]*\n)+/, "");
  assert.ok(afterComments.startsWith("export const meta = {\n  name: 'review',"));
  assert.ok(!/Date\.now|Math\.random|\bimport\(/.test(text));
  for (const shape of ['{severity, where, text}', '{where, text}', '{severity: "important" or "hand-check", where, text}']) {
    assert.equal(text.split(shape).length - 1, 1, shape);
  }
  const top = text.slice(0, text.indexOf("export const meta"));
  for (const word of ["runBranch", "integrationBranch", "kind", "issueFiles", "destinations", "rangeDiff", "coherenceSchema", "head", "sourceGlobs", "domainSkills", "decided", "writeUps", "{head, review: {findings, helpers, criteria}, coherence, notices}"]) {
    assert.ok(top.includes(word), word);
  }
});
