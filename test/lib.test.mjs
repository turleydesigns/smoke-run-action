import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMMENT_MARKER, contextFromEvent, renderMarkdown, reportUrl, shouldFail, statusDescription, statusState, verdictOf } from '../src/lib.mjs';

const crit = { severity: 'critical', whatBroke: 'Checkout link returns 404', where: '/pricing | Buy', fix: 'Point the button at the live checkout' };
const warnF = { severity: 'warning', whatBroke: 'No analytics', where: 'site' };
const ok = { severity: 'ok', whatBroke: 'Landing page loads', where: '/' };

test('verdict follows the same rules as the Smoke Run feed', () => {
  assert.equal(verdictOf({ status: 'complete', findings: [crit, ok] }), 'broken');
  assert.equal(verdictOf({ status: 'complete', findings: [warnF] }), 'at-risk');
  assert.equal(verdictOf({ status: 'complete', dollarsAtRisk: 120, findings: [ok] }), 'at-risk');
  assert.equal(verdictOf({ status: 'complete', findings: [ok] }), 'healthy');
  assert.equal(verdictOf({ status: 'inconclusive', findings: [crit] }), 'inconclusive');
  assert.equal(verdictOf(null), 'inconclusive');
});

test('findings the check could not verify from outside are notes, not issues', () => {
  const note = { severity: 'warning', whatBroke: 'Cannot confirm the form delivers', where: 'Lead form', confidence: 'unverifiable_from_outside' };
  assert.equal(verdictOf({ status: 'complete', findings: [note, ok] }), 'healthy');
  const md = renderMarkdown({ url: 'https://a.example', result: { status: 'complete', findings: [note, ok] }, verdict: 'healthy', link: 'L' });
  assert.match(md, /1 thing a free check cannot verify from outside/);
  assert.doesNotMatch(md, /\| Severity \|/);
});

test('fail-on decides the job and the status state', () => {
  assert.equal(shouldFail('broken', 'broken'), true);
  assert.equal(shouldFail('at-risk', 'broken'), false);
  assert.equal(shouldFail('at-risk', 'at-risk'), true);
  assert.equal(shouldFail('broken', 'never'), false);
  assert.equal(shouldFail('broken', ''), true);
  assert.equal(statusState('inconclusive', 'broken'), 'error');
  assert.equal(statusState('broken', 'never'), 'success');
  assert.equal(statusState('broken', 'broken'), 'failure');
});

test('report link is the prefilled free check page with github-action attribution', () => {
  const u = new URL(reportUrl('https://my-app.vercel.app/'));
  assert.equal(u.origin + u.pathname, 'https://getsmokerun.com/teardown');
  assert.equal(u.searchParams.get('url'), 'https://my-app.vercel.app/');
  assert.equal(u.searchParams.get('utm_source'), 'github-action');
  assert.match(reportUrl('x', { keyed: true }), /\/dashboard\/runs/);
});

test('status description fits GitHub limit and labels dollars as an estimate', () => {
  const d = statusDescription('broken', { dollarsAtRisk: 1234.4, findings: [crit, warnF, ok] });
  assert.ok(d.length <= 140);
  assert.match(d, /2 issues/);
  assert.match(d, /\$1,234\/mo at risk \(estimate\)/);
});

test('markdown has the marker, escapes pipes, links the report and says what the check does not do', () => {
  const md = renderMarkdown({ url: 'https://a.example', result: { status: 'complete', headline: 'One break', dollarsAtRisk: 50, findings: [crit, ok] }, verdict: 'broken', link: 'https://getsmokerun.com/teardown?url=x', sha: 'abcdef1234' });
  assert.ok(md.startsWith(COMMENT_MARKER));
  assert.match(md, /Smoke Run check: Broken/);
  assert.match(md, /\/pricing \\\| Buy/);
  assert.match(md, /\[Open the full report\]\(https:\/\/getsmokerun\.com\/teardown\?url=x\)/);
  assert.match(md, /not measured sales/);
  assert.match(md, /never submits a form or pays/);
  assert.match(md, /`abcdef1`/);
  assert.equal(md.includes(String.fromCharCode(8212)), false);
});

test('event context: PR, deployment_status and push', () => {
  assert.deepEqual(contextFromEvent({ pull_request: { number: 7, head: { sha: 's1' } } }, {}), { pr: 7, sha: 's1', deployUrl: null });
  assert.deepEqual(contextFromEvent({ deployment: { sha: 's2' }, deployment_status: { environment_url: 'https://p.vercel.app' } }, {}), { pr: null, sha: 's2', deployUrl: 'https://p.vercel.app' });
  assert.deepEqual(contextFromEvent({}, { GITHUB_SHA: 's3' }), { pr: null, sha: 's3', deployUrl: null });
});
