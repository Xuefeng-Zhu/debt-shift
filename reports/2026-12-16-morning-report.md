> **Interim dry run — paused for the execution deadline.** The end time below is the snapshot time. No final project refresh was performed.

# Morning report — 2026-12-16

0 fixed, 0 abandoned, 34 skipped; 0 draft PRs.

Started 2026-12-16T21:50:27.075Z · Ended 2026-12-16T21:58:41.585Z

## SonarQube Cloud

| Metric | Before | After |
| --- | ---: | ---: |
| Open and confirmed | 36 | — |
| Quality gate | NONE | — |
| Debt (minutes) | 375 | — |
| Code smells | 21 | — |
| Bugs | 4 | — |
| Vulnerabilities | 11 | — |

These are project snapshots. Local commits do not change the analyzed branch.

## Selected issues

### [AaKAsFE7noY45JYG_yby](https://sonarqube.us/project/issues?id=Xuefeng-Zhu_OpenSlot&open=AaKAsFE7noY45JYG_yby) — verifying

`typescript:S6850` · `src/components/ui/card.tsx` · medium risk

CardTitle forwards children through spread props; explicitly rendering them inside h3 preserves behavior.

Branch: `debt-shift/S6850-5JYG_yby`

Checks passed: `npx eslint src/components/ui/card.tsx`, `npx tsc --noEmit -p .`

Attempts: 1 · Fixer tokens: 44723 in / 270 out

### [AaKAsFE9noY45JYG_ybz](https://sonarqube.us/project/issues?id=Xuefeng-Zhu_OpenSlot&open=AaKAsFE9noY45JYG_ybz) — queued

`typescript:S6850` · `src/components/ui/drawer.tsx` · medium risk

DrawerTitle forwards children through spread props; explicitly rendering them inside h2 preserves behavior.

Checks passed: none

Attempts: 0 · Fixer tokens: unknown

## Skipped

- Needs human review: VULNERABILITY: 11
- Rule not allowlisted: typescript:S8786: 17
- Rule not allowlisted: javascript:S8786: 1
- Rule not allowlisted: typescript:S6852: 1
- Needs human review: BUG: 4

## What needs a human

Resume the saved verifier step for CardTitle before reviewing the change. DrawerTitle remains queued. No pushes or PRs.

## Slack

Debt Shift 2026-12-16: 0 fixed, 0 abandoned, 34 skipped; 0 draft PRs.

