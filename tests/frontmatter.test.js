"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { parseFrontmatter, parseYaml } = require("../scripts/frontmatter.js");

// Entries rather than an object literal, so `__proto__` is a key and the prototype stays null.
function map(entries) {
  const m = Object.create(null);
  for (const [k, v] of entries) m[k] = v;
  return m;
}

const raw = String.raw;

test("maps, lists and scalars", () => {
  const r = parseYaml(
    [
      "name: a",
      "count: 1",
      "nothing: null",
      "empty:",
      "plain: text # note",
      "list:",
      "  - x",
      "  - 2",
      "nest:",
      "  k: v",
      "  more:",
      "    - a: 1",
      "      b: 2",
      "__proto__: p",
      "",
    ].join("\n"),
  );
  assert.deepEqual(r.errors, []);
  assert.deepEqual(
    r.data,
    map([
      ["name", "a"],
      ["count", "1"],
      ["nothing", "null"],
      ["empty", null],
      ["plain", "text"],
      ["list", ["x", "2"]],
      [
        "nest",
        map([
          ["k", "v"],
          [
            "more",
            [
              map([
                ["a", "1"],
                ["b", "2"],
              ]),
            ],
          ],
        ]),
      ],
      ["__proto__", "p"],
    ]),
  );
  assert.equal(Object.getPrototypeOf(r.data), null);
  assert.equal(Object.getPrototypeOf(r.data.nest), null);
  assert.ok(Object.hasOwn(r.data, "__proto__"));
  assert.equal(Object.prototype.polluted, undefined);
});

test("a list at the key's own indent belongs to the key", () => {
  const r = parseYaml("list:\n- a\n- b\nafter: 1\n");
  assert.deepEqual(r.errors, []);
  assert.deepEqual(
    r.data,
    map([
      ["list", ["a", "b"]],
      ["after", "1"],
    ]),
  );
});

test("quoted scalars", () => {
  const r = parseYaml(
    [
      "single: 'it''s'",
      raw`double: "a\tb"`,
      raw`all: "\0\a\b\t\n\v\f\r\e\ \"\/\\\N\_\L\P\x41\u00e9\U0001F600"`,
      raw`top: "\U0010FFFF"`,
      "empty: ''",
      "",
    ].join("\n"),
  );
  assert.deepEqual(r.errors, []);
  assert.equal(r.data.single, "it's");
  assert.equal(r.data.double, "a\tb");
  assert.equal(
    r.data.all,
    '\0\x07\b\t\n\v\f\r\x1b "/\\\x85\xa0\u2028\u2029A\u00e9\u{1F600}',
  );
  assert.equal(r.data.top, "\u{10FFFF}");
  assert.equal(r.data.empty, "");

  for (const bad of [raw`"\UFFFFFFFF"`, raw`"\U00110000"`]) {
    const e = parseYaml(`a: ${bad}\n`);
    assert.deepEqual(e.errors, [
      "a: quoted value does not end on its own quote",
    ]);
    assert.deepEqual(e.data, map([["a", null]]));
  }
});

test("block scalars", () => {
  const cases = [
    ["|", "a: |\n  x\n  y\nb: 1\n", "x\ny\n"],
    ["|-", "a: |-\n  x\n  y\nb: 1\n", "x\ny"],
    ["|+", "a: |+\n  x\n\nb: 1\n", "x\n\n"],
    ["|2", "a: |2\n    x\n   y\n", "  x\n y\n"],
    ["|2-", "a: |2-\n  x\n", "x"],
    ["|-2", "a: |-2\n  x\n", "x"],
    ["leading blank line", "a: |\n\n  x\n", "\nx\n"],
    ["header comment with a digit", "a: | # note 5\n  line\n", "line\n"],
    ["empty strip", "a: |-\nb: 1\n", ""],
    ["empty keep", "a: |+\n\nb: 1\n", "\n"],
    ["empty clip", "a: |\nb: 1\n", ""],
    [
      ">",
      "a: >\n  one\n  two\n\n  three\n    deeper\n    more\n  four\n",
      "one two\nthree\n  deeper\n  more\nfour\n",
    ],
    [">-", "a: >-\n  one\n  two\n", "one two"],
    [">+", "a: >+\n  one\n  two\n\n\nb: 1\n", "one two\n\n\n"],
    [">1", "a: >1\n one\n two\n", "one two\n"],
    ["folded blank run", "a: >\n  one\n\n\n  two\n", "one\n\ntwo\n"],
  ];
  for (const [label, text, expected] of cases) {
    const r = parseYaml(text);
    assert.deepEqual(r.errors, [], label);
    assert.equal(r.data.a, expected, label);
  }
  const nested = parseYaml("l:\n  - k: |\n      text\n    o: 1\nz: 2\n");
  assert.deepEqual(nested.errors, []);
  assert.deepEqual(
    nested.data,
    map([
      [
        "l",
        [
          map([
            ["k", "text\n"],
            ["o", "1"],
          ]),
        ],
      ],
      ["z", "2"],
    ]),
  );
});

test("flow values", () => {
  const r = parseYaml(
    [
      'm: {a: 1, b: [x, "y, z"]}',
      'p: [a: "x, y"]',
      "q: [a, 'it''s', {k: v}, [], {}]",
      "u: [http://x]",
      'c: ["]", b] # note',
      "t: [a, b,]",
      "",
    ].join("\n"),
  );
  assert.deepEqual(r.errors, []);
  assert.deepEqual(
    r.data.m,
    map([
      ["a", "1"],
      ["b", ["x", "y, z"]],
    ]),
  );
  assert.deepEqual(r.data.p, [map([["a", "x, y"]])]);
  assert.deepEqual(r.data.q, ["a", "it's", map([["k", "v"]]), [], map([])]);
  assert.deepEqual(r.data.u, ["http://x"]);
  assert.deepEqual(r.data.c, ["]", "b"]);
  assert.deepEqual(r.data.t, ["a", "b"]);

  const dup = parseYaml("k: {a: 1, a: 2}\n");
  assert.deepEqual(dup.errors, ["k: flow value has a duplicate key a"]);
  assert.deepEqual(dup.data, map([["k", null]]));

  for (const bad of [
    "[a: b: c]",
    "[a, b",
    "{a, b: 1}",
    "[a] extra",
    "[a,,b]",
  ]) {
    const e = parseYaml(`k: ${bad}\n`);
    assert.equal(e.errors.length, 1, bad);
    assert.deepEqual(e.data, map([["k", null]]), bad);
  }
});

test("failed and duplicate values", () => {
  const r = parseYaml(
    'a: "never\nb: 1\nc: [x\nd: x: y\nl:\n  - "bad\n  - ok\n',
  );
  assert.deepEqual(r.errors, [
    "a: quoted value does not end on its own quote",
    "c: flow value has unbalanced brackets",
    'd: unquoted ": " in a plain value',
    "list item: quoted value does not end on its own quote",
  ]);
  assert.deepEqual(
    r.data,
    map([
      ["a", null],
      ["b", "1"],
      ["c", null],
      ["d", null],
      ["l", [null, "ok"]],
    ]),
  );

  const dup = parseYaml("a: 1\na: 2\nn:\n  x: 1\nn: 3\n");
  assert.deepEqual(dup.errors, ["duplicate key a", "duplicate key n"]);
  assert.deepEqual(
    dup.data,
    map([
      ["a", "1"],
      ["n", map([["x", "1"]])],
    ]),
  );
});

test("C1 controls, noncharacters and lone surrogates fail as control characters", () => {
  const bad = [
    "\u0080",
    "\u0084",
    "\u0086",
    "\u009f",
    "￾",
    "￿",
    "\ud800",
    "\udc00",
    "\ud83d",
  ];
  for (const ch of bad) {
    const r = parseYaml(`a: x${ch}y\n`);
    assert.ok(
      r.errors.some((e) => /control character/.test(e)),
      JSON.stringify(ch),
    );
  }
  for (const ok of ["\u0085", " ", "\u{1f600}", "😀"]) {
    const r = parseYaml(`a: "x${ok}y"\n`);
    assert.ok(
      !r.errors.some((e) => /control character/.test(e)),
      JSON.stringify(ok),
    );
  }
});

test("hidden keys", () => {
  const cr = parseYaml("# x\rbogus: 1\n");
  assert.equal(cr.errors.length, 1);
  assert.match(cr.errors[0], /control character/);
  assert.deepEqual(Object.keys(cr.data), []);

  for (const space of ["\u00a0", "\u2003", "\u3000"]) {
    const r = parseYaml(`${space}# bogus: 1\n`);
    assert.equal(r.errors.length, 1, JSON.stringify(space));
    assert.match(r.errors[0], /is not a key: value line/);
    assert.deepEqual(Object.keys(r.data), []);
  }

  const tabbed = parseYaml("a: 1\n\t# bogus: 1\n");
  assert.equal(tabbed.errors.length, 1);
  assert.match(tabbed.errors[0], /tab in its indentation/);
});

test("fences", () => {
  const open = parseFrontmatter("name: x\n---\nBody\n");
  assert.deepEqual(open.errors, ["no opening --- line"]);
  assert.equal(Object.getPrototypeOf(open.data), null);
  assert.deepEqual(Object.keys(open.data), []);
  assert.equal(open.body, "name: x\n---\nBody\n");

  const close = parseFrontmatter("---\nname: x\nBody\n");
  assert.deepEqual(close.errors, ["no closing --- line"]);
  assert.deepEqual(Object.keys(close.data), []);
  assert.equal(close.body, "---\nname: x\nBody\n");

  const blankFirst = parseFrontmatter("\n---\nname: x\n---\n");
  assert.deepEqual(blankFirst.errors, ["no opening --- line"]);

  const ok = parseFrontmatter("---\nname: x\n---\nBody\nmore\n");
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.data, map([["name", "x"]]));
  assert.equal(ok.body, "Body\nmore\n");

  const crlf = parseFrontmatter("---\r\nname: x\r\n---\r\nBody\r\n");
  assert.deepEqual(crlf.errors, []);
  assert.deepEqual(crlf.data, map([["name", "x"]]));
  assert.equal(crlf.body, "Body\n");

  const empty = parseYaml("");
  assert.deepEqual(empty.errors, []);
  assert.deepEqual(empty.data, map([]));
  assert.deepEqual(parseYaml("\n"), { data: map([]), errors: [] });

  const marker = parseYaml("a: 1\n---\nb: 2\n");
  assert.ok(marker.errors.length >= 1);
  assert.ok(marker.errors.some((e) => e.includes("---")));
});

test("spaces past a block scalar's indent, reserved flow starts and surrogate escapes fail", () => {
  const wide = "a blank line in a block scalar has spaces past its indent";
  for (const text of [
    "k: >2\n   ",
    "k: |\n  a\n    ",
    "k: |2-\n   \n  a",
    "k: |\n   ",
  ]) {
    assert.deepEqual(
      parseYaml(`${text}\n`).errors,
      [wide],
      JSON.stringify(text),
    );
  }
  for (const text of ["k: |\n  a\n\n  b", "k: |\n  a\n  "]) {
    assert.deepEqual(parseYaml(`${text}\n`).errors, [], JSON.stringify(text));
  }
  for (const bad of ["[?x]", "{a: ?x}", "[:x]"]) {
    const r = parseYaml(`k: ${bad}\n`);
    assert.equal(r.errors.length, 1, bad);
    assert.equal(r.data.k, null, bad);
  }
  assert.deepEqual(parseYaml("k: [http://x]\n").errors, []);
  for (const bad of [raw`"\uD800"`, raw`"\uDFFF"`, raw`"\U0000D800"`]) {
    assert.deepEqual(parseYaml(`a: ${bad}\n`).errors, [
      "a: quoted value does not end on its own quote",
    ]);
  }
  assert.deepEqual(parseYaml(raw`a: "퟿"` + "\n").errors, []);
  assert.match(
    require("node:fs").readFileSync(
      require("node:path").join(__dirname, "..", "scripts", "frontmatter.js"),
      "utf8",
    ),
    /^[\x00-\x7f]*$/,
  );
});

test("the existing messages keep their bytes", () => {
  const cases = [
    ["junk", 'line "junk" is not a key: value line, a list item or a comment'],
    ["a: ends with:", "a: plain value ends in a colon"],
    ["a: @x", 'a: plain value starts with "@", a reserved character'],
    [
      "a: x\n  more",
      'line "more" continues the value above it; use one line or a block scalar',
    ],
    [
      "a:\n    b: 1\n  c: 2",
      'line "c: 2" is indented deeper than the block it follows',
    ],
    ["- x", 'list item "- x" in a map block'],
    [
      "a: [@x]",
      'a: flow value has a bad entry: plain value starts with "@", a reserved character',
    ],
    ["a: |\n    x\n  y", 'line "y" is less indented than its block scalar'],
  ];
  for (const [text, message] of cases) {
    assert.ok(
      parseYaml(`${text}\n`).errors.includes(message),
      `${text}\n${message}`,
    );
  }
});
