# Debt Shift

Debt Shift takes a small batch of SonarQube findings through isolated fixes, verification and a morning handoff. **By default it makes local commits in the target repository, not pushes or PRs.** It never merges. The demo target is [OpenSlot](https://github.com/Xuefeng-Zhu/OpenSlot).

## Run one night

Use Node.js 22 (22.18+ recommended), npm, Git with a commit identity, and a trusted checkout of the target with its dependencies installed. Install Tirion on `PATH` and sign in to its `openai_codex` profile. Run from the Debt Shift root:

```sh
npm ci
npm run build
npm run lint
npm test
cp .env.example .env  # first setup only; fill in SONAR_TOKEN and the target path
DEBT_SHIFT_MAX_ISSUES=2 DEBT_SHIFT_OPEN_PRS=0 npm run night
npm run status
```

The CLI reads `.env` when present; exported environment variables take precedence. Start with a clean checkout on the commit you want to fix: worktrees branch from the checkout's **HEAD**, not necessarily the configured PR base. Confirm the project key matches that checkout. Git must be able to write its worktree metadata and refs. Run only one night at a time per state directory.

- `npm run night` starts today's night (local date), continues an unfinished one even across midnight, or does nothing if today's is complete.
- `npm run night -- --resume` explicitly resumes the last saved night. Keep the same checkout, project and settings.
- `npm run status` reads the current ledger counts without credentials.
- `npm run report` regenerates the latest Markdown from saved facts without rerunning fixes or refreshing Sonar. It can make a new model call.

Read `runs/YYYY-MM-DD-night.log` for local time, the adjacent `.jsonl` for ISO timestamps, and `reports/YYYY-MM-DD-morning-report.md` for the summary, issue links, commits, checks, skipped reasons and Slack text. Inspect branches with `git -C /path/to/target worktree list`. Local fixes are not reflected in Cloud metrics until the analyzed branch changes. Treat reports and logs as potentially sensitive; review before sharing.

## The five roles

1. **Triage** pages through open and confirmed findings on SonarQube Cloud US. Deterministic rules exclude unsafe locations, unsupported rules, bugs, vulnerabilities, severe or oversized changes. An Omega agent using Tirion in Ask mode orders eligible issues and gives one reason each. The queue cannot exceed the issue budget.
2. **Fixer** prepares `state/worktrees/debt-shift/<rule>-<shortkey>` and invokes Tirion headlessly in Build mode with `fail-on-ask`. The prompt limits edits to one issue. If present, the main checkout's `node_modules` is symlinked into new worktrees; use trusted targets only. A saved session ID lets a retry use `--resume` with verifier feedback.
3. **Verifier** checks the branch, commit, changed file and added-plus-deleted line count. It runs ESLint, TypeScript and related Vitest tests in the worktree. Optional branch analysis checks for the old issue and new issues. Verification failures retry within budget, then become abandoned.
4. **Publisher** commits verified changes locally. Only `DEBT_SHIFT_OPEN_PRS=1` enables pushing to `origin` and opening a **draft** via the GitHub REST API. It checks for an existing PR before creating one. Humans review and merge.
5. **Reporter** reads the ledger and project snapshots, uses a read-only Omega agent for the handoff, and renders the evidence in a fixed template. If the model is unavailable it still produces a ledger-based report.

## Durability and crash demo

Omega (`@future-agi/omega-core`) runs a `defineWorkflow` graph through `AgentWorkflowRunner`. Each completed superstep emits a checkpoint; the handler writes a temporary file then renames it to `state/<date>/checkpoint.json` before proceeding. `night.json` stores the batch, completed actions, check progress and deadline. `state/ledger.json` records per-issue status, attempts, sessions, timestamps and PR links. The state and worktrees are Git-ignored. Preserve them for recovery.

A restart restores the graph and continues from its next step. An interrupted action may run again; this is not exactly-once execution of external commands. Terminal `done`, `abandoned` and `skipped` keys are excluded even on subsequent nights. SIGTERM requests cancellation; after a hard kill make sure an orphan worker isn't still editing before resuming.

```sh
# Linux with setsid; use on an unfinished or fresh night. This runs real tools.
./scripts/pull-the-plug.sh 60
```

The script disables publishing, starts a separate process group, kills it after the specified seconds, shows status, then resumes and shows status again. Choose a delay long enough to get through startup. For a network-free proof, `npm test -- test/crash.test.ts` kills a real child with fake Sonar and Tirion, checks the saved step and verifies the finished issue wasn't repeated.

## Configuration

| Variable | Default / purpose |
| --- | --- |
| `SONAR_HOST_URL` | `https://sonarqube.us` (US region) |
| `SONAR_ORGANIZATION` / `SONAR_PROJECT_KEY` | `xuefeng-zhu` / `Xuefeng-Zhu_OpenSlot` |
| `SONAR_TOKEN` | Bearer token for the Sonar Web API; keep it out of Git |
| `SONAR_PUBLIC_READS` | `0`; `1` permits tokenless reads on public projects only, with scans disabled. A supplied token still takes precedence. |
| `DEBT_SHIFT_GIT_BIN` / `DEBT_SHIFT_TIRION_BIN` | Optional absolute executable paths. Otherwise each tool is resolved once from absolute entries in the startup `PATH`. Use trusted directories; group- or world-writable binaries and their containing directories are rejected. |
| `DEBT_SHIFT_TARGET` | `/workspace/work/openslot` |
| `DEBT_SHIFT_REPO` / `DEBT_SHIFT_BASE` | `Xuefeng-Zhu/OpenSlot` / `main` for GitHub PRs |
| `DEBT_SHIFT_MODEL` | `tirion` or `scripted` for Triage and Reporter. Scripted mode **does not fake the Fixer or Sonar**. |
| `DEBT_SHIFT_TIRION_PROFILE` / `DEBT_SHIFT_TIRION_MODEL` | `openai_codex` / `gpt-6.3-astra` |
| `DEBT_SHIFT_MAX_ISSUES` / `DEBT_SHIFT_MAX_ATTEMPTS` | `5` issues / `2` attempts per issue |
| `DEBT_SHIFT_MAX_MINUTES` / `DEBT_SHIFT_TIMEOUT_SECONDS` | `480` nightly minutes / `600` seconds per worker invocation or check |
| `DEBT_SHIFT_MAX_LINES` | `50` changed lines |
| `DEBT_SHIFT_CHECKS` | JSON array of argv arrays, no shell. `{file}` is replaced as one argument. See `.env.example`. |
| `DEBT_SHIFT_SCAN` | `0`; set `1` for additional Sonar branch scans (requires analysis access) |
| `DEBT_SHIFT_OPEN_PRS` / `GITHUB_TOKEN` | `0`; opt in with `1` and a token for draft PRs. Configure Git push authentication separately. |

## Tools

**Tirion** was the main build tool for Debt Shift and is also its live Fixer worker. The Omega model adapter calls `tirion --mode ask` for text generation. Both use OpenAI Codex models via Tirion's `openai_codex` profile rather than a separate model API key. Omega supplies orchestration, agent runtime and scripted providers; SonarQube Cloud supplies findings and measures. The separate `sonar-project.properties` identifies Debt Shift itself, not the target. Run `npm test -- --coverage` for the LCOV file used by its scanner.
