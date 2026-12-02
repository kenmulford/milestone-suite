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
      if (m !== null && m[1][0] === open.ch && m[1].length >= open.len && /^[ \t]*$/.test(m[2])) open = null;
    } else if (m !== null && !(m[1][0] === "`" && m[2].includes("`"))) {
      mask.push(true);
      open = { ch: m[1][0], len: m[1].length };
    } else {
      mask.push(false);
    }
  }
  return mask;
}

module.exports = { fenceMask };
