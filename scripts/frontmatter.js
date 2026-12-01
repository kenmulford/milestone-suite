"use strict";

// A strict subset of YAML for skill and agent frontmatter and eval case files:
// it accepts what it can read exactly and fails everything else, so a file it passes is valid YAML.
// White space is space and tab only, because a Unicode space or a bare \r can hide a key from this parser but not from another.

const BLOCK_HEADER = /^[|>](?:[1-9][+-]?|[+-][1-9]?)?(?:[ \t]+#.*)?$/;
const RESERVED_START = /^(?:[@`%&*!|>,\]}]|\?(?:[ \t]|$)|-(?:[ \t]|$))/;
// A quoted scalar holds only YAML's escapes, and \U stops at U+10FFFF.
const DQ =
  /"(?:[^"\\]|\\(?:[0abtnvfre "/\\N_LP]|x[0-9a-fA-F]{2}|u(?![dD][89a-fA-F][0-9a-fA-F]{2})[0-9a-fA-F]{4}|U(?!0000[dD][89a-fA-F][0-9a-fA-F]{2})00(?:0[0-9a-fA-F]|10)[0-9a-fA-F]{4}))*"/y;
const SQ = /'(?:[^']|'')*'/y;
const ESCAPES = {
  0: "\0",
  a: "\x07",
  b: "\b",
  t: "\t",
  n: "\n",
  v: "\v",
  f: "\f",
  r: "\r",
  e: "\x1b",
  " ": " ",
  '"': '"',
  "/": "/",
  "\\": "\\",
  N: "\x85",
  _: "\xa0",
  L: "\u2028",
  P: "\u2029",
};

const trimWs = (s) => s.replace(/^[ \t]+|[ \t]+$/g, "");
const trimStartWs = (s) => s.replace(/^[ \t]+/, "");

function decodeQuoted(token) {
  const inner = token.slice(1, -1);
  if (token[0] === "'") return inner.replace(/''/g, "'");
  return inner.replace(
    /\\(?:([0abtnvfre "/\\N_LP])|x([0-9a-fA-F]{2})|u([0-9a-fA-F]{4})|U([0-9a-fA-F]{8}))/g,
    (_, one, x, u, big) =>
      one !== undefined
        ? ESCAPES[one]
        : String.fromCodePoint(parseInt(x || u || big, 16)),
  );
}

function plainProblem(token) {
  if (RESERVED_START.test(token))
    return `plain value starts with "${token[0]}", a reserved character`;
  if (/:$/.test(token)) return "plain value ends in a colon";
  if (/:[ \t]/.test(token)) return 'unquoted ": " in a plain value';
  return "";
}

// Recursive descent over a flow value: an entry is a quoted string, a nested flow value or a plain scalar,
// and a map entry, or a list entry followed by a colon, is key: value. Returns { data } or { error }.
function flowValue(v) {
  let i = 0;
  const ws = () => {
    while (v[i] === " " || v[i] === "\t") i++;
  };
  const quoted = () => {
    const re = v[i] === '"' ? DQ : SQ;
    re.lastIndex = i;
    const m = re.exec(v);
    if (!m) throw "has an unclosed or invalid quote";
    i += m[0].length;
    return decodeQuoted(m[0]);
  };
  const plain = (stop) => {
    const s = i;
    while (i < v.length && !stop()) {
      if (v[i] === "[" || v[i] === "{")
        throw "has a bracket inside a plain value";
      i++;
    }
    const token = trimWs(v.slice(s, i));
    if (token === "") throw "has an empty entry";
    if (/^[?:]/.test(token))
      throw `has a bad entry: plain value starts with "${token[0]}", a reserved character`;
    if (/(^|[ \t])#/.test(token)) throw "has a comment inside its brackets";
    if (/:[ \t]/.test(token)) throw 'has an unquoted ": " in a plain value';
    const bad = plainProblem(token);
    if (bad) throw `has a bad entry: ${bad}`;
    return token;
  };
  const atClose = () => ",]}".includes(v[i]);
  const atKeyEnd = () =>
    atClose() || (v[i] === ":" && /[ \t]/.test(v[i + 1] || ""));
  const item = () => {
    ws();
    if (v[i] === '"' || v[i] === "'") return quoted();
    if (v[i] === "[" || v[i] === "{") return nested();
    return plain(atClose);
  };
  const key = () => {
    ws();
    return v[i] === '"' || v[i] === "'" ? quoted() : plain(atKeyEnd);
  };
  const mapEntry = (map) => {
    const k = key();
    ws();
    if (v[i] !== ":") throw "has a map entry that is not key: value";
    i++;
    if (Object.hasOwn(map, k)) throw `has a duplicate key ${k}`;
    map[k] = item();
  };
  const listEntry = () => {
    ws();
    if (v[i] === "[" || v[i] === "{") return nested();
    const first = key();
    ws();
    if (v[i] !== ":") return first;
    i++;
    const pair = Object.create(null);
    pair[first] = item();
    return pair;
  };
  const nested = () => {
    const open = v[i++];
    const close = open === "[" ? "]" : "}";
    const out = open === "[" ? [] : Object.create(null);
    for (;;) {
      ws();
      if (v[i] === close) {
        i++;
        return out;
      }
      if (open === "[") out.push(listEntry());
      else mapEntry(out);
      ws();
      if (v[i] === ",") i++;
      else if (v[i] === close) {
        i++;
        return out;
      } else throw "has unbalanced brackets";
    }
  };
  try {
    const data = nested();
    const rest = v.slice(i);
    return trimWs(rest) === "" || /^[ \t]+#/.test(rest)
      ? { data }
      : { error: "has text after its closing bracket" };
  } catch (e) {
    if (typeof e === "string") return { error: e };
    throw e;
  }
}

// kind: empty (a key with no value on its line), block (a block scalar header) or scalar; data is null when error is set.
function valueOf(raw) {
  const value = trimWs(raw);
  if (value === "" || value.startsWith("#")) return { kind: "empty" };
  if (BLOCK_HEADER.test(value)) return { kind: "block" };
  if (value[0] === '"' || value[0] === "'") {
    const re = value[0] === '"' ? DQ : SQ;
    re.lastIndex = 0;
    const m = re.exec(value);
    return m && /^(?:[ \t]+#.*)?$/.test(value.slice(m[0].length))
      ? { data: decodeQuoted(m[0]), kind: "scalar" }
      : {
          data: null,
          error: "quoted value does not end on its own quote",
          kind: "scalar",
        };
  }
  if (/^[[{]/.test(value)) {
    const r = flowValue(value);
    return r.error
      ? { data: null, error: `flow value ${r.error}`, kind: "scalar" }
      : { data: r.data, kind: "scalar" };
  }
  const plain = trimWs(value.replace(/[ \t]#.*$/, ""));
  const bad = plainProblem(plain);
  return bad
    ? { data: null, error: bad, kind: "scalar" }
    : { data: plain, kind: "scalar" };
}

// A folded scalar joins neighbouring lines with a space, turns each blank line into a newline,
// and keeps the breaks around a more indented line.
function fold(rows) {
  let out = "";
  let prev = null;
  let blanks = 0;
  for (const row of rows) {
    if (row === "") {
      blanks++;
      continue;
    }
    const spaced = /^[ \t]/.test(row);
    if (prev === null) out = "\n".repeat(blanks) + row;
    else if (!spaced && prev === "text")
      out += (blanks ? "\n".repeat(blanks) : " ") + row;
    else out += "\n".repeat(blanks + 1) + row;
    prev = spaced ? "spaced" : "text";
    blanks = 0;
  }
  return out;
}

function parseLines(L) {
  const errors = [];
  let pos = 0;
  const indentOf = (s) => s.length - trimStartWs(s).length;
  const isDash = (s) => /^-([ \t]|$)/.test(trimWs(s));
  const err = (m) => errors.push(m);
  // Moves to the next content line; a blank or comment line is skipped and a tab-indented one is reported elsewhere.
  const peek = () => {
    for (; pos < L.length; pos++) {
      const t = trimWs(L[pos]);
      if (t === "" || t.startsWith("#")) continue;
      if (!/^ *\t/.test(L[pos])) return true;
    }
    return false;
  };
  // A block scalar's lines stand deeper than the block holding its key, and at the indent of its first line or its digit.
  const blockScalar = (header, parent) => {
    const sign = header.split(/[ \t]/)[0];
    const digit = /[1-9]/.exec(sign);
    let fixed = digit ? parent + Number(digit[0]) : -1;
    let blankMax = 0;
    let wide = false;
    const rows = [];
    for (; pos < L.length; pos++) {
      const line = L[pos];
      if (trimWs(line) === "") {
        if (fixed < 0) blankMax = Math.max(blankMax, line.length);
        else if (line.length > fixed) wide = true;
        rows.push("");
        continue;
      }
      const ind = indentOf(line);
      if (ind <= parent) break;
      if (fixed < 0) {
        fixed = ind;
        if (blankMax > ind)
          err(
            "a blank line before a block scalar's first line has more spaces than it",
          );
      } else if (ind < fixed)
        err(`line "${trimWs(line)}" is less indented than its block scalar`);
      rows.push(line.slice(Math.min(fixed, ind)));
    }
    if (fixed < 0 && blankMax > parent) wide = true;
    if (wide) err("a blank line in a block scalar has spaces past its indent");
    let last = rows.length;
    while (last > 0 && rows[last - 1] === "") last--;
    const kept = rows.slice(0, last);
    const trailing = rows.length - last;
    const chomp = sign.includes("-") ? "-" : sign.includes("+") ? "+" : "";
    if (kept.length === 0) return chomp === "+" ? "\n".repeat(trailing) : "";
    const text = sign[0] === "|" ? kept.join("\n") : fold(kept);
    if (chomp === "-") return text;
    return `${text}\n${chomp === "+" ? "\n".repeat(trailing) : ""}`;
  };
  // The value is done: a deeper line is a continuation of a plain or quoted value.
  const scalar = (ind) => {
    while (peek() && indentOf(L[pos]) > ind) {
      err(
        `line "${trimWs(L[pos])}" continues the value above it; use one line or a block scalar`,
      );
      pos++;
    }
  };
  const value = (raw, label, ind) => {
    const r = valueOf(raw);
    if (r.error) err(`${label}: ${r.error}`);
    if (r.kind === "block") return { data: blockScalar(trimWs(raw), ind) };
    if (r.kind === "scalar") {
      scalar(ind);
      return { data: r.data };
    }
    return { data: null, empty: true };
  };
  const child = (ind, sameIndentList) => {
    if (!peek()) return null;
    const ci = indentOf(L[pos]);
    if (ci > ind) return block(ci);
    if (sameIndentList && ci === ind && isDash(L[pos]))
      return listLoop(ci, true);
    return null;
  };
  const kv = (text, ind, map) => {
    const m = /^([A-Za-z_][\w-]*):(?:[ \t]+(.*))?$/.exec(text);
    if (!m)
      return err(
        `line "${text}" is not a key: value line, a list item or a comment`,
      );
    const dup = Object.hasOwn(map, m[1]);
    if (dup) err(`duplicate key ${m[1]}`);
    const v = value(m[2] || "", m[1], ind);
    const data = v.empty ? child(ind, true) : v.data;
    if (!dup) map[m[1]] = data;
  };
  const block = (ind) =>
    isDash(L[pos]) ? listLoop(ind, false) : mapLoop(ind, Object.create(null));
  // Every line of a block stands at its indent; a shallower line ends it and a deeper one is not a child of anything.
  const mapLoop = (indent, map) => {
    while (peek()) {
      const ind = indentOf(L[pos]);
      const text = trimWs(L[pos]);
      if (ind < indent) return map;
      pos++;
      if (ind > indent)
        err(`line "${text}" is indented deeper than the block it follows`);
      else if (isDash(text)) err(`list item "${text}" in a map block`);
      else kv(text, ind, map);
    }
    return map;
  };
  const listLoop = (indent, inline) => {
    const list = [];
    while (peek()) {
      const ind = indentOf(L[pos]);
      const text = trimWs(L[pos]);
      if (ind < indent || (inline && ind === indent && !isDash(text)))
        return list;
      pos++;
      if (ind > indent)
        err(`line "${text}" is indented deeper than the block it follows`);
      else if (!isDash(text))
        err(`line "${text}" is a map line in a list block`);
      else {
        const rest = trimStartWs(text.slice(1));
        const col = ind + text.length - rest.length;
        if (rest === "") list.push(child(ind, false));
        else if (/^[A-Za-z_][\w-]*:([ \t]|$)/.test(rest)) {
          const map = Object.create(null);
          kv(rest, col, map);
          list.push(mapLoop(col, map));
        } else list.push(value(rest, "list item", ind).data);
      }
    }
    return list;
  };
  L.forEach((line) => {
    if (/^[ \t]*\t|^ *-[ \t]*\t/.test(line))
      err(`line "${trimWs(line)}" has a tab in its indentation`);
    if (CONTROL.test(line) || NONCHARACTER.test(line))
      err(`line "${trimWs(line)}" holds a control character`);
  });
  const data = mapLoop(0, Object.create(null));
  return { data, errors };
}

// C0 and C1 controls except U+0085, the noncharacters U+FFFE and U+FFFF, and unpaired surrogates.
const CONTROL =
  /[\x00-\x08\x0b-\x1f\x7f-\x84\x86-\x9f]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
const NONCHARACTER = new RegExp(`[${String.fromCharCode(0xfffe, 0xffff)}]`);

// The text between the first two --- lines; a missing fence is the one error, with the whole text as the body.
function parseFrontmatter(text) {
  const lines = text.split(/\r?\n/);
  const none = (error) => ({
    body: text,
    data: Object.create(null),
    errors: [error],
  });
  if (lines[0] !== "---") return none("no opening --- line");
  const end = lines.indexOf("---", 1);
  if (end === -1) return none("no closing --- line");
  const { data, errors } = parseLines(lines.slice(1, end));
  return { body: lines.slice(end + 1).join("\n"), data, errors };
}

// The whole text, with no fences; a --- line is an error.
function parseYaml(text) {
  const lines = text.split(/\r?\n/);
  if (lines[lines.length - 1] === "") lines.pop();
  const markers = [];
  const L = lines.filter((line) => {
    if (!/^---([ \t]|$)/.test(line)) return true;
    markers.push(`line "${trimWs(line)}" is a document marker`);
    return false;
  });
  const { data, errors } = parseLines(L);
  return { data, errors: [...markers, ...errors] };
}

module.exports = { parseFrontmatter, parseYaml };
