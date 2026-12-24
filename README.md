# Smoke Run check

A GitHub Action that runs a free, read-only [Smoke Run](https://getsmokerun.com/?utm_source=github-action-readme&utm_medium=integration) check on a deploy URL and puts the result where you review code:

- one comment on the pull request, updated on every run (no comment spam);
- a **Smoke Run check** commit status that links to the full report;
- the job summary and step outputs, so later steps can act on the verdict.

The check opens the page you give it and links on the same site (up to 25 pages), looks for broken pages, dead links and problems on the path to a lead or a sale, and follows a checkout link with a plain page request. It never submits a form, never adds to a cart and never pays. A clean result does not mean nothing is broken: logged-in steps, carts and payments are not tested by the free check.

## Quick start: check every Vercel (or Netlify) preview

Most hosts send a `deployment_status` event when a preview is ready. Check that URL:

```yaml
name: Smoke Run check
on: deployment_status
permissions:
  contents: read
  statuses: write
  pull-requests: write
jobs:
  smoke-run:
    if: github.event.deployment_status.state == 'success'
    runs-on: ubuntu-latest
    steps:
      - uses: turleydesigns/smoke-run-action@v1
```

On a `deployment_status` event the action uses the deployment URL and finds the open pull request for that commit.

## Check a fixed URL on every pull request

```yaml
name: Smoke Run check
on: pull_request
permissions:
  contents: read
  statuses: write
  pull-requests: write
jobs:
  smoke-run:
    runs-on: ubuntu-latest
    steps:
      - uses: turleydesigns/smoke-run-action@v1
        with:
          url: https://staging.example.com
          fail-on: broken
```

## Inputs

| Input | Default | What it does |
|---|---|---|
| `url` | deployment URL on `deployment_status` | The address to check. |
| `api-key` | none | Optional Smoke Run API key. Lifts the free daily limit and stores runs in your account. Pass it from a secret: `${{ secrets.SMOKERUN_API_KEY }}`. |
| `fail-on` | `broken` | `broken` fails the job on a critical finding, `at-risk` also on warnings, `never` only reports. |
| `comment` | `true` | Post or update one PR comment. |
| `status` | `true` | Set the **Smoke Run check** commit status. |
| `pr-number` | found from the event or commit | Pull request to comment on. |
| `sha` | PR head, deployment sha or `GITHUB_SHA` | Commit for the status. |
| `wait-seconds` | `60` | Wait for a fresh deploy to answer before checking. |
| `timeout-seconds` | `120` | Give up on the check after this long (30 to 300). |
| `github-token` | `${{ github.token }}` | Token for the comment and status. |

## Outputs

| Output | Values |
|---|---|
| `verdict` | `healthy`, `at-risk`, `broken`, `inconclusive`, `limit` (free daily limit reached) or `error` |
| `status` | `complete` or `inconclusive` |
| `dollars-at-risk` | Estimated monthly dollars at risk. An estimate from default order value and conversion, not measured sales. |
| `finding-count` | Critical and warning findings the check saw. Things it cannot verify from outside are listed in the comment but not counted. |
| `report-url` | Link to the full report. |

## Good to know

- **Protected previews.** If your previews sit behind a login (for example Vercel Deployment Protection), the check sees the login page. Check a public URL, or allow the preview to be reached without a login.
- **Free limit.** Without a key the free check has a small daily limit per caller. GitHub's runners share addresses, so add an `api-key` if you run it often.
- **Forks.** Pull requests from forks get a read-only token, so the comment and status are skipped with a warning; the job summary still has the result.
- **The full report** link opens the free check page for your URL, which runs the same check again in your browser with the money map and every finding.
- **Data.** The check stores nothing about your site without a key. See the [privacy page](https://getsmokerun.com/privacy) and [terms](https://getsmokerun.com/terms).

Want the money path walked in a real browser every day, checks on every push with screenshots, and alerts when payments stop? That is the paid [Smoke Run Watch](https://getsmokerun.com/pricing?utm_source=github-action-readme&utm_medium=integration).

## License

MIT. Smoke Run is run by Turley Designs.
