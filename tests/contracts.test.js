"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { makeTemp } = require("./helpers/temp.js");
const { spawnSync } = require("node:child_process");

const repoRoot = path.resolve(__dirname, "..");
const { table, copyContracts, findDrift } = require("../scripts/contracts.js");

const files = Object.keys(table);

function readContract(name) {
  return fs.readFileSync(path.join(repoRoot, "contracts", name), "utf8");
}

function scratchRoot(plugins) {
  const root = makeTemp("contracts-test-");
  fs.mkdirSync(path.join(root, "contracts"));
  for (const name of files) {
    fs.copyFileSync(
      path.join(repoRoot, "contracts", name),
      path.join(root, "contracts", name),
    );
  }
  for (const name of plugins) {
    fs.mkdirSync(path.join(root, "plugins", name, ".claude-plugin"), {
      recursive: true,
    });
    fs.writeFileSync(
      path.join(root, "plugins", name, ".claude-plugin", "plugin.json"),
      "{}\n",
    );
  }
  return root;
}

function withRoot(plugins, fn) {
  const root = scratchRoot(plugins);
  try {
    fn(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

const allPlugins = [...new Set(Object.values(table).flat())];

test("every contract file has LF line ends and a final newline, and each .json is two-space JSON", () => {
  for (const name of files) {
    const text = readContract(name);
    assert.ok(!text.includes("\r"), name);
    assert.ok(text.endsWith("\n"), name);
    if (name.endsWith(".json")) {
      assert.equal(
        text,
        JSON.stringify(JSON.parse(text), null, 2) + "\n",
        name,
      );
    }
  }
});

test("labels.json holds the ten labels in order", () => {
  const labels = JSON.parse(readContract("labels.json"));
  assert.deepEqual(
    labels.map((l) => [l.name, l.color]),
    [
      ["blocked", "B60205"],
      ["needs design", "5319E7"],
      ["needs decision", "D93F0B"],
      ["needs review", "0E8A16"],
      ["judgment call", "FBCA04"],
      ["in progress", "1D76DB"],
      ["ui", "5319E7"],
      ["risk:light", "C2E0C6"],
      ["risk:heavy", "B60205"],
      ["md-epic", "FBCA04"],
    ],
  );
  for (const l of labels) {
    assert.deepEqual(Object.keys(l), ["name", "color", "description"]);
    assert.ok(l.description.length > 0, l.name);
  }
  assert.equal(
    labels[0].description,
    "Can't proceed; waiting on something external (unmerged dependency, unverified E2E)",
  );
  assert.equal(
    labels[5].description,
    "Branch open with partial or parked work; not yet done",
  );
});

test("comments.json holds the six openers and three table headers", () => {
  assert.deepEqual(JSON.parse(readContract("comments.json")), {
    openers: {
      parked: "\u{1F534} Parked - ",
      blocked: "\u{1F534} Blocked - ",
      triage: "\u{1F534} Triage",
      resolved: "\u{1F7E2} Resolved",
      decisionLog: "\u{1F4CB} Decision Log",
      handChecks: "## Hand checks",
    },
    tableHeaders: {
      triage: ["Lens / type", "Blocker", "Evidence", "What clears it"],
      resolved: [
        "Original gap",
        "Resolution",
        "Evidence",
        "The edit a builder applies",
      ],
      parked: ["Reason", "Evidence", "What unblocks it"],
    },
  });
});

test("trello.json holds the back-link, checklist name and checklist item", () => {
  assert.deepEqual(JSON.parse(readContract("trello.json")), {
    backLink: "<!-- trello: <card-url> -->",
    checklistName: "Issues",
    checklistItem: "#<n> - <issue title>",
  });
});

test("issue-body.json holds the headings, Design keys, Platform source, Cause, unproven and Controls", () => {
  assert.deepEqual(JSON.parse(readContract("issue-body.json")), {
    headings: [
      "## Summary",
      "## Acceptance criteria",
      "## Design (recorded, consistent)",
      "## Dependencies",
    ],
    designKeys: [
      "Convention followed:",
      "Layer:",
      "Edits:",
      "Edit points:",
      "Calls:",
      "Tests:",
      "Config pointers:",
      "Sites searched:",
    ],
    platformSource: "Platform source:",
    cause: "Cause:",
    causeUnproven: "unproven:",
    controls: "Controls:",
  });
});

test("a copier run writes each file into the plugins in its row and the test sees no drift", () => {
  withRoot(allPlugins, (root) => {
    copyContracts(root);
    for (const [name, plugins] of Object.entries(table)) {
      for (const plugin of plugins) {
        assert.deepEqual(
          fs.readFileSync(
            path.join(root, "plugins", plugin, "contracts", name),
          ),
          fs.readFileSync(path.join(root, "contracts", name)),
        );
      }
    }
    assert.deepEqual(findDrift(root), []);
  });
});

test("a deleted copy and a changed byte are each reported with the copy path", () => {
  withRoot(allPlugins, (root) => {
    copyContracts(root);
    const pairs = Object.entries(table).flatMap(([name, plugins]) =>
      plugins.map((plugin) => `plugins/${plugin}/contracts/${name}`),
    );
    const goneRel = pairs[0];
    const changedRel = pairs[pairs.length - 1];
    fs.rmSync(path.join(root, ...goneRel.split("/")));
    fs.appendFileSync(path.join(root, ...changedRel.split("/")), " ");
    assert.deepEqual(
      findDrift(root).sort((a, b) => a.path.localeCompare(b.path)),
      [
        { path: goneRel, problem: "missing" },
        { path: changedRel, problem: "differs" },
      ].sort((a, b) => a.path.localeCompare(b.path)),
    );
  });
});

test("with no plugin that has a plugin.json the copier writes nothing and no drift is expected", () => {
  withRoot([], (root) => {
    fs.mkdirSync(path.join(root, "plugins"));
    copyContracts(root);
    assert.deepEqual(fs.readdirSync(path.join(root, "plugins")), []);
    assert.deepEqual(findDrift(root), []);
  });
});

test("a missing source throws naming contracts/<file> and writes no copy", () => {
  withRoot(allPlugins, (root) => {
    const missing = files[files.length - 1];
    fs.rmSync(path.join(root, "contracts", missing));
    assert.throws(
      () => copyContracts(root),
      new RegExp(`contracts/${missing.replace(/\./g, "\\.")}`),
    );
    for (const plugin of allPlugins) {
      assert.ok(
        !fs.existsSync(path.join(root, "plugins", plugin, "contracts")),
        plugin,
      );
    }
  });
});

test("a folder without plugin.json and a plugin outside a row receive no copy", () => {
  withRoot(["milestone-bootstrapper"], (root) => {
    fs.mkdirSync(path.join(root, "plugins", "not-a-plugin"));
    copyContracts(root);
    assert.deepEqual(
      fs.readdirSync(path.join(root, "plugins", "not-a-plugin")),
      [],
    );
    const expected = Object.entries(table)
      .filter(([, plugins]) => plugins.includes("milestone-bootstrapper"))
      .map(([name]) => name)
      .sort();
    assert.deepEqual(
      fs
        .readdirSync(
          path.join(root, "plugins", "milestone-bootstrapper", "contracts"),
        )
        .sort(),
      expected,
    );
    assert.deepEqual(findDrift(root), []);
  });
});

test("a second copier run leaves every copy byte-identical", () => {
  withRoot(allPlugins, (root) => {
    copyContracts(root);
    const read = () =>
      Object.entries(table).flatMap(([name, plugins]) =>
        plugins.map((p) =>
          fs.readFileSync(
            path.join(root, "plugins", p, "contracts", name),
            "hex",
          ),
        ),
      );
    const first = read();
    copyContracts(root);
    assert.deepEqual(read(), first);
  });
});

test("a file in a plugin contracts folder that the table does not expect is reported as unexpected", () => {
  withRoot(allPlugins, (root) => {
    copyContracts(root);
    fs.writeFileSync(
      path.join(root, "plugins", "milestone-driver", "contracts", "stray.txt"),
      "x\n",
    );
    assert.deepEqual(findDrift(root), [
      {
        path: "plugins/milestone-driver/contracts/stray.txt",
        problem: "unexpected",
      },
    ]);
  });
});

test("a dotfile in a plugin contracts folder is ignored and another unexpected file is reported", () => {
  withRoot(allPlugins, (root) => {
    copyContracts(root);
    const dir = path.join(root, "plugins", "milestone-driver", "contracts");
    fs.writeFileSync(path.join(dir, ".DS_Store"), "x");
    fs.writeFileSync(path.join(dir, "stray.txt"), "x\n");
    assert.deepEqual(findDrift(root), [
      {
        path: "plugins/milestone-driver/contracts/stray.txt",
        problem: "unexpected",
      },
    ]);
  });
});

test("a file in contracts/ with no table row is reported, a dotfile and a folder are not", () => {
  withRoot(allPlugins, (root) => {
    copyContracts(root);
    const dir = path.join(root, "contracts");
    fs.writeFileSync(path.join(dir, "zz.txt"), "x\n");
    fs.writeFileSync(path.join(dir, "aa.txt"), "x\n");
    fs.writeFileSync(path.join(dir, ".DS_Store"), "x");
    fs.mkdirSync(path.join(dir, "sub"));
    assert.deepEqual(findDrift(root), [
      { path: "contracts/aa.txt", problem: "no table row" },
      { path: "contracts/zz.txt", problem: "no table row" },
    ]);
  });
});

test("a missing contracts folder lists no file without a row", () => {
  withRoot([], (root) => {
    fs.rmSync(path.join(root, "contracts"), { recursive: true });
    assert.deepEqual(
      findDrift(root).filter((d) => d.problem === "no table row"),
      [],
    );
  });
});

test("the script never calls process.exit", () => {
  assert.doesNotMatch(
    fs.readFileSync(path.join(repoRoot, "scripts", "contracts.js"), "utf8"),
    /process\.exit\(/,
  );
});

test("a failed copy exits 1 with one stderr line and an empty stdout", () => {
  withRoot(allPlugins, (root) => {
    fs.mkdirSync(path.join(root, "scripts"));
    fs.copyFileSync(
      path.join(repoRoot, "scripts", "contracts.js"),
      path.join(root, "scripts", "contracts.js"),
    );
    fs.rmSync(path.join(root, "contracts", files[0]));
    const r = spawnSync(
      process.execPath,
      [path.join(root, "scripts", "contracts.js")],
      { encoding: "utf8" },
    );
    assert.equal(r.status, 1);
    assert.equal(r.stdout, "");
    assert.equal(r.stderr, `missing source contracts/${files[0]}\n`);
  });
});

test("findDrift reports a missing source once, does not throw, and still reports the other drift", () => {
  withRoot(allPlugins, (root) => {
    copyContracts(root);
    const missing = files[files.length - 1];
    fs.rmSync(path.join(root, "contracts", missing));
    const goneRel = `plugins/${table[files[0]][0]}/contracts/${files[0]}`;
    fs.rmSync(path.join(root, ...goneRel.split("/")));
    const drift = findDrift(root);
    assert.deepEqual(
      drift.filter((d) => d.problem === "missing source"),
      [{ path: `contracts/${missing}`, problem: "missing source" }],
    );
    assert.deepEqual(
      drift.filter((d) => d.problem !== "missing source"),
      [{ path: goneRel, problem: "missing" }],
    );
  });
});

test("findDrift reports a copy that is no regular file and does not throw", () => {
  withRoot(allPlugins, (root) => {
    copyContracts(root);
    const rel = `plugins/${allPlugins[0]}/contracts/${files[0]}`;
    const dest = path.join(root, rel);
    fs.rmSync(dest);
    fs.mkdirSync(dest);
    assert.deepEqual(
      findDrift(root).filter((d) => d.path === rel),
      [{ path: rel, problem: "not a file" }],
    );
  });
});

test("copyContracts deletes an unexpected regular file and keeps a dotfile, a folder and a link", () => {
  withRoot(allPlugins, (root) => {
    const dir = path.join(root, "plugins", allPlugins[0], "contracts");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "stale.json"), "{}\n");
    fs.writeFileSync(path.join(dir, ".hidden"), "x\n");
    fs.mkdirSync(path.join(dir, "folder"));
    let linked = true;
    try {
      fs.symlinkSync(
        path.join(root, "contracts", files[0]),
        path.join(dir, "link.json"),
      );
    } catch {
      linked = false;
    }
    copyContracts(root);
    assert.ok(!fs.existsSync(path.join(dir, "stale.json")));
    assert.ok(fs.existsSync(path.join(dir, ".hidden")));
    assert.ok(fs.existsSync(path.join(dir, "folder")));
    const left = findDrift(root).filter((d) => d.problem === "unexpected");
    const rel = (n) => `plugins/${allPlugins[0]}/contracts/${n}`;
    assert.deepEqual(
      left.map((d) => d.path),
      linked ? [rel("folder"), rel("link.json")] : [rel("folder")],
    );
  });
});

test("copyContracts deletes nothing through a linked plugin contracts folder", () => {
  withRoot(allPlugins, (root) => {
    const dir = path.join(root, "plugins", allPlugins[0], "contracts");
    try {
      fs.symlinkSync(path.join(root, "contracts"), dir, "dir");
    } catch {
      return;
    }
    fs.writeFileSync(path.join(root, "contracts", "stale.json"), "{}\n");
    copyContracts(root);
    assert.ok(fs.existsSync(path.join(root, "contracts", "stale.json")));
    for (const name of files)
      assert.ok(fs.existsSync(path.join(root, "contracts", name)), name);
  });
});

test("copyContracts replaces a linked copy with a regular file and writes nothing through the link", () => {
  withRoot(allPlugins, (root) => {
    const plugin = allPlugins[0];
    const file = files.find((f) => table[f].includes(plugin));
    const dir = path.join(root, "plugins", plugin, "contracts");
    const target = path.join(root, "target.txt");
    fs.writeFileSync(target, "keep\n");
    fs.mkdirSync(dir, { recursive: true });
    try {
      fs.symlinkSync(target, path.join(dir, file));
    } catch {
      return;
    }
    copyContracts(root);
    const st = fs.lstatSync(path.join(dir, file));
    assert.ok(st.isFile() && !st.isSymbolicLink());
    assert.equal(fs.readFileSync(target, "utf8"), "keep\n");
    assert.equal(
      fs.readFileSync(path.join(dir, file), "utf8"),
      readContract(file),
    );
  });
});

test("copyContracts throws on a folder at a copy's path before it deletes or copies anything", () => {
  withRoot(allPlugins, (root) => {
    const plugin = allPlugins[0];
    const file = files.find((f) => table[f].includes(plugin));
    const dir = path.join(root, "plugins", plugin, "contracts");
    fs.mkdirSync(path.join(dir, file), { recursive: true });
    fs.writeFileSync(path.join(dir, "stale.json"), "{}\n");
    assert.throws(() => copyContracts(root), {
      message: `plugins/${plugin}/contracts/${file} is a folder`,
    });
    assert.deepEqual(fs.readdirSync(dir).sort(), [file, "stale.json"].sort());
    assert.deepEqual(fs.readdirSync(path.join(root, "plugins", plugin)), [
      ".claude-plugin",
      "contracts",
    ]);
  });
});

test("the contracts command exits 1 naming the path of a folder at a copy's path", () => {
  withRoot(allPlugins, (root) => {
    const plugin = allPlugins[0];
    const file = files.find((f) => table[f].includes(plugin));
    fs.mkdirSync(path.join(root, "plugins", plugin, "contracts", file), {
      recursive: true,
    });
    fs.mkdirSync(path.join(root, "scripts"));
    fs.copyFileSync(
      path.join(repoRoot, "scripts", "contracts.js"),
      path.join(root, "scripts", "contracts.js"),
    );
    const r = spawnSync(
      process.execPath,
      [path.join(root, "scripts", "contracts.js")],
      { encoding: "utf8" },
    );
    assert.equal(r.status, 1);
    assert.equal(r.stderr, `plugins/${plugin}/contracts/${file} is a folder\n`);
  });
});

test("copyContracts replaces a differently cased stale copy, whatever the disk", () => {
  withRoot(allPlugins, (root) => {
    const dir = path.join(root, "plugins", allPlugins[0], "contracts");
    fs.mkdirSync(dir, { recursive: true });
    const lower = files.find((f) => table[f].includes(allPlugins[0]));
    const upper = lower[0].toUpperCase() + lower.slice(1);
    fs.writeFileSync(path.join(dir, upper), "stale\n");
    copyContracts(root);
    const names = fs.readdirSync(dir);
    assert.ok(names.includes(lower), names.join());
    assert.ok(!names.includes(upper), names.join());
  });
});

test("copyContracts with a missing source deletes nothing", () => {
  withRoot(allPlugins, (root) => {
    const dir = path.join(root, "plugins", allPlugins[0], "contracts");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "stale.json"), "{}\n");
    fs.rmSync(path.join(root, "contracts", files[0]));
    assert.throws(() => copyContracts(root), /missing source/);
    assert.ok(fs.existsSync(path.join(dir, "stale.json")));
  });
});

test("the repo has no drift", () => {
  const drift = findDrift(repoRoot);
  assert.deepEqual(
    drift,
    [],
    `${drift.map((d) => `${d.path}: ${d.problem}`).join("\n")}\nan unexpected folder or link, and a folder at a copy's path, are removed by hand, an unexpected file is removed by node scripts/contracts.js, a file with no table row gets one in scripts/contracts.js, every other drift is fixed by node scripts/contracts.js`,
  );
});

// No plugin reads another's folder, so each plugin carries its own copy and
// this test is what keeps the two from drifting.
test("the two trello-tools.md copies are byte-equal", () => {
  const copies = [
    "plugins/milestone-driver/skills/solve-milestone/references/trello-tools.md",
    "plugins/milestone-feeder/skills/create/references/trello-tools.md",
  ];
  for (const rel of copies) {
    assert.ok(fs.existsSync(path.join(repoRoot, rel)), `${rel} is missing`);
  }
  const [a, b] = copies.map((rel) => fs.readFileSync(path.join(repoRoot, rel)));
  assert.ok(
    a.equals(b),
    `${copies[0]} and ${copies[1]} differ, copy one over the other`,
  );
});
