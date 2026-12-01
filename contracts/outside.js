'use strict';

const fs = require('node:fs');
const path = require('node:path');

function hasWriteAccess(permission) {
  return permission === 'admin' || permission === 'write';
}

function openers() {
  const file = path.join(__dirname, 'comments.json');
  try {
    return Object.values(JSON.parse(fs.readFileSync(file, 'utf8')).openers);
  } catch (err) {
    throw new Error(`cannot read ${file} (comments.json): ${err.message}`);
  }
}

function isOutside(issue, permissions) {
  const can = (login) => login != null && hasWriteAccess(permissions[login]);
  if (can(issue.author)) return false;
  const edited = issue.lastEditedAt != null;
  if (edited && can(issue.editor)) return false;
  const bodyTime = Date.parse(edited ? issue.lastEditedAt : issue.createdAt);
  const suite = openers();
  return !issue.comments.some(
    (c) =>
      can(c.author) &&
      Date.parse(c.createdAt) > bodyTime &&
      !suite.some((opener) => c.body.startsWith(opener)),
  );
}

module.exports = { hasWriteAccess, isOutside };
