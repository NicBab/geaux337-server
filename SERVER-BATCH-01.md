# Server foundation — batch 01

All listed paths are new in the independent server repository. Existing frontend repos are unchanged.

| Change | Path                                                              | Responsibility                                                          |
| ------ | ----------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Create | `.env.example`                                                    | Placeholder-only local settings                                         |
| Create | `.gitignore`                                                      | Secrets/build/cache/generated output exclusion                          |
| Create | `.prettierignore`                                                 | Exclude generated artifacts and approved AGENTS                         |
| Create | `AGENTS.md`                                                       | Unchanged approved Novaris backend instructions                         |
| Create | `README.md`                                                       | Installation and database handoff                                       |
| Create | `SERVER-BATCH-01.md`                                              | File manifest, decisions and acceptance                                 |
| Create | `eslint.config.mjs`                                               | TypeScript source lint rules                                            |
| Create | `package-lock.json`                                               | Dependency lock                                                         |
| Create | `package.json`                                                    | ESM server scripts and pinned dependency ranges                         |
| Create | `prisma.config.ts`                                                | Prisma CLI config and modular folder                                    |
| Create | `prisma/migrations/20261220173000_initial_identity/migration.sql` | Initial additive user table migration                                   |
| Create | `prisma/migrations/migration_lock.toml`                           | PostgreSQL migration provider lock                                      |
| Create | `prisma/models/user.prisma`                                       | Minimal Clerk identity mapping                                          |
| Create | `prisma/schema.prisma`                                            | Shared datasource/generator                                             |
| Create | `src/app.ts`                                                      | Express composition and security headers                                |
| Create | `src/config/env.ts`                                               | Runtime validated configuration                                         |
| Create | `src/config/prisma.ts`                                            | Single Prisma client initialization using PrismaPg                      |
| Create | `src/middleware/error-handler.ts`                                 | Generic nonleaking HTTP error response                                  |
| Create | `src/middleware/not-found.ts`                                     | 404 response                                                            |
| Create | `src/platform/database-health.ts`                                 | Technical database readiness probe                                      |
| Create | `src/routes/health.routes.ts`                                     | Health endpoint registration                                            |
| Create | `src/server.ts`                                                   | Startup and shutdown lifecycle                                          |
| Create | `tests/integration/health.test.ts`                                | HTTP readiness and error tests using injected probe                     |
| Create | `tsconfig.json`                                                   | Strict NodeNext configuration                                           |
| Create | `src/platform/clerk.ts`                                           | Clerk SDK-based bearer session verification                             |
| Create | `src/modules/auth/auth.types.ts`                                  | Verified session subject and identity contract                          |
| Create | `src/modules/auth/auth.repository.ts`                             | Idempotent local identity upsert                                        |
| Create | `src/modules/auth/auth.service.ts`                                | Identity synchronization orchestration                                  |
| Create | `src/modules/auth/auth.controller.ts`                             | Verified identity HTTP response                                         |
| Create | `src/modules/auth/auth.routes.ts`                                 | Session endpoint and protection middleware composition                  |
| Create | `src/middleware/require-clerk-session.ts`                         | Authentication enforcement, no client role trust                        |
| Create | `tests/integration/auth.test.ts`                                  | Unauthenticated, disabled, rejected and verified-identity HTTP coverage |

## Acceptance results

- PASS — dependency installation and root dependency lock metadata match. Prisma CLI, client and PostgreSQL adapter pinned to 7.10.1; Clerk backend SDK pinned to 3.41.0. No upgrade to Prisma 8 release candidate.
- PASS — `npm run db:validate`, `npm run db:generate`, `npx prisma format`, `npm run lint`, `npm run typecheck`, `npm run build`, `npm run format:check`.
- PASS — `npm run test:integration`: 4 targeted HTTP tests with locally generated RSA keys and synthetic JWTs verified using the real Clerk SDK's networkless verification. Assertions cover disabled auth, missing/cookie-only/malformed/expired/wrong-issuer/wrong-origin/invalid-signature/pending/missing session and origin claims, correct verified identity, ignored client privilege claims, CORS restriction, sanitized database errors and health readiness. An initial synthetic token lacked the SDK's expected session-token category; the test fixture was corrected. No authentication check was weakened.
- PASS — isolated PostgreSQL 16.16 development test instance (not the mini PC): generated migration SQL from empty schema, reviewed additive DDL, applied `npm run db:deploy` with a non-superuser database owner, verified `npm run db:status`, ran `npx prisma migrate diff --from-config-datasource --to-schema prisma --exit-code` with no difference, verified concurrent idempotent identity upsert and real database readiness. Compiled server startup and graceful shutdown passed against this instance. Temporary test database stopped; no user database was accessed.
- PASS — targeted architecture/import inspection of 15 authored server source files, no prohibited layer imports, unresolvable internal imports or dependency cycles; single-line relation check (no relations yet). Backend AGENTS copied unchanged, 13,502 bytes. No established automated architecture checker in this new repo; review is not a full security audit.
- NOT RUN — user's mini-PC connection, real Clerk tenant/sign-in/social OAuth, frontend Clerk integration, authorization/membership/lifecycle policies, security release regression, deployment. The user must set their own database and Clerk configuration and verify connectivity.
- Design decisions — internal PostgreSQL UUID plus immutable unique Clerk subject, no credential or role columns yet, authenticated idempotent session bootstrap, bearer-only API, loopback API bind by default, explicit allowed frontend origins and issuer, no automatic organizer/admin grant. Future business and authorization models are deliberately not committed until their module requirements are reviewed.
