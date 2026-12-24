// Pure helpers for the Smoke Run check action: turn a free check result into a verdict, a PR
// comment, a commit status and outputs. No network, no dependencies. No em dashes.

export const SITE = 'https://getsmokerun.com';
export const COMMENT_MARKER = '<!-- smoke-run-check -->';
export const STATUS_CONTEXT = 'Smoke Run check';

/** A finding the check could not verify from outside (it needs a connected run) is a note, not an issue. */
export function isUnverifiable(f) {
  return typeof f?.confidence === 'string' && f.confidence.startsWith('unverifiable');
}

/** Critical and warning findings the check actually saw (confirmed or likely). */
export function issuesOf(result) {
  const findings = Array.isArray(result?.findings) ? result.findings : [];
  return findings.filter((f) => f && (f.severity === 'critical' || f.severity === 'warning') && !isUnverifiable(f));
}

/** Not checked from outside: warnings or criticals marked unverifiable. */
export function notesOf(result) {
  const findings = Array.isArray(result?.findings) ? result.findings : [];
  return findings.filter((f) => f && (f.severity === 'critical' || f.severity === 'warning') && isUnverifiable(f));
}

/** Verdict from a check result. Only findings the check saw count; notes it could not verify do not. */
export function verdictOf(result) {
  if (!result || result.status === 'inconclusive') return 'inconclusive';
  const issues = issuesOf(result);
  if (issues.some((f) => f.severity === 'critical')) return 'broken';
  if (Number(result.dollarsAtRisk) > 0 || issues.length > 0) return 'at-risk';
  return 'healthy';
}

const LABEL = {
  healthy: 'No breaks found',
  'at-risk': 'At risk',
  broken: 'Broken',
  inconclusive: 'Inconclusive',
};

const ICON = { healthy: '\u2705', 'at-risk': '\u26a0\ufe0f', broken: '\u274c', inconclusive: '\u2754' };

/** Does this verdict fail the job under the fail-on input? */
export function shouldFail(verdict, failOn) {
  const mode = String(failOn || 'broken').trim().toLowerCase();
  if (mode === 'never') return false;
  if (mode === 'at-risk') return verdict === 'broken' || verdict === 'at-risk';
  return verdict === 'broken';
}

/** The link to the full report: the free check page, prefilled, which runs it again in a browser. */
export function reportUrl(url, { keyed = false } = {}) {
  if (keyed) return `${SITE}/dashboard/runs?utm_source=github-action&utm_medium=integration`;
  const q = new URLSearchParams({ url, utm_source: 'github-action', utm_medium: 'integration' });
  return `${SITE}/teardown?${q.toString()}`;
}

function money(n) {
  const v = Math.round(Number(n) || 0);
  return `$${v.toLocaleString('en-US')}`;
}

function oneLine(s, max = 300) {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 3)}...` : t;
}

function cell(s, max) {
  return oneLine(s, max).replace(/\|/g, '\\|');
}

/** Commit status description, max 140 characters (GitHub's limit). */
export function statusDescription(verdict, result) {
  const n = issuesOf(result).length;
  let d;
  if (verdict === 'inconclusive') d = 'The check could not finish. Open the report for why.';
  else if (verdict === 'healthy') d = 'No breaks found on the pages checked.';
  else d = `${LABEL[verdict]}: ${n} issue${n === 1 ? '' : 's'}${Number(result?.dollarsAtRisk) > 0 ? `, about ${money(result.dollarsAtRisk)}/mo at risk (estimate)` : ''}.`;
  return d.slice(0, 140);
}

export function statusState(verdict, failOn) {
  if (verdict === 'inconclusive') return 'error';
  return shouldFail(verdict, failOn) ? 'failure' : 'success';
}

/** The PR comment / job summary body. */
export function renderMarkdown({ url, result, verdict, link, sha }) {
  const findings = Array.isArray(result?.findings) ? result.findings : [];
  const issues = issuesOf(result);
  const notes = notesOf(result);
  const passed = findings.filter((f) => f && f.severity === 'ok').length;
  const L = [];
  L.push(COMMENT_MARKER);
  L.push(`### ${ICON[verdict]} Smoke Run check: ${LABEL[verdict]}`);
  L.push('');
  L.push(`**Site:** ${url}${sha ? `  \n**Commit:** \`${String(sha).slice(0, 7)}\`` : ''}`);
  if (result?.headline) L.push('', oneLine(result.headline, 400));
  if (Number(result?.dollarsAtRisk) > 0) {
    L.push('', `**At risk:** about ${money(result.dollarsAtRisk)} ${result.window || 'per month'} (an estimate from default order value and conversion, not measured sales).`);
  }
  if (issues.length) {
    L.push('', '| Severity | What broke | Where | Fix |', '|---|---|---|---|');
    for (const f of issues.slice(0, 10)) {
      L.push(`| ${f.severity === 'critical' ? 'critical' : 'warning'} | ${cell(f.whatBroke, 220)} | ${cell(f.where, 120)} | ${cell(f.fix || '', 200)} |`);
    }
    if (issues.length > 10) L.push('', `...and ${issues.length - 10} more in the full report.`);
  }
  if (passed) L.push('', `${passed} check${passed === 1 ? '' : 's'} passed.`);
  if (notes.length) {
    L.push('', `<details><summary>${notes.length} thing${notes.length === 1 ? '' : 's'} a free check cannot verify from outside</summary>`, '');
    for (const f of notes.slice(0, 10)) L.push(`- **${cell(f.where, 120)}**: ${oneLine(f.whatBroke, 240)}`);
    L.push('', '</details>');
  }
  L.push('', `[Open the full report](${link})`);
  L.push('', '<sub>Free, read-only check of public pages by <a href="https://getsmokerun.com/?utm_source=github-action&utm_medium=integration">Smoke Run</a>. It never submits a form or pays, so a clean result does not mean nothing is broken.</sub>');
  return L.join('\n');
}

/** Where to post: the PR number and the commit sha, read from the workflow event. */
export function contextFromEvent(event, env) {
  const e = event || {};
  const pr = e.pull_request?.number ?? (e.issue?.pull_request ? e.issue.number : null) ?? null;
  const sha = e.pull_request?.head?.sha || e.deployment?.sha || env.GITHUB_SHA || null;
  const deployUrl = e.deployment_status?.environment_url || e.deployment_status?.target_url || null;
  return { pr, sha, deployUrl };
}
