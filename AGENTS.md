# Novaris Technologies — Backend Engineering Instructions

Status: Interim mandatory standard. Applies to all Novaris Express/TypeScript/Prisma server repositories. Do not invent architecture to fill gaps in this document. Obtain explicit owner approval for deviations or unresolved conventions.

## 1. Authority and scope

- Read this file, applicable nested instructions, repository documentation, package.json, tsconfig.json, Prisma configuration, test configuration and affected source before editing. Inspect the current repository, not remembered or stale copies.
- Existing source is implementation evidence, not automatic permission to repeat architectural drift. Approved Novaris standards take precedence over incidental patterns. Escalate contradictions before implementing affected changes.
- Preserve validated API contracts, business behavior, authentication, authorization, tenant isolation, location permissions and security. Base44 exports describe approved functionality, not backend architecture. Do not introduce Base44 SDK/runtime dependencies.
- Use strict TypeScript, existing Express/Prisma/PostgreSQL infrastructure and approved dependencies. Do not weaken types, validation, lint, security or architecture checks to make a batch pass.

## 2. Canonical placement

Use existing approved directories; create only those needed. This is a placement reference, not a requirement to scaffold empty directories.

```text
src/
  app.ts                       # Express application composition
  server.ts                    # startup, shutdown, lifecycle
  config/                      # environment and application configuration
  middleware/                  # application-wide HTTP middleware
  routes/                      # top-level route composition
  platform/                    # shared technical infrastructure
  modules/
    <domain>/
      <domain>.routes.ts       # endpoint registration and middleware wiring
      <domain>.controller.ts   # HTTP request/response adaptation
      <domain>.service.ts      # business rules and orchestration
      <domain>.repository.ts   # persistence and database queries
      <domain>.schemas.ts      # runtime validation
      <domain>.types.ts        # domain contracts
prisma/
  schema.prisma                # shared Prisma schema configuration
  models/                      # modular domain model files
  migrations/                  # versioned database migrations
scripts/                       # approved maintenance/development scripts
tests/                        # repository test infrastructure
  integration/                 # integration tests by domain
  architecture/                # architecture checker where established
```

- Domains own cohesive business capabilities. Use established domain vocabulary and existing module boundaries. Do not create generic catch-all modules or arbitrary nested folders.
- Cohesive subdomains are permitted when justified by existing architecture (e.g. auth/mfa, auth/sessions, auth/oauth). Preserve approved submodule conventions. Do not introduce extra layers, wrappers or barrel files simply for organization.
- Shared technical infrastructure belongs in `platform/` using existing subdivisions. Application-specific business logic belongs in modules, not platform, config, middleware or generic utilities. Domain policies and helpers stay with their owner using approved role-specific conventions. If no approved placement exists, request a decision before creating new folders.
- Configuration belongs in `config/`; validate environment variables using the established mechanism. Domain constants stay with their owner. Test fixtures and seeds belong in approved test/development or Prisma seed locations; production modules must not depend on test fixtures.

## 3. Naming and modularity

- New domain folders and role-specific filenames use kebab-case and established domain vocabulary: `<domain>.routes.ts`, `.controller.ts`, `.service.ts`, `.repository.ts`, `.schemas.ts`, `.types.ts`. Use existing approved singular/plural conventions for the domain; do not rename unrelated files.
- Use descriptive names and explicit typed contracts. Keep one cohesive responsibility per module. Avoid generic mixed-responsibility helpers, duplicate services, unnecessary wrappers and new barrel files. Preserve approved public entry points.
- Extract independently meaningful responsibilities from oversized or mixed-layer files. Do not split solely to meet a line count; no universal numerical limit is currently approved.
- No `any` shortcuts, unsafe casts, ignored diagnostics, unvalidated input or redundant types that drift from the actual contract. Fix the cause rather than suppressing errors.

## 4. Mandatory layer separation and dependencies

Normal request flow: routes -> controllers -> services -> repositories -> Prisma/PostgreSQL.

- Routes register endpoints and compose authentication, authorization, validation and middleware. No business workflows or persistence queries.
- Controllers adapt validated HTTP input and authenticated context into service calls and map results to established HTTP responses. No direct Prisma access, raw SQL, transaction workflows or substantial business logic.
- Services own business rules, authorization decisions, orchestration and transaction boundaries using approved transaction infrastructure. No Express Request/Response coupling or direct Prisma model queries. Pass typed transaction context to repositories when required by the established pattern.
- Repositories own persistence, scoped queries, mutations and persistence-specific mapping. No HTTP handling, response construction or business workflow orchestration. Repositories must not import services/controllers/routes.
- Schemas validate and normalize input without persistence or business side effects. Policies evaluate authorization/business constraints using supplied context; obtain required data through approved services/repositories rather than direct database queries in policies.
- Middleware owns HTTP cross-cutting concerns and uses approved auth/service interfaces; do not embed unrelated domain workflows or direct persistence in middleware.
- Platform owns shared technical infrastructure (database lifecycle, errors, HTTP, security, email, validation and other existing approved capabilities). It must not depend on application business modules. Existing composition/startup/transaction infrastructure may manage the database client without becoming a business query layer.
- Cross-domain orchestration belongs to the owning service or existing approved integration boundary. Do not reach into another domain's private repository or introduce reverse dependencies without an approved pattern. Do not duplicate business rules to avoid imports.
- No circular dependencies, including alias-based runtime cycles. Type-only imports do not excuse invalid ownership. Use established aliases and explicit imports. Do not add a new architectural pattern without approval.

## 5. Prisma and database standards

- Retain the existing modular `prisma/models/` structure and shared `prisma/schema.prisma`. Add models to the appropriate domain file. Do not consolidate into a monolithic schema or invent alternate schema directories.
- Every `@relation(...)` declaration must remain on a single physical line. Verify this after formatting. Preserve existing naming, ID, timestamp, relation, index and constraint conventions.
- Use approved Prisma client initialization and transaction patterns. Business model operations and raw SQL belong in repositories. Parameterize queries; no unsafe SQL interpolation. Maintenance scripts or infrastructure exceptions require explicit scope and approval where not already established.
- Scope reads, writes, deletes, counts, aggregates, nested relations and bulk operations to authorized tenant/location context as applicable. Use database constraints and transactions to preserve invariants. Do not rely on globally unique IDs as authorization.
- Review migration SQL, indexes, foreign keys, data compatibility and destructive changes. Do not reset databases, edit applied migrations, drop data, run production migrations or seed production without explicit authorization. Do not substitute `db push` for the established migration workflow.
- After schema changes, run applicable Prisma validation and client generation before type checking/builds. Use existing migration commands against an authorized development/test database. Verify migration behavior where required. Never claim a migration was applied if it was not.

## 6. Authentication, authorization and security

- Preserve existing session/cookie security, refresh/revocation, OAuth, MFA, recovery, email verification, rate limits, CSRF, CORS and platform-admin separation. Use existing security middleware and service/policy boundaries. No competing auth implementations or bypasses.
- Authenticate the caller and authorize every protected operation. Derive effective identity, membership, tenant and location permissions from trusted server-side context. Never trust client-supplied role, organization, location, user or ownership claims as proof of access.
- Enforce role/permission, membership status, tenant, location and resource ownership checks on reads and mutations. Employee/customer access must remain limited to their authorized portal scope; platform privileges must remain separate. Preserve explicit exceptions such as approved organization-wide operations only where already authorized.
- Validate request bodies, params and query inputs using established schemas. Prevent mass assignment and overbroad data exposure. Return approved error and response shapes; do not leak stack traces, secrets or sensitive internals.
- Preserve audit logging and sensitive operation controls. Do not log passwords, session tokens, MFA secrets, recovery codes or payment credentials. Keep secrets in approved environment/configuration mechanisms.
- Preserve billing/webhook signature verification, idempotency and transactional consistency where applicable. Do not change security or payment behavior during structural refactors.
- Add negative regression coverage for unauthorized, cross-tenant, cross-location and invalid-input behavior when relevant. A successful authorized request alone is not sufficient security verification.

## 7. Mandatory development protocol

1. Inspect current source and Git status where available. Identify affected domains, existing implementations, API contracts, persistence and security implications. Preserve unrelated user changes.
2. Before coding, establish a file manifest: exact repository-relative path, create/modify/delete/move, responsibility and owner. Routine compliant changes need no separate approval; unresolved placement, new architecture or deviations do.
3. Implement the smallest complete solution using approved layers. Do not perform unrelated refactors, dependency upgrades, feature additions or API redesign. Do not expand known noncompliant structures; resolve the affected boundary first.
4. Review diff, imports, domain ownership, naming, modularity, transaction boundaries and security. Run `npm run check:architecture` if available, or the existing `npm run test:architecture` where established. If neither exists, perform and disclose manual review. Never alter the checker to pass a feature batch.
5. Prettier-format every changed source file using repository configuration; verify single-line Prisma relations separately. Run applicable lint, type checking, Prisma validation/generation when relevant, production build and affected-module regression tests. Use actual scripts from package.json and existing test runners; do not invent commands or silently run a full suite when targeted execution is appropriate.
6. Run full regression after significant combined batches, major security/cross-cutting changes and release validation, not every minor correction. Verify database-dependent tests against authorized test infrastructure, never production. Do not skip required checks because a build passes.
7. Report exact commands and actual results (PASS, FAIL, NOT RUN, NOT AVAILABLE), blockers and remaining risks. Never claim tests, builds, migrations or architecture checks passed without execution. A passing checker does not prove semantic or security compliance.

## 8. Delivery and change control

- For 1–3 affected files, provide complete copyable replacement files when delivering through chat. For larger batches, provide repository-relative ZIPs containing only intended changes. For moves/deletions, include a Git patch or explicit removal instructions. Direct repository edits follow the same manifest and verification requirements.
- Latest supplied source archives are the baseline for archive-based work; never patch an obsolete copy. Do not include secrets, `.env`, node_modules, build outputs or unrelated files in delivery archives.
- All delivered source must be Prettier-formatted; disclose if formatting could not be executed. Do not require the owner to clean up generated formatting.
- Do not commit, push, deploy, discard user changes, modify engineering rules or introduce architecture exceptions without authorization. Do not disable checks to unblock delivery.
- Stop the affected work and request explicit approval when an architectural decision cannot be resolved from approved standards. Do not turn routine implementation into a broad architecture redesign.
