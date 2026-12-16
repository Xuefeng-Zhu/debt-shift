# Debt Shift — build spec

Debt Shift is an overnight crew of AI agents that pays down SonarQube technical debt in a target repo
while the team sleeps, and leaves a morning report plus draft PRs for humans to review. Built for the
WeMakeDevs "Night Shift" hackathon: written with Tirion (Sonar's coding agent), runs on Omega
(Future AGI's agent framework, `@future-agi/omega-core`), checked by SonarQube Cloud.

Target repo for the demo: `Xuefeng-Zhu/OpenSlot` (Next.js 16 / React 19 / TypeScript, vitest,
`npm run lint`, `npm run typecheck`, `npm test`). Local checkout: `/workspace/work/openslot`.
SonarQube Cloud: US region `https://sonarqube.us`, organization `xuefeng-zhu`,
project `Xuefeng-Zhu_OpenSlot`. Token comes from env `SONAR_TOKEN` (send as `Authorization: Bearer`).

## Hard requirements
- TypeScript, Node 22, ESM. `npm run build` (tsc), `npm test` (vitest), `npm run lint` (eslint) must pass.
- Omega packages: `@future-agi/omega-core` (and `-sdk` only if needed). Never the `@omega/*` scope —
  the cookbook imports `@omega/core`; the published name is `@future-agi/omega-core`. Read
  `node_modules/@future-agi/omega-core` types to get real APIs. Reference recipes are in `.refs/`
  (39 crash-safe workflow, 41 nightly, 46 planner/solver/verifier, 52 supervise CLI workers).
- Every unit of work is a persistent step. Killing the process (SIGKILL) at any point and re-running
  `npm run night` must resume from the last saved step and never redo an issue already finished
  (fixed, PR opened, or abandoned). Prove it with an automated test (spawn child, kill it mid-run,
  resume, assert no repeated work) and with `scripts/pull-the-plug.sh`.
- Unattended: no prompts. All model work is bounded by timeouts and a nightly budget (max issues,
  max attempts per issue, max wall-clock).
- Logs: every event appended to `runs/<YYYY-MM-DD>-night.log` as one line
  `HH:MM:SS <role> <message>` (local time with ISO timestamp also in a parallel `runs/<date>-night.jsonl`).
- No secrets in repo. `.env.example` lists the variables.
- Code quality: this repo's own SonarQube quality gate must pass — keep functions small, no
  duplicated blocks, no `any` where avoidable, tests for core logic (aim >80% coverage of src/core).

## Roles (Omega agents / workflow steps)
1. **Triage** — pulls open issues from SonarQube Web API (`/api/issues/search`, project key,
   `issueStatuses=OPEN,CONFIRMED`, paged), grades each for risk with deterministic rules
   (rule type, severity, file is test vs prod, number of lines touched, allowlist of "safe" rule keys
   such as unused imports/vars, prefer-const, redundant type assertions, nested ternaries,
   deprecated APIs with mechanical replacements, `typescript:S1874`, `S1128`, `S6759`, `S3863`, etc.)
   and then lets an LLM agent pick the final ordered batch with a one-line reason each. Output:
   queue of issues, each with a risk grade and reason; skipped issues recorded with reasons.
2. **Fixer** — for one issue, creates a git worktree/branch `debt-shift/<rule>-<shortkey>` in the
   target repo and runs Tirion headless as a worker:
   `tirion --prompt <task> --format result-json --prompt-permission-mode fail-on-ask --timeout <s>
    --cd <worktree> --build-provider-profile openai_codex --build-base-model gpt-6.3-astra`
   (profile/model configurable via env `DEBT_SHIFT_TIRION_PROFILE` / `DEBT_SHIFT_TIRION_MODEL`).
   Parse `outcome`, `session_id`, `usage`; handle exit codes 0 ok, 1 failed, 2 malformed,
   75 connection lost (retry), 130/143 timeout. The task prompt gives the rule, message, file, line,
   and says: smallest change that fixes exactly this issue, no unrelated edits.
   Use Omega's CLI-worker supervision (CommandSubagentRunner / SubagentSupervisor, recipe 52) if it
   fits; otherwise a toolStep that spawns tirion — either way the call is a durable step.
3. **Verifier** — in the worktree: diff must touch only the expected file(s) and stay under a line
   budget; runs the target's checks (configurable commands; for OpenSlot: `npx eslint <files>`,
   `npx tsc --noEmit -p .`, `npx vitest related <files> --run`); optionally re-runs SonarQube
   analysis on the branch (`npx @sonar/scan` with `sonar.branch.name`) and confirms the issue is gone
   and no new issues appear (feature flag, off by default since it is slow). On failure: one retry
   with the failure output fed back to the Fixer (resume the same Tirion session with `--resume`),
   then abandon with a reason.
4. **Publisher** — commits with a clear message, pushes the branch, opens a **draft** PR on the
   target repo via GitHub REST API (`GITHUB_TOKEN`), body lists the Sonar issue link, rule, risk
   grade, checks run. Never merges. Behind flag `DEBT_SHIFT_OPEN_PRS=1`; otherwise keeps local
   branches only (dry run).
5. **Reporter** — LLM agent writes `reports/<date>-morning-report.md`: summary line, before/after
   (issues count, quality gate status, debt minutes from `/api/measures/component` metrics
   `sqale_index,code_smells,bugs,vulnerabilities`), fixed items with PR links, abandoned items with
   reasons, skipped categories, time/attempt/token usage, and "what needs a human". Also a short
   version suitable for Slack.

## LLM for Omega agents
Triage-pick and Reporter need a model. Implement an Omega model provider adapter that shells out to
Tirion headless in read-only ask mode (`tirion --prompt ... --mode ask --format result-json
--build-provider-profile openai_codex ...`) so all model calls ride the same Codex subscription.
Also support Omega's scripted/testing model so tests run with no network. Choose via env
`DEBT_SHIFT_MODEL=tirion|scripted`.

## Durability design
- `state/` directory (gitignored): Omega workflow checkpoints in a file store (recipe 39
  "save checkpoints to your own store"), plus `state/ledger.json` with per-issue status
  `queued|fixing|verifying|publishing|done|abandoned|skipped`, attempts, timestamps, tirion session id.
  Write atomically (tmp + rename).
- On start: if a night is in progress (same night id), resume; issues in `done|abandoned|skipped`
  are never touched; an issue caught mid-step resumes at that step (a Tirion call in flight re-runs
  via `--resume <session_id>` when the id was saved).
- `npm run night` = run one night. `npm run night -- --resume` explicit. `npm run report` = only
  regenerate the report. `npm run status` = print ledger summary.
- Graceful shutdown on SIGTERM; SIGKILL safe by construction.

## Repo layout
```
src/
  core/        ledger, config, log, risk rules, prompt builders (pure, well tested)
  sonar/       SonarQube Web API client
  tirion/      headless worker wrapper + Omega model provider adapter
  git/         worktree/branch/diff helpers
  github/      draft PR client
  agents/      triage, fixer, verifier, publisher, reporter definitions
  workflows/   night workflow (Omega defineWorkflow + runner + checkpoint store)
  cli.ts       entrypoints
scripts/pull-the-plug.sh   start night, kill -9 after N seconds, restart, show resume
test/        vitest, incl. crash-resume test with fakes (fake sonar, fake tirion script)
runs/        logs (committed for submission)
reports/     morning reports
README.md    what the agents do, how they work together, how to run, tools used
             (Tirion main build tool, Omega, SonarQube Cloud, Codex model via Tirion), env vars
.env.example
sonar-project.properties  (org xuefeng-zhu, key Xuefeng-Zhu_debt-shift, host https://sonarqube.us)
```

## Build order (commit after each, conventional commits)
1. Scaffold: package.json, tsconfig, eslint, vitest, .gitignore, .env.example, sonar-project.properties.
2. core (config, log, ledger, risk rules) + tests.
3. sonar client + tests with fixtures.
4. tirion worker wrapper + model adapter + fake tirion script for tests.
5. git + github helpers.
6. agents + night workflow on Omega with durable checkpoints; crash-resume test.
7. reporter + report template; `scripts/pull-the-plug.sh`.
8. README.
