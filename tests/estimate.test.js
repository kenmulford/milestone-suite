"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { makeTemp } = require("./helpers/temp.js");
const { table, findDrift } = require("../scripts/contracts.js");

const SOURCE = path.resolve(__dirname, "..", "contracts", "estimate.js");
const { estimate } = require("../contracts/estimate.js");
const DAY = 24 * 60 * 60 * 1000;
const MINUTE = 60 * 1000;
const NOW = Date.parse("2026-12-20T12:00:00Z");
const POSIX = { skip: process.platform === "win32" && "creating a link needs elevated rights on Windows" };

function withRoot(fn) {
  const root = makeTemp("estimate-test-");
  try {
    fn(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

const stamp = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
const driverDir = (root) => path.join(root, ".milestone-config", ".runtime", "driver");

// A record of `shipped` issues at `minutes` each that ended `ageMs` before NOW.
function rec({ minutes, shipped = 1, ageMs = 0, ...over }) {
  const until = NOW - ageMs;
  return { since: stamp(until - minutes * MINUTE * shipped), until: stamp(until), shipped, ...over };
}

function put(root, run, name, body) {
  const file = path.join(driverDir(root), run, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof body === "string" ? body : JSON.stringify(body));
  return file;
}

// One run folder per record, so the run folder of a record never decides the result.
function putAll(root, records) {
  records.forEach((r, i) => put(root, `run-${i}`, `cost-${i}.json`, r));
}

const perIssue = (...minutes) => minutes.map((m) => rec({ minutes: m }));

function estimateOf(minutes, issues = 1) {
  let out;
  withRoot((root) => {
    putAll(root, perIssue(...minutes));
    out = estimate(root, issues, NOW);
  });
  return out;
}

function tree(root) {
  const out = [];
  (function walk(dir) {
    for (const name of fs.readdirSync(dir).sort()) {
      const full = path.join(dir, name);
      const st = fs.lstatSync(full);
      out.push(`${path.relative(root, full)} ${st.isDirectory() ? "d" : st.size} ${st.mtimeMs}`);
      if (st.isDirectory()) walk(full);
    }
  })(root);
  return out;
}

// ---- the text

test("records of 10, 20 and 30 minutes per issue give 15 to 25 minutes for 1 issue and 1 to 1.5 hours for 4", () => {
  assert.equal(estimateOf([10, 20, 30], 1), "about 15 to 25 minutes");
  assert.equal(estimateOf([10, 20, 30], 4), "about 1 to 1.5 hours");
});

test("a record gives until minus since over shipped as its time per issue", () => {
  withRoot((root) => {
    putAll(root, [rec({ minutes: 10 }), rec({ minutes: 20 }), rec({ minutes: 30, shipped: 3 })]);
    assert.equal(estimate(root, 1, NOW), "about 15 to 25 minutes");
  });
});

test("the quartiles interpolate at (n - 1) * p of the sorted times and the file order does not matter", () => {
  // Five times of 10, 20, 30, 40 and 50 minutes: positions 1 and 3 hold 20 and 40.
  assert.equal(estimateOf([50, 10, 40, 20, 30], 1), "about 20 to 40 minutes");
  // Four times: position 0.75 is 10 + 0.75 * 10 = 17.5 and position 2.25 is 30 + 0.25 * 10 = 32.5, which round up to 20 and 35.
  assert.equal(estimateOf([40, 10, 30, 20], 1), "about 20 to 35 minutes");
});

test("the unit is picked by the high value before rounding", () => {
  assert.equal(estimateOf([58, 58, 58]), "about 60 minutes");
  assert.equal(estimateOf([59, 59, 59]), "about 60 minutes");
  assert.equal(estimateOf([60, 60, 60]), "about 1 hour");
  assert.equal(estimateOf([10, 10, 119]), "about 0.5 to 1 hour");
});

test("minutes round to the nearest 5 with a lowest value of 5, and halves round up", () => {
  assert.equal(estimateOf([1, 1, 1]), "about 5 minutes");
  assert.equal(estimateOf([2, 2, 2]), "about 5 minutes");
  assert.equal(estimateOf([12.4, 12.4, 12.4]), "about 10 minutes");
  assert.equal(estimateOf([12.5, 12.5, 12.5]), "about 15 minutes");
  assert.equal(estimateOf([7.5, 7.5, 7.5]), "about 10 minutes");
  assert.equal(estimateOf([2.5, 2.5, 2.5]), "about 5 minutes");
  assert.equal(estimateOf([10, 25, 25]), "about 20 to 25 minutes");
});

test("hours round to the nearest half hour with a lowest value of 0.5, and halves round up", () => {
  // 65.5 minutes is above an hour, and 1 minute is below the lowest half hour.
  assert.equal(estimateOf([1, 1, 130]), "about 0.5 to 1 hour");
  // 75 minutes is 1.25 hours, which rounds up to 1.5.
  assert.equal(estimateOf([60, 60, 90]), "about 1 to 1.5 hours");
  // 75 minutes is 1.25 hours, which rounds up to 1.5, and 105 minutes is 1.75, which rounds up to 2.
  assert.equal(estimateOf([45, 105, 105]), "about 1.5 to 2 hours");
  assert.equal(estimateOf([20, 20, 120]), "about 0.5 to 1 hour");
});

test("whole hours print without a decimal, the unit word is hour after 1 and hours otherwise, and equal values print once", () => {
  assert.equal(estimateOf([20, 20, 20]), "about 20 minutes");
  assert.equal(estimateOf([60, 60, 60]), "about 1 hour");
  assert.equal(estimateOf([90, 90, 90]), "about 1.5 hours");
  assert.equal(estimateOf([120, 120, 120]), "about 2 hours");
  assert.equal(estimateOf([60, 60, 120]), "about 1 to 1.5 hours");
  assert.equal(estimateOf([120, 120, 180]), "about 2 to 2.5 hours");
  assert.equal(estimateOf([20, 20, 20], 3), "about 1 hour");
  assert.equal(estimateOf([20, 20, 20], 6), "about 2 hours");
  assert.equal(estimateOf([20, 20, 20], 1), "about 20 minutes");
});

test("no line says 0", () => {
  for (const issues of [1, 2, 3]) {
    for (const minutes of [[0.5, 0.5, 0.5], [0.5, 0.5, 200], [1, 1, 1]]) {
      const text = estimateOf(minutes, issues);
      assert.doesNotMatch(text, /(^|[^.\d])0([^.\d]|$)/, text);
    }
  }
});

// ---- the records

test("the newest 10 records by until are used", () => {
  withRoot((root) => {
    // 10 recent records at 5 to 50 minutes, and 2 older ones at 1000 minutes with names that sort first and last.
    const recent = [5, 10, 15, 20, 25, 30, 35, 40, 45, 50].map((m, i) => rec({ minutes: m, ageMs: i * DAY }));
    putAll(root, recent);
    put(root, "old-a", "cost-a.json", rec({ minutes: 1000, ageMs: 10.5 * DAY }));
    put(root, "old-z", "cost-z.json", rec({ minutes: 1000, ageMs: 11 * DAY }));
    assert.equal(estimate(root, 1, NOW), "about 15 to 40 minutes");
  });
});

test("records with the same until are cut by file path, the first 10 paths staying", () => {
  withRoot((root) => {
    const names = ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10"];
    names.forEach((n, i) => put(root, `run-${n}`, "cost-x.json", rec({ minutes: 5 * (i + 1) })));
    put(root, "run-11", "cost-x.json", rec({ minutes: 1000 }));
    assert.equal(estimate(root, 1, NOW), "about 15 to 40 minutes");
  });
});

test("fewer than 3 usable records return null, and 3 return a text", () => {
  withRoot((root) => {
    assert.equal(estimate(root, 1, NOW), null);
    putAll(root, perIssue(10, 20));
    assert.equal(estimate(root, 1, NOW), null);
    put(root, "run-2", "cost-2.json", rec({ minutes: 30 }));
    assert.equal(estimate(root, 1, NOW), "about 15 to 25 minutes");
  });
});

test("a record exactly 30 days old is used and one a millisecond older is not", () => {
  withRoot((root) => {
    putAll(root, [rec({ minutes: 10 }), rec({ minutes: 20 }), rec({ minutes: 30, ageMs: 30 * DAY })]);
    assert.equal(estimate(root, 1, NOW), "about 15 to 25 minutes");
    assert.equal(estimate(root, 1, NOW + 1), null);
  });
});

test("now defaults to the current time", () => {
  withRoot((root) => {
    const now = Date.now();
    const until = Math.floor(now / 1000) * 1000;
    const r = (minutes) => ({ since: stamp(until - minutes * MINUTE), until: stamp(until), shipped: 1 });
    putAll(root, [r(10), r(20), r(30)]);
    assert.equal(estimate(root, 1), "about 15 to 25 minutes");
  });
});

test("a record with no shipped, a shipped of 0 or one that is not a whole number of 1 or more is skipped and not counted", () => {
  const base = rec({ minutes: 10 });
  const { shipped, ...noShipped } = base;
  const bad = [noShipped, { ...base, shipped: 0 }, { ...base, shipped: -1 }, { ...base, shipped: 1.5 }, { ...base, shipped: "2" }, { ...base, shipped: null }, { ...base, shipped: true }, { ...base, shipped: [1] }, { ...base, shipped: 2 ** 53 }];
  for (const one of bad) {
    withRoot((root) => {
      putAll(root, [...perIssue(10, 20), one]);
      assert.equal(estimate(root, 1, NOW), null, JSON.stringify(one));
    });
  }
});

test("a record whose since or until is not YYYY-MM-DDTHH:MM:SSZ, names no real time or is not in order is skipped", () => {
  const base = rec({ minutes: 10 });
  const at = (ms) => stamp(NOW - ms);
  const bad = [
    { ...base, since: undefined },
    { ...base, until: undefined },
    { ...base, since: 1 },
    { ...base, until: null },
    { ...base, since: "2026-12-20T11:00:00.000Z" },
    { ...base, until: "2026-12-20T12:00:00.000Z" },
    { ...base, since: "2026-12-20T11:00:00" },
    { ...base, until: "2026-12-20T12:00:00+00:00" },
    { ...base, since: " 2026-12-20T11:00:00Z" },
    { ...base, until: "2026-12-20T12:00:00Z\n" },
    { ...base, since: "2026-12-20" },
    { ...base, since: "2026-02-30T11:00:00Z", until: "2026-12-20T12:00:00Z" },
    { ...base, since: "2026-12-20T11:00:00Z", until: "2026-12-20T24:00:00Z" },
    { ...base, since: at(0), until: at(0) },
    { ...base, since: at(0), until: at(MINUTE) },
  ];
  for (const one of bad) {
    withRoot((root) => {
      putAll(root, [...perIssue(10, 20), one]);
      assert.equal(estimate(root, 1, NOW), null, JSON.stringify(one));
    });
  }
});

test("a record of a shape that is not a record, invalid JSON or an empty file is skipped and not counted", () => {
  const bad = ["", "{", "not json", "null", "[]", "[1,2,3]", "7", '"text"', "true", '{"shipped":1}', "[" .repeat(200000), "\u0000\u0001", "{\"since\":{},\"until\":[],\"shipped\":{}}"];
  for (const body of bad) {
    withRoot((root) => {
      putAll(root, perIssue(10, 20));
      put(root, "run-bad", "cost-bad.json", body);
      assert.equal(estimate(root, 1, NOW), null, body.slice(0, 40));
    });
  }
});

test("bad records beside three good ones change nothing", () => {
  withRoot((root) => {
    putAll(root, perIssue(10, 20, 30));
    put(root, "run-bad", "cost-1.json", "{");
    put(root, "run-bad", "cost-2.json", rec({ minutes: 1000, shipped: 0 }));
    put(root, "run-bad", "cost-3.json", rec({ minutes: 1000, ageMs: 31 * DAY }));
    assert.equal(estimate(root, 1, NOW), "about 15 to 25 minutes");
  });
});

test("only cost-*.json files directly in a run folder count", () => {
  withRoot((root) => {
    putAll(root, perIssue(10, 20));
    put(root, "run-other", "gates.json", rec({ minutes: 30 }));
    put(root, "run-other", "cost.json", rec({ minutes: 30 }));
    put(root, "run-other", "cost-30.txt", rec({ minutes: 30 }));
    put(root, "run-other", "notes/cost-30.json", rec({ minutes: 30 }));
    fs.mkdirSync(path.join(driverDir(root), "run-other", "cost-dir.json"));
    // A record straight in `driver` is no run folder's record.
    fs.writeFileSync(path.join(driverDir(root), "cost-loose.json"), JSON.stringify(rec({ minutes: 30 })));
    assert.equal(estimate(root, 1, NOW), null);
  });
});

test("a record stays usable whatever else the run folder holds", () => {
  withRoot((root) => {
    putAll(root, perIssue(10, 20, 30));
    put(root, "run-0", "gates.json", "{");
    put(root, "run-0", "progress.json", "[]");
    assert.equal(estimate(root, 1, NOW), "about 15 to 25 minutes");
  });
});

test("records of several run folders are read together, and 3 in one folder count as 3", () => {
  withRoot((root) => {
    put(root, "run-a", "cost-20261201T100000Z.json", rec({ minutes: 10 }));
    put(root, "run-a", "cost-20261202T100000Z.json", rec({ minutes: 20 }));
    put(root, "run-b", "cost-20261203T100000Z.json", rec({ minutes: 30 }));
    assert.equal(estimate(root, 1, NOW), "about 15 to 25 minutes");
  });
});

// ---- null

test("a folder missing anywhere on the path returns null", () => {
  withRoot((root) => {
    assert.equal(estimate(root, 1, NOW), null);
    fs.mkdirSync(path.join(root, ".milestone-config"));
    assert.equal(estimate(root, 1, NOW), null);
    fs.mkdirSync(path.join(root, ".milestone-config", ".runtime"));
    assert.equal(estimate(root, 1, NOW), null);
    fs.mkdirSync(driverDir(root));
    assert.equal(estimate(root, 1, NOW), null);
    assert.equal(estimate(path.join(root, "missing"), 1, NOW), null);
  });
});

test("an issues that is not a whole number of 1 or more returns null", () => {
  withRoot((root) => {
    putAll(root, perIssue(10, 20, 30));
    assert.equal(estimate(root, 1, NOW), "about 15 to 25 minutes");
    for (const issues of [0, -1, 1.5, "2", "", null, undefined, NaN, Infinity, 2 ** 53, [2], { valueOf: () => 2 }, true]) {
      assert.equal(estimate(root, issues, NOW), null, String(issues));
    }
  });
});

test("a repo and a time that are not what they should be return null and never throw", () => {
  withRoot((root) => {
    putAll(root, perIssue(10, 20, 30));
    for (const repo of [undefined, null, 5, {}, [], "", path.join(root, "missing", "deeper")]) {
      assert.equal(estimate(repo, 1, NOW), null, String(repo));
    }
    for (const now of [NaN, Infinity, "x", null, {}]) {
      assert.equal(estimate(root, 1, now), null, String(now));
    }
  });
});

test("a folder, a file or an unreadable entry where a record or a run folder should be never throws", () => {
  withRoot((root) => {
    putAll(root, perIssue(10, 20, 30));
    fs.writeFileSync(path.join(driverDir(root), "a-file"), "x");
    fs.mkdirSync(path.join(driverDir(root), "run-0", "cost-dir.json", "deeper"), { recursive: true });
    assert.equal(estimate(root, 1, NOW), "about 15 to 25 minutes");
  });
  withRoot((root) => {
    fs.mkdirSync(path.join(root, ".milestone-config"));
    fs.writeFileSync(path.join(root, ".milestone-config", ".runtime"), "x");
    assert.equal(estimate(root, 1, NOW), null);
  });
  withRoot((root) => {
    fs.mkdirSync(path.join(root, ".milestone-config", ".runtime"), { recursive: true });
    fs.writeFileSync(driverDir(root), "x");
    assert.equal(estimate(root, 1, NOW), null);
  });
});

test("a record that cannot be read is skipped", POSIX, () => {
  if (typeof process.getuid !== "function" || process.getuid() === 0) return;
  withRoot((root) => {
    putAll(root, perIssue(10, 20));
    const file = put(root, "run-locked", "cost-locked.json", rec({ minutes: 30 }));
    fs.chmodSync(file, 0o000);
    try {
      assert.equal(estimate(root, 1, NOW), null);
    } finally {
      fs.chmodSync(file, 0o644);
    }
  });
  withRoot((root) => {
    putAll(root, perIssue(10, 20, 30));
    const dir = path.join(driverDir(root), "run-0");
    fs.chmodSync(dir, 0o000);
    try {
      assert.equal(estimate(root, 1, NOW), null);
    } finally {
      fs.chmodSync(dir, 0o755);
    }
  });
});

// ---- links

test("a record file that is a link is skipped", POSIX, () => {
  withRoot((root) => {
    putAll(root, perIssue(10, 20));
    const outside = path.join(root, "outside.json");
    fs.writeFileSync(outside, JSON.stringify(rec({ minutes: 30 })));
    const dir = path.join(driverDir(root), "run-link");
    fs.mkdirSync(dir);
    fs.symlinkSync(outside, path.join(dir, "cost-link.json"));
    assert.equal(estimate(root, 1, NOW), null);
  });
});

test("a run folder that is a link is skipped", POSIX, () => {
  withRoot((root) => {
    putAll(root, perIssue(10, 20));
    const outside = path.join(root, "outside");
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, "cost-1.json"), JSON.stringify(rec({ minutes: 30 })));
    fs.symlinkSync(outside, path.join(driverDir(root), "run-link"), "dir");
    assert.equal(estimate(root, 1, NOW), null);
  });
});

test("driver, .runtime and .milestone-config that are links are skipped", POSIX, () => {
  for (const level of ["driver", ".runtime", ".milestone-config"]) {
    withRoot((root) => {
      // The real tree sits in `elsewhere`, and the link at `level` leads to it.
      const elsewhere = path.join(root, "elsewhere");
      const real = path.join(elsewhere, ".milestone-config", ".runtime", "driver");
      perIssue(10, 20, 30).forEach((r, i) => {
        fs.mkdirSync(path.join(real, `run-${i}`), { recursive: true });
        fs.writeFileSync(path.join(real, `run-${i}`, `cost-${i}.json`), JSON.stringify(r));
      });
      const repo = path.join(root, "repo");
      fs.mkdirSync(repo);
      if (level === ".milestone-config") {
        fs.symlinkSync(path.join(elsewhere, ".milestone-config"), path.join(repo, ".milestone-config"), "dir");
      } else if (level === ".runtime") {
        fs.mkdirSync(path.join(repo, ".milestone-config"));
        fs.symlinkSync(path.join(elsewhere, ".milestone-config", ".runtime"), path.join(repo, ".milestone-config", ".runtime"), "dir");
      } else {
        fs.mkdirSync(path.join(repo, ".milestone-config", ".runtime"), { recursive: true });
        fs.symlinkSync(real, path.join(repo, ".milestone-config", ".runtime", "driver"), "dir");
      }
      assert.equal(estimate(repo, 1, NOW), null, level);
      assert.equal(estimate(elsewhere, 1, NOW), "about 15 to 25 minutes");
    });
  }
});

// ---- reads only

test("estimate creates and prunes no folder and writes no file", () => {
  withRoot((root) => {
    assert.equal(estimate(root, 1, NOW), null);
    assert.deepEqual(fs.readdirSync(root), []);
    fs.mkdirSync(path.join(root, ".milestone-config"));
    const before = tree(root);
    assert.equal(estimate(root, 1, NOW), null);
    assert.deepEqual(tree(root), before);
  });
  withRoot((root) => {
    putAll(root, perIssue(10, 20, 30));
    // A run folder older than the 30 days that runtime-dir.js keeps stays, and no .gitignore appears.
    const old = put(root, "run-old", "cost-old.json", rec({ minutes: 30, ageMs: 40 * DAY }));
    const t = new Date(NOW - 40 * DAY);
    fs.utimesSync(old, t, t);
    fs.utimesSync(path.dirname(old), t, t);
    const before = tree(root);
    estimate(root, 1, NOW);
    estimate(root, 2, NOW);
    assert.deepEqual(tree(root), before);
    assert.equal(fs.existsSync(path.join(root, ".milestone-config", ".runtime", ".gitignore")), false);
  });
});

test("the source requires node: modules only and never requires runtime-dir.js or calls runtimeDir", () => {
  const src = fs.readFileSync(SOURCE, "utf8");
  const required = [...src.matchAll(/require\(\s*["']([^"']+)["']\s*\)/g)].map((m) => m[1]);
  assert.ok(required.length > 0);
  for (const name of required) assert.match(name, /^node:/, name);
  assert.doesNotMatch(src, /runtimeDir\s*\(/);
  assert.doesNotMatch(src, /require\([^)]*runtime-dir/);
});

// ---- the copies

test("the copier table holds the estimate.js row and both plugins carry an equal copy", () => {
  assert.deepEqual(table["estimate.js"], ["milestone-driver", "milestone-feeder"]);
  const root = path.resolve(__dirname, "..");
  const source = fs.readFileSync(SOURCE);
  for (const plugin of table["estimate.js"]) {
    const copy = path.join(root, "plugins", plugin, "contracts", "estimate.js");
    assert.ok(fs.readFileSync(copy).equals(source), `${plugin} copy differs`);
  }
  assert.deepEqual(findDrift(root).filter((d) => /estimate\.js$/.test(d.path)), []);
});
