"use strict";

const REGEX_CHARS = /[.*+?^${}()|[\]\\/-]/;

// `**/` is zero or more directories, `**` any run including `/`, `*` a run within one segment, `?` one character within a segment, and every other character is literal. Each literal is escaped, so a glob can never add a regex of its own.
function globToRegExp(glob) {
  let source = "";
  for (let i = 0; i < glob.length; i += 1) {
    const ch = glob[i];
    if (ch === "*" && glob[i + 1] === "*") {
      if (glob[i + 2] === "/") {
        source += "(?:[\\s\\S]*/)?";
        i += 2;
      } else {
        source += "[\\s\\S]*";
        i += 1;
      }
    } else if (ch === "*") {
      source += "[^/]*";
    } else if (ch === "?") {
      source += "[^/]";
    } else {
      source += REGEX_CHARS.test(ch) ? `\\${ch}` : ch;
    }
  }
  return new RegExp(`^${source}$`);
}

// relPath is the project-relative path with `/` separators. A glob or path that is not a string matches nothing.
function matchesGlob(glob, relPath) {
  if (typeof glob !== "string" || typeof relPath !== "string") return false;
  return globToRegExp(glob).test(relPath);
}

module.exports = { matchesGlob };
