'use strict';

const fs = require('node:fs');
const path = require('node:path');

const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

function runtimeDir(name, root = process.cwd(), now = Date.now()) {
  const base = path.join(root, '.milestone-config', '.runtime');
  const dir = path.join(base, name);
  fs.mkdirSync(dir, { recursive: true });

  const ignore = path.join(base, '.gitignore');
  let current = null;
  try {
    current = fs.readFileSync(ignore, 'utf8');
  } catch {
    // absent, written below
  }
  if (current !== '*\n') fs.writeFileSync(ignore, '*\n');

  // A design set under designer/ waits for review, so it is never pruned.
  if (name !== 'designer') {
    for (const entry of fs.readdirSync(dir)) {
      const full = path.join(dir, entry);
      try {
        if (now - fs.lstatSync(full).mtimeMs > MAX_AGE_MS) {
          fs.rmSync(full, { recursive: true, force: true });
        }
      } catch (err) {
        process.stderr.write(`could not remove ${full}: ${err.message}\n`);
      }
    }
  }
  return dir;
}

module.exports = { runtimeDir };

if (require.main === module) {
  const name = process.argv[2];
  if (!name || name === '.' || name === '..' || /[/\\]/.test(name)) {
    process.stderr.write('usage: node runtime-dir.js <name>, where name has no "/" or "\\" and is not "." or ".."\n');
    process.exit(2);
  }
  process.stdout.write(`${runtimeDir(name)}\n`);
}
