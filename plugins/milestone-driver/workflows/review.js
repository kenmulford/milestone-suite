// review: the bundled code review and the coherence review over the run branch range at once, and the check of every folded issue's acceptance criteria.
//
// args (a field that is missing or mistyped returns {error} naming it, and no agent is called):
//   runBranch         the run branch name, in the form milestone-<number>[-slug] or issue/<n>[-slug]
//   integrationBranch a plain ref name: letters, digits and . _ - /, no .., no leading -, because it enters the /code-review command line
//   kind              "source", "documents" or "empty"
//   issueFiles        absolute paths of the issue-<n>.md files of the folded issues
//   destinations      string[], the keys of the profile's testDestinations, [] when it has none, so the reviewer knows which names tie a criterion to a destination
//   rangeDiff        absolute path of range.diff                                  (source only)
//   coherenceSchema   the parsed coherence-result.json contract, passed to coherence as it came (source only)
//   head              the 40 or 64 character lowercase hex sha of the run branch the review covers, returned as it came so the writer can refuse a branch that moved
//   sourceGlobs       string[], the profile's globs                                (source only)
//   domainSkills      string[], exact skill names                                  (source only)
//   decided           the decided items joined by " | ", or "none"                 (source only)
//   writeUps          the earlier write-up paths joined by ", ", or "none"         (source only)
// Every string that enters a prompt line is a single line: no control character, no U+2028 or U+2029, because a line break would let a value start a line of its own.
//
// Returns {head, review: {findings, helpers, criteria}, coherence, notices}, or {error}. head is args.head in every kind, also when review is null.
// review is null after two failed replies, and coherence is null when
// the range holds no source, the agent is absent, or its return cannot be written up. A throw out of the script drops every result, so none leaves it.
//
// The reviewer reply holds three fenced JSON arrays, or one in criteria-only mode, with no schema because /code-review runs inside the agent.
// Fences are found at the line start, a fence of more backticks is read as one, and the prose around them is ignored. A missing array, one that
// does not parse, an extra array, a non-object entry, an entry without its text fields and an unknown severity each fail the reply, because a dropped finding is a lost finding.
// Entries are {severity, where, text} for the findings, {where, text} for the helpers and {severity: "important" or "hand-check", where, text} for the criteria.
export const meta = {
  name: 'review',
  description: 'Run the bundled code review and the coherence review over the run branch range at once, and check the acceptance criteria of every folded issue',
  phases: [{ title: 'Review', detail: 'one reviewer call and one coherence call at once' }],
};

const RUN_BRANCH = /^(?:milestone-[1-9]\d*|issue\/[1-9]\d*)(?:-[a-z0-9-]+)?$/;
const REF = /^[A-Za-z0-9._\/-]+$/;
const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const KINDS = ['source', 'documents', 'empty'];
const SEVERITIES = ['important', 'pre_existing', 'nit'];
const CRITERIA_SEVERITIES = ['important', 'hand-check'];
const SIZES = ['drift-trivial', 'drift-small', 'drift-medium', 'drift-large'];
const ATTEMPTS = 2;

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v) => typeof v === 'string' && v.trim() !== '';
const isLine = (v) => isText(v) && !/[\p{Cc}\u2028\u2029]/u.test(v);
const isAbsolute = (v) => isLine(v) && (/^\//.test(v) || /^[A-Za-z]:[\\/]/.test(v) || /^\\\\/.test(v));
const isLines = (v, test) => Array.isArray(v) && v.every(test);
const oneLine = (text) => String(text).replace(/[\s\p{Cc}\u2028\u2029]+/gu, ' ').trim().slice(0, 200);

function check(a) {
  if (!isObject(a)) return 'args must be an object';
  if (!isLine(a.runBranch) || !RUN_BRANCH.test(a.runBranch)) return 'args.runBranch must be a run branch name on one line';
  if (!isLine(a.integrationBranch) || !REF.test(a.integrationBranch) || a.integrationBranch.includes('..') || a.integrationBranch.startsWith('-')) {
    return 'args.integrationBranch must be a plain ref name';
  }
  if (!KINDS.includes(a.kind)) return 'args.kind must be source, documents or empty';
  if (!Array.isArray(a.issueFiles)) return 'args.issueFiles must be an array of absolute paths';
  for (let i = 0; i < a.issueFiles.length; i++) {
    if (!isAbsolute(a.issueFiles[i])) return `args.issueFiles[${i}] must be an absolute path on one line`;
  }
  if (typeof a.head !== 'string' || !SHA.test(a.head)) return 'args.head must be a 40 or 64 character lowercase hex sha';
  if (!isLines(a.destinations, isLine)) return 'args.destinations must be an array of non-empty single-line strings';
  if (a.kind !== 'source') return null;
  if (!isAbsolute(a.rangeDiff)) return 'args.rangeDiff must be an absolute path on one line';
  if (!isObject(a.coherenceSchema)) return 'args.coherenceSchema must be an object';
  if (!isLines(a.sourceGlobs, isLine)) return 'args.sourceGlobs must be an array of non-empty single-line strings';
  if (!isLines(a.domainSkills, isLine)) return 'args.domainSkills must be an array of non-empty single-line strings';
  if (!isLine(a.decided)) return 'args.decided must be a non-empty single-line string';
  if (!isLine(a.writeUps)) return 'args.writeUps must be a non-empty single-line string';
  return null;
}

// Each block is the text between a fence line and the line that closes it, and a closing line has at least as many backticks as the opening one.
function fences(text) {
  const blocks = [];
  let open = null;
  for (const raw of text.split('\n')) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (open === null) {
      const m = new RegExp('^(\\x60{3,})[^\\x60]*$').exec(line);
      if (m) open = { ticks: m[1].length, body: [] };
    } else if (new RegExp('^\\x60{' + open.ticks + ',}[ \\t]*$').test(line)) {
      blocks.push(open.body.join('\n'));
      open = null;
    } else {
      open.body.push(line);
    }
  }
  return { blocks, unclosed: open !== null };
}

function entries(list, k, kind) {
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    const at = `array ${k} entry ${i + 1}`;
    if (!isObject(e)) return { cause: `${at} is not an object` };
    if (!isText(e.where) || !isText(e.text)) return { cause: `${at} lacks its where or text` };
    if (kind === 'review') {
      if (!SEVERITIES.includes(e.severity)) return { cause: `${at} has an unknown severity` };
      out.push({ severity: e.severity, where: e.where, text: e.text });
    } else if (kind === 'criteria') {
      if (!CRITERIA_SEVERITIES.includes(e.severity)) return { cause: `${at} has a severity other than important or hand-check` };
      out.push({ severity: e.severity, where: e.where, text: e.text });
    } else {
      out.push({ where: e.where, text: e.text });
    }
  }
  return { list: out };
}

function parseReply(reply, kinds) {
  if (reply === null || reply === undefined) return { cause: 'the reply was null' };
  if (typeof reply !== 'string') return { cause: 'the reply was not text' };
  if (reply.trim() === '') return { cause: 'the reply was empty text' };
  const { blocks, unclosed } = fences(reply);
  if (unclosed) return { cause: 'a fence in the reply is not closed' };
  if (blocks.length === 0) return { cause: 'the reply held no fenced array' };
  if (blocks.length !== kinds.length) return { cause: `the reply held ${blocks.length} fenced arrays, expected ${kinds.length}` };
  const lists = [];
  for (let i = 0; i < blocks.length; i++) {
    let value;
    try {
      value = JSON.parse(blocks[i]);
    } catch {
      return { cause: `array ${i + 1} did not parse as JSON` };
    }
    if (!Array.isArray(value)) return { cause: `array ${i + 1} is not an array` };
    const got = entries(value, i + 1, kinds[i]);
    if (got.cause) return got;
    lists.push(got.list);
  }
  return { lists };
}

function coherenceProblem(c) {
  if (!isObject(c)) return 'the return is not an object';
  if (!isObject(c.sources)) return 'sources must be an object';
  if (!Array.isArray(c.findings) || !Array.isArray(c.proposals)) return 'findings and proposals must be arrays';
  for (const f of c.findings) {
    if (!isObject(f) || !['symbol', 'lens', 'where', 'what', 'citation', 'fix'].every((k) => isText(f[k])) || !SIZES.includes(f.size)) {
      return 'a finding lacks a text field or holds an unknown size';
    }
  }
  for (const p of c.proposals) {
    if (!isObject(p) || !['heading', 'rule', 'exemplar', 'citation'].every((k) => isText(p[k])) || !isLines(p.sites, isText) || !isLines(p.diverging, isText)) {
      return 'a proposal lacks a text field, its sites or its diverging list';
    }
  }
  return null;
}

async function reviewCall(a, mode) {
  const full = mode === 'full';
  const range = `origin/${a.integrationBranch}...${a.runBranch}`;
  const prompt = (
    full
      ? [
          `Review the run branch ${a.runBranch}.`,
          'Mode: full',
          `Issue files: ${JSON.stringify(a.issueFiles)}`,
          `Destinations: ${JSON.stringify(a.destinations)}`,
          `Range: ${range}`,
          'Run this command once with the Skill tool, before anything else:',
          `/code-review medium --max-findings all ${range}`,
        ]
      : [
          `Check the acceptance criteria of the folded issues against the run branch ${a.runBranch}.`,
          'Mode: criteria-only',
          `Issue files: ${JSON.stringify(a.issueFiles)}`,
          `Destinations: ${JSON.stringify(a.destinations)}`,
          `Range: ${range}`,
          'Run no code review.',
        ]
  ).join('\n');
  const kinds = full ? ['review', 'helpers', 'criteria'] : ['criteria'];
  let cause = '';
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    let parsed;
    try {
      const reply = await agent(prompt, { agentType: 'milestone-driver:reviewer', label: `review ${attempt}`, phase: 'Review' });
      parsed = parseReply(reply, kinds);
    } catch (err) {
      parsed = { cause: `the call threw: ${oneLine(err && err.message)}` };
    }
    if (parsed.lists) {
      const criteria = parsed.lists[parsed.lists.length - 1];
      return { review: full ? { findings: parsed.lists[0], helpers: parsed.lists[1], criteria } : { findings: [], helpers: [], criteria } };
    }
    cause = parsed.cause;
    if (attempt < ATTEMPTS) log(`review attempt ${attempt} failed: ${cause}`);
  }
  return { review: null, notice: `review failed twice: ${cause}` };
}

async function coherenceCall(a) {
  const prompt = [
    `Review the run branch ${a.runBranch} for coherence.`,
    `Diff path: ${a.rangeDiff}`,
    `Head sha: ${a.head}`,
    `Range: origin/${a.integrationBranch}...${a.runBranch}`,
    `Earlier write-up paths: ${a.writeUps}`,
    `Decided items: ${a.decided}`,
    `sourceGlobs: ${JSON.stringify(a.sourceGlobs)}`,
    `domainSkills: ${a.domainSkills.length > 0 ? JSON.stringify(a.domainSkills) : 'none'}`,
  ].join('\n');
  let out;
  try {
    out = await agent(prompt, { agentType: 'milestone-coherence-reviewer:coherence-reviewer', schema: a.coherenceSchema, label: 'coherence', phase: 'Review' });
  } catch (err) {
    return { coherence: null, notice: `coherence skipped: the call threw: ${oneLine(err && err.message)}` };
  }
  if (out === null || out === undefined) return { coherence: null, notice: 'coherence skipped: the agent returned nothing' };
  const problem = coherenceProblem(out);
  if (problem) return { coherence: null, notice: `coherence skipped: ${problem}` };
  return { coherence: out };
}

async function run() {
  const problem = check(args);
  if (problem) return { error: problem };
  const notices = [];
  phase('Review');
  if (args.kind !== 'source') {
    notices.push(
      args.kind === 'documents'
        ? 'documents only: no path of the range matches sourceGlobs, so /code-review and coherence were skipped'
        : 'empty range: the range is empty, so /code-review and coherence were skipped',
    );
    const only = await reviewCall(args, 'criteria-only');
    if (only.notice) notices.push(only.notice);
    return { head: args.head, review: only.review, coherence: null, notices };
  }
  const [r, c] = await parallel([() => reviewCall(args, 'full'), () => coherenceCall(args)]);
  const reviewed = r ?? { review: null, notice: 'review failed twice: the call was lost' };
  const cohered = c ?? { coherence: null, notice: 'coherence skipped: the call was lost' };
  if (reviewed.notice) notices.push(reviewed.notice);
  if (cohered.notice) notices.push(cohered.notice);
  return { head: args.head, review: reviewed.review, coherence: cohered.coherence, notices };
}

try {
  return await run();
} catch (err) {
  return { error: `review failed unexpectedly: ${oneLine(err && err.message)}` };
}
