# Recovery implementation validation — 2026-11-21

## Result

LOCAL_PC, branch codex/audit-recovery-20261111, base d4324c5114bf9c69c0e8d6236b376c48f7d1ea85. Working tree contains the recovery changes. Node 22.23.4, pnpm 9.15.0, Prisma 6.19.3, Next.js 16.4.5, Vitest 4.1.8, Playwright 1.65.0, Lighthouse 13.4.1, locally installed Chrome 157.0.8103.79.

| Command | Exit | Observed result |
|---|---:|---|
| pnpm install --no-frozen-lockfile | 0 | Updated the local graph and lockfile |
| pnpm db:generate | 0 | Generated Prisma Client |
| pnpm audit --prod --json (before) | 1 | 3 high, 7 moderate, 0 critical or low |
| pnpm audit --prod (after) | 0 | Zero known advisories after updating source-map-js, zod, effect and Next.js |
| pnpm lint | 0 | 0 errors and 3 existing warnings in utility scripts |
| pnpm type-check | 0 | Final run after correcting the Lighthouse runner test |
| pnpm run test --maxWorkers=4 --testTimeout=20000 | 0 | 570 passed, 0 failed, 0 skipped in 100 files |
| pnpm exec vitest run (Lighthouse, Docker context, runtime environment) | 0 | 23 passed, 0 failed, 0 skipped |
| pnpm build | 0 | Standalone build and Home chunk gate passed |
| pnpm scan:secrets | 0 | Repository scanner passed |
| pnpm exec playwright install chromium | 1 | CDN returned 403 |
| Local Playwright smoke with installed Chrome and standalone server | 0 | Mobile home rendered, robots.txt and sitemap.xml returned 200 with expected content, migrated SQLite GET/HEAD readiness returned 200 |
| pnpm exec prisma migrate deploy --schema prisma/schema.prisma (disposable SQLite) | 0 | Applied all 11 migrations |

The readiness regression verified 503 for GET and HEAD with an empty SQLite database that accepted SELECT 1, then 200 after applying the migration chain. The migration history test verified zero schema drift. Existing Windows fixtures now use initialized disposable files and normalized SQLite paths. The earlier full attempts had timeouts and failed SQLite fixture setup. The final run passed all tests. The Windows WAL backup fixture uses a longer per-test timeout.

An independent review found gaps in Docker context, migration ergonomics and Windows command argument handling. The context now starts from an allowlist. Compose exposes the migration target via a maintenance service. Lighthouse launches its installed JavaScript CLI directly without a shell and a subprocess test validates delivery of a multiword flag and a URL with an ampersand. The checked-in server command uses platform-neutral syntax and receives bind address, port and proxy exclusions through the child environment. The regression also verifies that the spawned server stops.

The Docker executable and engine were unavailable on LOCAL_PC. Image, real volume ownership, Docker context and Compose startup were not executed. The tracked legacy SQLite file in the base remains in Git history and is excluded from the Docker context and image. Hosted Ubuntu 24.04 browser smoke remains open. Local smoke is independent evidence.

Independent re-review accepted the source remediations after the follow-up fixes. Both working trees were kept uncommitted and unstaged.

All 16 relocated private evidence files were present in the expected project directories. Thirteen matched the relocation manifest's SHA-256. Three Markdown files (manifest entries 1, 2 and 6) differ from their recorded digest. The files and manifest were preserved. Use fresh evidence for production acceptance.

## Changed files

- `.dockerignore`
- `.github/workflows/network-smoke-nightly.yml`
- `AGENTS.md`
- `docker-compose.yml`
- `Dockerfile`
- `docs/README.md`
- `docs/recovery/CURRENT_STATUS.md`
- `docs/recovery/IMPLEMENTATION_PLAN.md`
- `docs/recovery/IMPLEMENTATION_VALIDATION.md`
- `docs/recovery/RELEASE_READINESS.md`
- `eslint.config.mjs`
- `lighthouserc.json`
- `package.json`
- `pnpm-lock.yaml`
- `README.md`
- `scripts/ci/run-lighthouse-budget.mjs`
- `scripts/validate-runtime-env.mjs`
- `src/__tests__/api/ready-sqlite.integration.test.ts`
- `src/__tests__/api/track-retirement.integration.test.ts`
- `src/__tests__/lib/revenue-scorecard.test.ts`
- `src/app/api/ready/route.ts`
- `src/app/api/track/route.ts`
- `tests/ci/backup-and-deploy-approval-contract.test.ts`
- `tests/ci/docker-context-contract.test.ts`
- `tests/ci/lighthouse-budget-runner.test.ts`
- `tests/ci/prisma-migration-chain.test.ts`
- `tests/ci/runtime-env-contract.test.ts`

## 2026-11-26 follow-up

Fresh production dependency and repository secret scans returned 0. The focused Lighthouse, Docker context and runtime validator suite returned 0. A project-contained Docker 29.1.3 daemon started and accepted the build context. The image build stopped at the Docker Hub pull for the pinned Node image with an RBAC access denial (exit 1). No container health or volume claim follows from the context transfer. The legacy tracked SQLite file was inspected read-only. Its five application tables had zero rows and it remains excluded by the build context.

The first exact-commit hosted CI run stopped at Enterprise gate. A full dependency audit identified 1 critical and 14 high advisories, including transitive development tools. After compatible Storybook, Lighthouse, Vite and happy-dom updates plus scoped lockfile remediation, the gate parser recorded zero critical and high advisories, seven moderate and one low. The production-only audit recorded zero advisories. The local full suite still passed 570 tests, with zero failed or skipped. Lint, type-check and build all exited 0.

The updated manually dispatched hosted workflow also builds both Compose targets and checks 503 before migration and 200 after migrating the disposable volume. The workflow uses the hosted Chrome binary when available and keeps Playwright Chromium as its alternative. The independent source review passed. Hosted results must be associated with the exact workflow SHA.

The first hosted Docker build exposed browser/unit test files in the build context without the Vitest matcher declarations. The context now excludes those test sources. Hosted root-cause evidence is the Next.js type-check TS2339 failures in the Docker build step.
