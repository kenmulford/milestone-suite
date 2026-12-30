"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

const { repoPool, cleanEnv } = require("../../../../tests/helpers/repo.js");
const { tempPool } = require("../../../../tests/helpers/temp.js");

const support = require("./support.js");

const REASON =
  "milestone-driver: tests run at the gate, so the implementer does not run device or end-to-end tests. Write the test, finish the build and return. scripts/destination.js is the one way to run a device test.";
const IMPLEMENTER = "milestone-driver:implementer";
const RUNNER = path.join(support.PLUGIN, "scripts", "destination.js");
const PROFILE = { integrationBranch: "develop", protectedBranch: "main", sourceGlobs: ["src/**"], testsAtEnd: true };

const newRepo = repoPool();
const temp = tempPool();

function addFiles(root, files) {
  for (const rel of files) {
    const file = path.join(root, ...rel.split("/"));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "#!/bin/sh\n");
  }
}

function project(keys = {}, files = []) {
  const repo = newRepo();
  support.writeProfile(repo.root, { ...PROFILE, ...keys });
  addFiles(repo.root, files);
  return repo;
}

const destinations = (...commands) => Object.fromEntries(commands.map((cmd, i) => [`Test ${i + 1}`, { cmd }]));

const payloadOf = (root, command, extra = {}) => ({
  tool_name: "Bash",
  tool_input: { command },
  cwd: root,
  agent_id: "a1",
  agent_type: IMPLEMENTER,
  ...extra,
});

function hook(root, payload, { plugin, input } = {}) {
  const { command, args } = support.hookCommand("PreToolUse", "Bash", plugin);
  const r = spawnSync(command, args, {
    cwd: root,
    env: support.envOf(cleanEnv(), { CLAUDE_PROJECT_DIR: root }),
    encoding: "utf8",
    input: input === undefined ? JSON.stringify(payload) : input,
  });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

function denied(r, label) {
  assert.equal(r.status, 0, `${label}: ${r.stderr}`);
  assert.equal(r.stderr, "", label);
  assert.notEqual(r.stdout, "", `not denied: ${label}`);
  assert.deepEqual(
    JSON.parse(r.stdout),
    { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: REASON } },
    label,
  );
}

function passes(r, label) {
  assert.equal(r.status, 0, `${label}: ${r.stderr}`);
  assert.equal(r.stdout + r.stderr, "", `not passed: ${label}`);
}

function refuses(root, commands, options) {
  for (const command of commands) denied(hook(root, payloadOf(root, command), options), command);
}

function allows(root, commands, options) {
  for (const command of commands) passes(hook(root, payloadOf(root, command), options), command);
}

test("hooks.json holds one PreToolUse entry for device-tests, with the matcher Bash, in exec form and with no onFailure", () => {
  const file = JSON.parse(fs.readFileSync(path.join(support.HOOKS, "hooks.json"), "utf8"));
  const groups = file.hooks.PreToolUse.filter((g) => g.hooks.some((h) => (h.args || []).includes("device-tests")));
  assert.deepEqual(groups, [
    {
      matcher: "Bash",
      hooks: [{ type: "command", command: "node", args: ["${CLAUDE_PLUGIN_ROOT}/hooks/guard.js", "device-tests"] }],
    },
  ]);
});

test("only a subagent of the exact implementer type is judged, and only where testsAtEnd is true", () => {
  const { root } = project();
  const command = "xcodebuild test";
  denied(hook(root, payloadOf(root, command)), "implementer");
  for (const extra of [
    { agent_id: undefined },
    { agent_id: undefined, agent_type: undefined },
    { agent_id: "" },
    { agent_id: 5 },
    { agent_type: undefined },
    { agent_type: "milestone-driver:reviewer" },
    { agent_type: "general-purpose" },
    { agent_type: `${IMPLEMENTER}2` },
    { agent_type: "milestone-driver:Implementer" },
  ]) {
    passes(hook(root, payloadOf(root, command, extra)), JSON.stringify(extra));
  }
  for (const testsAtEnd of [false, undefined]) {
    const off = project({ testsAtEnd, e2eTestCmd: "maestro test flows" });
    allows(off.root, [command, "xcrun simctl list", "maestro test flows"]);
  }
});

test("simctl is denied with any arguments, run directly, by an absolute path or through xcrun and its options", () => {
  const { root } = project();
  refuses(root, [
    "simctl",
    "simctl list devices",
    "/Applications/Xcode.app/Contents/Developer/usr/bin/simctl boot phone",
    "xcrun simctl list",
    "/usr/bin/xcrun simctl shutdown all",
    "xcrun --sdk iphonesimulator simctl list",
    "xcrun -sdk iphoneos simctl list",
    "xcrun --toolchain swift simctl list",
    "xcrun -toolchain swift simctl list",
    "xcrun --verbose simctl list",
  ]);
});

test("the xcodebuild actions test and test-without-building are denied, and a build passes", () => {
  const { root } = project();
  refuses(root, [
    "xcodebuild test",
    "xcodebuild -scheme App test",
    'xcodebuild -scheme App -destination "platform=iOS Simulator,name=Phone" test',
    "xcodebuild test-without-building -xctestrun app.xctestrun",
    "xcodebuild -scheme test test",
    "xcrun xcodebuild test",
    "xcrun --sdk iphonesimulator xcodebuild -scheme App test-without-building",
    "/usr/bin/xcodebuild test",
  ]);
  allows(root, [
    "xcodebuild build",
    "xcodebuild -scheme App build-for-testing",
    "xcodebuild -scheme test build",
    "xcodebuild -target test build",
    "xcodebuild -configuration test build",
    "xcodebuild -testPlan test build",
    "xcodebuild -derivedDataPath test build",
    "xcrun xcodebuild -showBuildSettings",
  ]);
});

test("e2eTestCmd and each testDestinations cmd are denied with further arguments, cut before a variable", () => {
  const { root } = project({
    e2eTestCmd: "maestro test flows $MILESTONE_TESTS",
    testDestinations: destinations(
      "npm run e2e -- --device phone $MILESTONE_TESTS",
      "cd app && detox test -c tablet 2>&1 | tee detox.log",
      'DEVICE=1 env MODE=ci nohup appium run "suite one"',
    ),
  });
  refuses(root, [
    "maestro test flows",
    "maestro test flows Login.yaml",
    "maestro test flows $MILESTONE_TESTS",
    "npm run e2e -- --device phone",
    "npm run e2e -- --device phone Suite/login",
    "detox test -c tablet",
    "cd app && detox test -c tablet --headless",
    "cd app && detox test -c tablet 2>&1 | tee detox.log",
    "appium run 'suite one' --retry",
  ]);
  allows(root, ["maestro --version", "maestro test other", "npm run build", "detox build -c tablet", "tee detox.log", "appium run suite one"]);
});

test("a setup part of a configured command passes alone, and the command run whole is denied", () => {
  const { root } = project({ e2eTestCmd: "npm run build && cd app && maestro test flows" });
  refuses(root, [
    "npm run build && cd app && maestro test flows",
    "npm run build && maestro test flows --debug",
    "npm run build 2>&1 | tail -5 && cd app && maestro test flows",
  ]);
  allows(root, ["npm run build", "cd app && npm run build"]);
});

test("a configured xcodebuild build beside another test runner is compared with all its parts, and a command of xcodebuild parts alone is not", () => {
  const mixed = project({ e2eTestCmd: "xcodebuild -scheme App build && maestro test flows" });
  refuses(mixed.root, [
    "xcodebuild -scheme App build && maestro test flows",
    "xcodebuild -scheme App build && maestro test flows --debug",
    "xcrun xcodebuild -scheme App build && maestro test flows",
  ]);
  allows(mixed.root, ["xcodebuild -scheme App build"]);
  const only = project({
    e2eTestCmd: "cd app && xcodebuild -scheme App build && xcodebuild -scheme App test | xcpretty",
    testDestinations: destinations("xcrun simctl boot phone"),
  });
  allows(only.root, ["xcodebuild -scheme App build", "xcpretty"]);
  refuses(only.root, ["xcodebuild -scheme App test"]);
});

const SCRIPTS = ["scripts/e2e.sh", "scripts/device.sh", "app/run-e2e.sh", "scripts/other.sh", "myscripts/e2e.sh"];

test("a script file that a configured command names is denied run directly or after a launcher, by a relative or an absolute path", () => {
  const repo = project(
    {
      e2eTestCmd: "bash scripts/e2e.sh --ci $MILESTONE_TESTS",
      testDestinations: destinations("cd app && ./run-e2e.sh $MILESTONE_TESTS", "./scripts/device.sh --only $MILESTONE_TESTS"),
    },
    SCRIPTS,
  );
  const { root } = repo;
  const launchers = ["node", "npm", "npx", "pnpm", "yarn", "zsh", "bash", "sh", "swift", "python", "python3", "./gradlew", "./mvnw", "node_modules/.bin/tsx"];
  refuses(root, [
    ...launchers.map((launcher) => `${launcher} scripts/e2e.sh`),
    "scripts/e2e.sh",
    "./scripts/e2e.sh Suite/login",
    "bash -x ./scripts/e2e.sh",
    "/bin/bash scripts/e2e.sh",
    `"${root}/scripts/e2e.sh"`,
    `bash "${repo.worktree}/scripts/e2e.sh" --other`,
    "scripts/device.sh",
    "zsh scripts/device.sh --all",
    "app/run-e2e.sh",
    `sh "${repo.worktree}/app/run-e2e.sh"`,
  ]);
  allows(root, [
    "cat scripts/e2e.sh",
    "git add scripts/e2e.sh app/run-e2e.sh",
    "ruby scripts/e2e.sh",
    "bun scripts/e2e.sh",
    "sh -c scripts/e2e.sh",
    "bash -lc scripts/e2e.sh",
    "bash scripts/other.sh",
    "bash myscripts/e2e.sh",
  ]);
});

test("a configured script that is no existing file below the repo is not matched as a script file", () => {
  const { root } = project({ e2eTestCmd: "bash scripts/gone.sh" });
  refuses(root, ["bash scripts/gone.sh"]);
  allows(root, ["sh scripts/gone.sh", "scripts/gone.sh"]);
});

test("a program name alone is never a match", () => {
  const { root } = project({
    e2eTestCmd: "node $E2E_RUNNER",
    testDestinations: destinations("npm $E2E", "swift $ARGS", "zsh $S", "bash $S", "python manage.py $SUITE", "./gradlew $TASK", "$RUNNER test"),
  });
  allows(root, [
    "node other.js",
    "npm run build",
    "swift build",
    "zsh x.sh",
    "bash x.sh",
    "python manage.py runserver",
    "./gradlew assembleDebug",
    "make test",
  ]);
  const other = project(
    { e2eTestCmd: "node scripts/e2e.js", testDestinations: destinations("swift test --filter E2E", "npx playwright test") },
    ["scripts/e2e.js"],
  );
  allows(other.root, ["node other.js", "npm run build", "zsh x.sh", "bash x.sh", "swift build", "npx tsc"]);
});

test("a build wrapper is a launcher and never a script file, and matches by an absolute path", () => {
  const files = ["gradlew", "mvnw", "manage.py", "artisan", "node_modules/.bin/detox", "node_modules/jest/bin/jest.js"];
  const { root } = project(
    {
      e2eTestCmd: "./gradlew connectedAndroidTest",
      testDestinations: destinations(
        "python manage.py test",
        "./mvnw verify -Pe2e",
        "php artisan dusk",
        "./node_modules/.bin/detox test",
        "node node_modules/jest/bin/jest.js --config e2e.json",
      ),
    },
    files,
  );
  refuses(root, [
    "./gradlew connectedAndroidTest",
    "./gradlew connectedAndroidTest --info",
    `"${root}/gradlew" connectedAndroidTest`,
    `python "${root}/manage.py" test`,
    "python ./manage.py test app",
    `"${root}/mvnw" verify -Pe2e`,
    "php artisan dusk --group=login",
    `"${root}/node_modules/.bin/detox" test -c ios`,
    `node "${root}/node_modules/jest/bin/jest.js" --config e2e.json`,
  ]);
  allows(root, [
    "./gradlew assembleDebug",
    "./gradlew testDebugUnitTest --tests X",
    "./gradlew",
    "cat gradlew",
    "python manage.py migrate",
    "./mvnw package",
    "php artisan migrate",
    "./node_modules/.bin/detox build",
    "node node_modules/jest/bin/jest.js --config unit.json",
    "node_modules/jest/bin/jest.js",
  ]);
});

test("with no e2eTestCmd and no testDestinations, simctl and the xcodebuild test actions are still denied and every other command passes", () => {
  const { root } = project({}, ["scripts/e2e.sh"]);
  refuses(root, ["simctl list", "xcodebuild test", "xcodebuild test-without-building"]);
  allows(root, ["maestro test flows", "npm test", "bash scripts/e2e.sh", "xcodebuild build", "./gradlew connectedAndroidTest"]);
});

test("a test run is denied after an operator, behind a prefix, by an absolute path and across joined lines", () => {
  const { root } = project({ e2eTestCmd: "maestro test flows" });
  refuses(root, [
    "true && xcodebuild test",
    "true; xcodebuild test",
    "false || xcodebuild test",
    "yes | xcodebuild test",
    "sleep 1 & xcodebuild test",
    "true\nxcodebuild test",
    "true\r\nxcodebuild test",
    "CI=1 xcodebuild test",
    "env CI=1 xcodebuild test",
    "env -i PATH=/usr/bin xcodebuild test",
    "env -u CI xcodebuild test",
    "/usr/bin/env /usr/bin/xcodebuild test",
    "time xcodebuild test",
    "time -p simctl list",
    "nohup xcodebuild test &",
    "xcodebuild -scheme App \\\n  test",
    "xco\\\ndebuild test",
    "xcodebuild test 2>&1 | tail -5",
    "xcodebuild >build.log test",
    "xcodebuild -scheme App test > out.log",
    "diff <(ls a) <(ls b); xcodebuild test",
    "cat <<EOF\nnotes\nEOF\nxcodebuild test",
    "ls # listing\nxcodebuild test",
    'echo "done $(date)" && xcodebuild test',
    "true && maestro test flows",
    "true; CI=1 maestro test flows",
    "false || env maestro test flows",
    "yes | maestro test flows",
    "echo\ntime maestro test flows",
    "nohup /usr/local/bin/maestro test flows",
    "maestro test \\\n  flows",
  ]);
});

test("a command that only names these words as data passes", () => {
  const { root } = project({ e2eTestCmd: "maestro test flows" }, ["scripts/e2e.sh"]);
  allows(root, [
    "grep xcodebuild build.log",
    "grep -r simctl .",
    "which xcodebuild",
    "git add scripts/e2e.sh",
    "cat scripts/e2e.sh",
    'echo "x && xcodebuild test"',
    "echo 'x; simctl list'",
    "echo $'it\\'s && xcodebuild test'",
    'git commit -m "run && maestro test flows"',
    "echo \\; xcodebuild test",
    "cat <<'EOF' > notes.txt\nxcodebuild test\nsimctl list\nmaestro test flows\nEOF",
    "cat <<-EOF\n\txcodebuild test\n\tEOF",
    "git commit -m \"$(cat <<'EOF'\nIt's done\n&& xcodebuild test\nEOF\n)\"",
    "ls # && xcodebuild test",
    "# xcodebuild test",
    "xcrun --find simctl",
    "xcrun -f xcodebuild",
    "echo $(date; xcodebuild test)",
    "echo `date; xcodebuild test`",
    "(cd app && xcodebuild test)",
    'sh -c "xcodebuild test"',
  ]);
});

test("a command that runs the plugin's own destination.js passes whatever its selectors, and only that part of a chain", () => {
  const { root } = project();
  const call = `node "${RUNNER}" run --repo "${root}" --test "xcodebuild test" --test Suite/simctl`;
  allows(root, [call, `${call} 2>&1 | tail -1`]);
  refuses(root, [`${call} && xcodebuild test`]);
});

test("the plugin's destination.js passes before any other rule, and another destination.js does not", () => {
  const { root } = project({ e2eTestCmd: "node scripts/destination.js" }, ["scripts/destination.js"]);
  refuses(root, ["node scripts/destination.js run --test a"]);
  support.copyPlugin(root);
  const options = { plugin: root };
  allows(root, ["node scripts/destination.js run --test a", `node "${root}/scripts/destination.js" run --test a`], options);
  refuses(root, ["bash scripts/destination.js"], options);
});

test("the rule holds in a fix round as in a build, because the mode takes no phase", () => {
  const repo = project({ e2eTestCmd: "maestro test flows" });
  for (const command of ["maestro test flows", "xcodebuild test"]) {
    denied(hook(repo.root, payloadOf(repo.worktree, command)), command);
  }
});

test("an unreadable payload, a command that is no string, a missing or rejected profile and a thrown error all pass", () => {
  const { root } = project();
  for (const input of ["{", "", "[]", "null", "5", "{}"]) passes(hook(root, null, { input }), input);
  for (const tool_input of [undefined, null, {}, { command: 5 }, { command: ["xcodebuild", "test"] }]) {
    passes(hook(root, payloadOf(root, "x", { tool_input })), JSON.stringify(tool_input));
  }
  for (const profile of [null, "not json", "[]", { ...PROFILE, testsAtEnd: "true" }, { testsAtEnd: true }]) {
    const dir = temp("guard-device-noprofile-");
    if (profile !== null) support.writeProfile(dir, profile);
    allows(dir, ["xcodebuild test"]);
  }
  const plugin = temp("guard-device-plugin-");
  support.copyPlugin(plugin, { readConfig: false });
  allows(root, ["xcodebuild test"], { plugin });
  support.copyReadConfig(plugin);
  refuses(root, ["xcodebuild test"], { plugin });
});
