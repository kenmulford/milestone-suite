"use strict";

// The git calls of fold.js and ready.js, which take an injected runner `ctx.spawn` in place of spawnSync and nothing else: the same cwd, environment and limits reach it.

const { gitEnv } = require("../../hooks/guard/profile.js");
const { ProbeError } = require("../engine/state.js");
const { firstLine } = require("./text.js");

const HEX = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

const text = (v) => (Buffer.isBuffer(v) ? v.toString("utf8") : typeof v === "string" ? v : "");

// git takes no optional lock, so reading state never rewrites the index.
function engineEnv(extra) {
  return Object.assign(gitEnv(), { GIT_OPTIONAL_LOCKS: "0" }, extra);
}

function start(ctx, args, { input, env } = {}) {
  process.env.NoDefaultCurrentDirectoryInExePath = "1";
  const opts = { cwd: ctx.repo, env: engineEnv(env), maxBuffer: Infinity, windowsHide: true };
  if (input !== undefined) opts.input = input;
  const r = ctx.spawn("git", args, opts);
  if (r.error) throw new ProbeError(`git ${args.find((a) => !a.startsWith("-") && !a.includes("=")) ?? ""}`.trim(), r.error.message);
  return { status: r.status, bytes: r.stdout, out: text(r.stdout), err: text(r.stderr) };
}

function must(ctx, args, probe = `git ${args[0]}`, o) {
  const r = start(ctx, args, o);
  if (r.status !== 0) throw new ProbeError(probe, firstLine(r.err) || `exit ${r.status}`);
  return r;
}

// The sha a full ref names as a commit, or null when it names none; a sha is used only when it is 40 or 64 hex characters.
function verify(ctx, ref) {
  const r = start(ctx, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
  if (r.status !== 0 && r.status !== 1) throw new ProbeError(`git rev-parse ${ref}`, firstLine(r.err) || `exit ${r.status}`);
  if (r.status === 1) return null;
  const out = r.out.trim();
  if (!HEX.test(out)) throw new ProbeError(`git rev-parse ${ref}`, "no sha on its output");
  return out;
}

module.exports = { HEX, text, engineEnv, start, must, verify };
