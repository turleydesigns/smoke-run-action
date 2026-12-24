// Smoke Run check: runs a free, read-only Smoke Run check on a deploy URL, writes the job summary
// and outputs, posts (or updates) one PR comment and sets a commit status that links to the full
// report. Node 20+, no dependencies. No em dashes.

import { appendFileSync, readFileSync } from 'node:fs';
import {
  STATUS_CONTEXT,
  COMMENT_MARKER,
  contextFromEvent,
  issuesOf,
  renderMarkdown,
  reportUrl,
  shouldFail,
  statusDescription,
  statusState,
  verdictOf,
  SITE,
} from './lib.mjs';

const env = process.env;
const input = (name, def = '') => {
  const v = env[`INPUT_${name.replace(/[ -]/g, '_').toUpperCase()}`];
  return v === undefined || v === '' ? def : v.trim();
};
const truthy = (v) => /^(1|true|yes|on)$/i.test(String(v));

function setOutput(name, value) {
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `${name}=${String(value).replace(/\r?\n/g, ' ')}\n`);
}
function summary(md) {
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${md}\n`);
}
const log = (m) => console.log(m);
const warn = (m) => console.log(`::warning::${m}`);
const fail = (m) => {
  console.log(`::error::${m}`);
  process.exitCode = 1;
};

function readEvent() {
  try {
    return env.GITHUB_EVENT_PATH ? JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8')) : {};
  } catch {
    return {};
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Wait until the deploy answers (a fresh preview can take a few seconds to come up). */
async function waitForUrl(url, seconds) {
  const until = Date.now() + seconds * 1000;
  let last = 'no answer';
  while (Date.now() < until) {
    try {
      const res = await fetch(url, { method: 'GET', redirect: 'follow', signal: AbortSignal.timeout(15000) });
      if (res.status < 500 && res.status !== 404) return { ok: true, status: res.status };
      last = `HTTP ${res.status}`;
    } catch (e) {
      last = String(e?.message || e).slice(0, 120);
    }
    await sleep(5000);
  }
  return { ok: false, why: last };
}

async function runCheck(url, apiKey, client, timeoutSec) {
  const args = { url };
  if (apiKey) args.api_key = apiKey;
  const body = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'run_revenue_check', arguments: args } };
  let lastErr = '';
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(`${SITE}/api/mcp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-mcp-client': client },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutSec * 1000),
      });
      const text = await res.text();
      let data;
      try {
        data = JSON.parse(text);
      } catch {
        const m = /^data: (.*)$/m.exec(text);
        data = m ? JSON.parse(m[1]) : null;
      }
      if (!res.ok || !data) throw new Error(`HTTP ${res.status}`);
      if (data.error) throw new Error(data.error.message || 'the check service returned an error');
      const r = data.result || {};
      if (r.isError) {
        const msg = (r.content || []).map((c) => c.text).filter(Boolean).join(' ') || 'the check could not run';
        return { limit: true, message: msg };
      }
      // Without a key the result sits at the top level; with a key it sits under proof.
      const sc = r.structuredContent || {};
      const result = sc.proof ? { ...sc.proof, status: sc.status, runId: sc.runId } : sc;
      return { result, keyed: Boolean(sc.runId || sc.proof) };
    } catch (e) {
      lastErr = String(e?.message || e).slice(0, 200);
      if (attempt === 1) await sleep(5000);
    }
  }
  throw new Error(lastErr);
}

async function gh(method, path, token, body) {
  const res = await fetch(`${env.GITHUB_API_URL || 'https://api.github.com'}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'smoke-run-action',
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok) throw new Error(`GitHub ${method} ${path.split('?')[0]}: HTTP ${res.status} ${json?.message || ''}`.trim());
  return json;
}

async function findPr(repo, sha, token) {
  try {
    const pulls = await gh('GET', `/repos/${repo}/commits/${sha}/pulls`, token);
    const open = (pulls || []).find((p) => p.state === 'open');
    return open ? open.number : null;
  } catch (e) {
    warn(`Could not look up the pull request for ${String(sha).slice(0, 7)}: ${e.message}`);
    return null;
  }
}

async function upsertComment(repo, pr, token, body) {
  const comments = await gh('GET', `/repos/${repo}/issues/${pr}/comments?per_page=100`, token);
  const mine = (comments || []).find((c) => typeof c.body === 'string' && c.body.includes(COMMENT_MARKER));
  if (mine) {
    await gh('PATCH', `/repos/${repo}/issues/comments/${mine.id}`, token, { body });
    return `updated comment ${mine.html_url}`;
  }
  const created = await gh('POST', `/repos/${repo}/issues/${pr}/comments`, token, { body });
  return `posted comment ${created?.html_url || ''}`.trim();
}

async function main() {
  const event = readEvent();
  const ctx = contextFromEvent(event, env);
  const url = input('url') || ctx.deployUrl || '';
  const apiKey = input('api-key');
  const token = input('github-token');
  const failOn = input('fail-on', 'broken');
  const client = input('client-name', 'smoke-run-github-action');
  const timeoutSec = Math.min(300, Math.max(30, Number(input('timeout-seconds', '120')) || 120));
  const waitSec = Math.min(600, Math.max(0, Number(input('wait-seconds', '60')) || 0));
  const repo = env.GITHUB_REPOSITORY;
  const sha = input('sha') || ctx.sha;

  if (!/^https?:\/\//i.test(url)) {
    fail('Set the url input to the deploy address to check, for example https://my-app-git-branch.vercel.app');
    return;
  }
  if (apiKey && env.GITHUB_ACTIONS) console.log(`::add-mask::${apiKey}`);

  if (waitSec > 0) {
    const w = await waitForUrl(url, waitSec);
    if (!w.ok) warn(`${url} did not answer within ${waitSec} s (${w.why}). Checking anyway.`);
  }

  log(`Running a free Smoke Run check on ${url}`);
  let out;
  try {
    out = await runCheck(url, apiKey, client, timeoutSec);
  } catch (e) {
    const why = `The Smoke Run check could not reach the service: ${e.message}`;
    summary(`### Smoke Run check could not run\n\n${why}`);
    setOutput('verdict', 'error');
    if (shouldFail('broken', failOn)) fail(why);
    else warn(why);
    return;
  }

  if (out.limit) {
    const why = `Smoke Run did not run the check: ${out.message} Add an api-key input to lift the free daily limit.`;
    summary(`### Smoke Run check skipped\n\n${why}`);
    setOutput('verdict', 'limit');
    warn(why);
    return;
  }

  const result = out.result;
  const verdict = verdictOf(result);
  const link = reportUrl(url, { keyed: out.keyed });
  const md = renderMarkdown({ url, result, verdict, link, sha });

  setOutput('verdict', verdict);
  setOutput('status', result.status || '');
  setOutput('dollars-at-risk', Math.round(Number(result.dollarsAtRisk) || 0));
  setOutput('finding-count', issuesOf(result).length);
  setOutput('report-url', link);
  summary(md);
  log(`Verdict: ${verdict}. ${result.headline || ''}`);
  log(`Full report: ${link}`);

  if (token && repo) {
    if (sha && truthy(input('status', 'true'))) {
      try {
        await gh('POST', `/repos/${repo}/statuses/${sha}`, token, {
          state: statusState(verdict, failOn),
          context: STATUS_CONTEXT,
          description: statusDescription(verdict, result),
          target_url: link,
        });
        log(`Set the "${STATUS_CONTEXT}" status on ${sha.slice(0, 7)}`);
      } catch (e) {
        warn(`Could not set the commit status (give the job "statuses: write"): ${e.message}`);
      }
    }
    if (truthy(input('comment', 'true'))) {
      const pr = Number(input('pr-number')) || ctx.pr || (sha ? await findPr(repo, sha, token) : null);
      if (pr) {
        try {
          log(await upsertComment(repo, pr, token, md));
        } catch (e) {
          warn(`Could not comment on PR #${pr} (give the job "pull-requests: write"; forks get a read-only token): ${e.message}`);
        }
      } else {
        log('No open pull request for this commit, so no comment. The job summary has the result.');
      }
    }
  }

  if (shouldFail(verdict, failOn)) fail(`Smoke Run check: ${verdict}. ${result.headline || ''} Full report: ${link}`);
}

main().catch((e) => fail(`Smoke Run check failed: ${String(e?.message || e).slice(0, 300)}`));
