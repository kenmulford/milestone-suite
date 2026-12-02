"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { parse, render } = require("../contracts/md-epic-order.js");

const OPEN = "```md-epic-order";
const CLOSE = "```";

function block(...lines) {
  return [OPEN, ...lines, CLOSE, ""].join("\n");
}

test("render emits the fence, one number line per entry, the close fence and a final newline", () => {
  assert.equal(
    render([25, 26, 31]),
    "```md-epic-order\nnumber: 25\nnumber: 26\nnumber: 31\n```\n",
  );
});

test("parse(render(list)) returns the list", () => {
  assert.deepEqual(parse(render([25, 26, 31])), [25, 26, 31]);
});

test("parse ignores prose before and after one block and keeps block order", () => {
  const body = `Intro text\n\n${block("number: 9", "number: 3")}\nTrailing text\n`;
  assert.deepEqual(parse(body), [9, 3]);
});

test("parse ignores ASCII-whitespace-only interior lines and counts them in positions", () => {
  assert.deepEqual(parse(block("", "number: 4", " \t ", "number: 5")), [4, 5]);
  assert.throws(() => parse(block("", "number: 4", " \t ", "bad")), {
    message: "malformed line at position 4: 'bad'",
  });
});

test("parse accepts number: 0", () => {
  assert.deepEqual(parse(block("number: 0")), [0]);
});

test("parse accepts the largest safe integer and rejects the next one", () => {
  assert.deepEqual(parse(block(`number: ${Number.MAX_SAFE_INTEGER}`)), [
    Number.MAX_SAFE_INTEGER,
  ]);
  const over = "9007199254740992";
  assert.throws(() => parse(block(`number: ${over}`)), {
    message: `malformed line at position 1: 'number: ${over}'`,
  });
});

for (const line of [
  "number: 007",
  "number: +5",
  "number: -3",
  "number: abc",
  "Number: 5",
  "number:5",
  "number: 5 ",
]) {
  test(`parse rejects '${line}'`, () => {
    assert.throws(() => parse(block(line)), {
      message: `malformed line at position 1: '${line}'`,
    });
  });
}

test("parse throws on an empty block and on a block of blank lines only", () => {
  assert.throws(() => parse(block()), { message: "empty md-epic-order block" });
  assert.throws(() => parse(block("", "  ", "")), {
    message: "empty md-epic-order block",
  });
});

test("parse throws when no line is exactly the open fence", () => {
  assert.throws(() => parse("just prose\n"), {
    message: "no md-epic-order block found",
  });
  assert.throws(() => parse(""), { message: "no md-epic-order block found" });
  assert.throws(() => parse(`${OPEN} \nnumber: 1\n${CLOSE}\n`), {
    message: "no md-epic-order block found",
  });
});

test("parse skips a block quoted in a longer fence and reads the next one", () => {
  for (const fence of ["````", "`````md", "~~~~", "   ````"]) {
    const quoted = [
      fence,
      OPEN,
      "number: 1",
      CLOSE,
      fence.trim().replace(/md$/, ""),
    ].join("\n");
    const body = `${quoted}\n${block("number: 2")}`;
    assert.deepEqual(parse(body), [2], JSON.stringify(fence));
  }
});

test("parse throws no block found when the only block is quoted, and an unclosed longer fence hides what follows", () => {
  const closed = ["````", OPEN, "number: 1", CLOSE, "````", ""].join("\n");
  assert.throws(() => parse(closed), {
    message: "no md-epic-order block found",
  });
  const unclosed = ["````", "text", block("number: 1")].join("\n");
  assert.throws(() => parse(unclosed), {
    message: "no md-epic-order block found",
  });
});

test("a longer fence closes only on the same character, at least as long, with nothing after it", () => {
  const wrongChar = ["````", "~~~~", OPEN, "number: 1", CLOSE, ""].join("\n");
  assert.throws(() => parse(wrongChar), {
    message: "no md-epic-order block found",
  });
  const tooShort = ["`````", "````", OPEN, "number: 1", CLOSE, ""].join("\n");
  assert.throws(() => parse(tooShort), {
    message: "no md-epic-order block found",
  });
  const trailing = ["````", "```` x", OPEN, "number: 1", CLOSE, ""].join("\n");
  assert.throws(() => parse(trailing), {
    message: "no md-epic-order block found",
  });
  const closes = ["````", "````  ", block("number: 3")].join("\n");
  assert.deepEqual(parse(closes), [3]);
  const tildeInfo = ["~~~~ a`b", OPEN, "number: 1", CLOSE, "~~~~", ""].join(
    "\n",
  );
  assert.throws(() => parse(tildeInfo), {
    message: "no md-epic-order block found",
  });
  const backtickInfo = ["```` a`b", block("number: 4")].join("\n");
  assert.deepEqual(parse(backtickInfo), [4]);
});

test("a fence of three opens and closes by the CommonMark rules, so a block after a closed fence is read", () => {
  const afterMixed = ["```text", "~~~~", "```", block("number: 5")].join("\n");
  assert.deepEqual(parse(afterMixed), [5]);
  const longerClose = ["```text", "code", "````", block("number: 6")].join(
    "\n",
  );
  assert.deepEqual(parse(longerClose), [6]);
});

test("a block quoted in a fence of three is not read, and a fence line with a trailing space opens nothing readable", () => {
  for (const fence of ["~~~", "```md"]) {
    const quoted = [fence, OPEN, "number: 1", CLOSE, fence.slice(0, 3), ""];
    assert.throws(() => parse(quoted.join("\n")), {
      message: "no md-epic-order block found",
    });
  }
  const spaced = [`${OPEN} `, "number: 1", CLOSE, ""].join("\n");
  assert.throws(() => parse(spaced), {
    message: "no md-epic-order block found",
  });
});

test("parse throws on an unterminated fence naming the open fence line", () => {
  assert.throws(() => parse(`prose\n\n${OPEN}\nnumber: 1\n`), {
    message: "unterminated md-epic-order fence opened at line 3",
  });
});

test("parse throws on every title line", () => {
  assert.throws(() => parse(block("number: 1", "title: Next")), {
    message: "malformed line at position 2: 'title: Next'",
  });
});

test("parse throws on a non-breaking-space line", () => {
  assert.throws(() => parse(block("number: 1", " ")), {
    message: "malformed line at position 2: ' '",
  });
});

test("parse stops at the first malformed line and reads nothing after it", () => {
  assert.throws(() => parse(`${OPEN}\nnumber: 1\nbad\nnumber: 2\n`), {
    message: "malformed line at position 2: 'bad'",
  });
});

test("parse reads the first block when a body holds two", () => {
  assert.deepEqual(parse(`${block("number: 1")}\n${block("number: 2")}`), [1]);
});

test("parse tolerates CRLF line endings", () => {
  assert.deepEqual(parse(render([7, 8]).replace(/\n/g, "\r\n")), [7, 8]);
});

test("render throws on an empty list and on an entry that is not a non-negative safe integer", () => {
  assert.throws(() => render([]));
  for (const bad of [
    -1,
    1.5,
    NaN,
    Infinity,
    Number.MAX_SAFE_INTEGER + 1,
    "5",
    null,
    undefined,
  ]) {
    assert.throws(() => render([1, bad]), `entry ${String(bad)}`);
  }
});

test("parse throws on the second line holding the same number and counts interior lines from 1", () => {
  assert.throws(() => parse(block("number: 4", "number: 5", "number: 4")), {
    message: "repeated number 4 at position 3",
  });
  assert.throws(() => parse(block("number: 4", "", "number: 4")), {
    message: "repeated number 4 at position 3",
  });
  assert.throws(() => parse(block("number: 0", "number: 0")), {
    message: "repeated number 0 at position 2",
  });
});

test("parse reports a repeat before a later malformed line and a malformed line before the repeat", () => {
  assert.throws(() => parse(block("number: 1", "number: 1", "bad")), {
    message: "repeated number 1 at position 2",
  });
  assert.throws(() => parse(block("number: 1", "bad", "number: 1")), {
    message: "malformed line at position 2: 'bad'",
  });
});

test("render throws on a list holding a number twice, after the type and range checks", () => {
  assert.throws(() => render([3, 4, 3]), { message: "repeated entry: 3" });
  assert.throws(() => render([1, 1, 2, 2]), { message: "repeated entry: 1" });
  assert.throws(() => render([1, 1, -1]), {
    message: "entry must be a non-negative safe integer: -1",
  });
});

test("parse and render give the same result as before for distinct numbers", () => {
  assert.deepEqual(
    parse(block("number: 3", "number: 1", "number: 2")),
    [3, 1, 2],
  );
  assert.equal(render([3, 1, 2]), block("number: 3", "number: 1", "number: 2"));
});

const lines = (...l) => l.join("\n");

test("parse skips a block inside an HTML comment and returns the visible block", () => {
  const hidden = lines("<!--", OPEN, "number: 9", CLOSE, "-->");
  assert.deepEqual(parse(`${hidden}\n${block("number: 1", "number: 2")}`), [
    1, 2,
  ]);
  assert.deepEqual(
    parse(`   <!-- note\n${OPEN}\nnumber: 9\n${CLOSE}\n   done -->\n${block("number: 1")}`),
    [1],
  );
});

test("parse of a block only inside an HTML comment finds no block", () => {
  const hidden = lines("<!--", OPEN, "number: 9", CLOSE, "-->", "");
  assert.throws(() => parse(hidden), {
    message: "no md-epic-order block found",
  });
});

test("a one-line comment above the block, and text before <!--, change nothing", () => {
  assert.deepEqual(parse(`<!-- note -->\n${block("number: 1")}`), [1]);
  assert.deepEqual(parse(`text <!--\n${block("number: 1")}`), [1]);
  assert.deepEqual(parse(`    <!--\n${block("number: 1")}`), [1]);
});

test("a <!--> line closes itself, so it hides nothing below it", () => {
  assert.deepEqual(parse(`<!-->\n${block("number: 1")}`), [1]);
});

test("an unclosed comment above the block hides the rest and the parse fails", () => {
  assert.throws(() => parse(`<!-- never closed\n${block("number: 1")}`), {
    message: "no md-epic-order block found",
  });
});

test("a <!-- line inside a quoting fence hides nothing", () => {
  assert.deepEqual(
    parse(`~~~\n<!--\n~~~\n${block("number: 1")}`),
    [1],
  );
  assert.deepEqual(
    parse(`\`\`\`\`\n<!--\n\`\`\`\`\n${block("number: 1")}`),
    [1],
  );
});

test("parse and render throw TypeError on a non-string body and a non-array list", () => {
  for (const bad of [undefined, null, 5, {}, ["number: 1"]]) {
    assert.throws(() => parse(bad), TypeError);
  }
  for (const bad of [undefined, null, "number: 1", 5, {}]) {
    assert.throws(() => render(bad), TypeError);
  }
});
