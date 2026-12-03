"use strict";

const FENCE = /^[ \t]*(`{3,}|~{3,})(.*)$/;

// One boolean per line: true for a fence line and every line inside a fence. A fence follows any leading spaces or tabs, because a fenced example sits inside list items; a backtick fence has no backtick after its run, and it closes on the same character at least as long with only blanks after it.
function fenceMask(lines) {
  const mask = [];
  let open = null;
  for (const line of lines) {
    const m = FENCE.exec(line);
    if (open !== null) {
      mask.push(true);
      if (
        m !== null &&
        m[1][0] === open.ch &&
        m[1].length >= open.len &&
        /^[ \t]*$/.test(m[2])
      )
        open = null;
    } else if (m !== null && !(m[1][0] === "`" && m[2].includes("`"))) {
      mask.push(true);
      open = { ch: m[1][0], len: m[1].length };
    } else {
      mask.push(false);
    }
  }
  return mask;
}

// The text without every `heading` section outside a fence, and the lines of those sections without blank edges. A section runs through the line before the next `## ` heading outside a fence, or to the end; the text is returned as it was when no section is found. A section that ran to the end takes the blank lines before its heading with it, so the body does not end in a gap.
function cutSection(text, heading) {
  const lines = text.split("\n");
  const inFence = fenceMask(lines);
  const kept = [];
  const cut = [];
  let inside = false;
  let found = false;
  lines.forEach((line, i) => {
    if (!inFence[i] && /^## /.test(line)) {
      inside = line.trimEnd() === heading;
      if (inside) {
        found = true;
        return;
      }
    }
    (inside ? cut : kept).push(line);
  });
  if (!found) return { body: text, section: "" };
  const blank = (line) => line.trim() === "";
  if (inside) {
    while (kept.length > 0 && blank(kept[kept.length - 1])) kept.pop();
  }
  const body =
    kept.join("\n") +
    (inside && kept.length > 0 && text.endsWith("\n") ? "\n" : "");
  while (cut.length > 0 && blank(cut[0])) cut.shift();
  while (cut.length > 0 && blank(cut[cut.length - 1])) cut.pop();
  return {
    body,
    section: cut.map((line) => line.replace(/\r$/, "")).join("\n"),
  };
}

module.exports = { fenceMask, cutSection };
