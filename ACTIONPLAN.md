# Action Plan: Finance, Performance & Communications Fast-Track

> The **live project state** (current phase, git state, test baseline, next steps) lives in
> **pinned issue #412** (`gh issue view 412 --repo meggarmind/RESIDIO --comments`) — read that for
> coordination instead of relying on this file. `SESSION_STATE.md` is a frozen archive.

Created: 2026-01-08T00:00:00Z
Status: IN PROGRESS

## Current status (31 December 2026)

| Area | Status |
| --- | --- |
| Production | The Prod app runs **v2.0.0** (24 October 2026). The latest release is v2.3.0 (8 November 2026): its migrations are on Residio_Prod, but the app was not deployed. Residio_Prod has its configuration but no houses, residents or invoices yet. |
| Stage | Runs v2.3.4-dev: v2.3.0 plus #1501, #1503, #1510 and #1512. |
| Availability | Both apps are restricted by the Supabase Free plan's storage limit (#1500). The cause is fixed and the extra files are deleted. The restriction should lift when the billing cycle resets on 4 January 2027. The owner decided to stay on the Free plan. |

**Next, in order**

- [ ] 4 January 2027: confirm that both apps reach the database again, find daily jobs that need a catch-up run, and confirm that a real import email is stored in Cloudflare R2 (#1502).
- [ ] #1513 Store payment receipts and resident documents in Cloudflare R2. Approved by the owner; starts after the check above passes.
- [ ] Deploy v2.3.0 to Prod in Coolify, or go straight to the next release.
- [ ] Next release (`stage` to `master`): apply `20261231230000_storage_upload_limits_and_log_cleanup` to Residio_Prod **before** the Prod deploy, or every upload is refused.
- [ ] Go-live: the owner loads houses, residents and financial history into Residio_Prod, then switches `auto_generate_invoices` back on there.
- [ ] Reports programme #1396: #1401 (occupancy) and #1405 (security, PR #1473 open) remain. #1472 changes who can open saved reports and is still in the backlog.
- [ ] Release notes pages for v2.2.0 (#1380) and v2.3.0 (#1471). Drafts are on their `chore/release-notes-*` branches.
- [ ] Triage the open Dependabot pull requests.

Everything else open is in [GitHub issues](https://github.com/meggarmind/RESIDIO/issues).

## Review Programme (2026-10-12) — Complete

- [x] **#447 Admin-dashboard code, query and database review.** Closed 2026-10-13. Findings were filed as separate issues.

## Production Hosting Plan (2026-10-10) — Complete

- [x] Owner decided the hosting plan: **Coolify on one Hostinger KVM 2** running prod and stage, Supabase free plan, nightly encrypted backups to **Cloudflare R2** (30 daily + 12 monthly), Coolify dashboard behind **Cloudflare One**. Overrides #269's 2026-09-19 design where they conflict. Record: `docs/deployment/hosting-plan.md`.
- [x] #395, #396, #397, #398, #400 and #269 closed.
- [x] #415 Backup workflow + stage keep-awake (closed 2026-10-13).
- [x] #399 Coolify scheduled tasks (closed 2026-10-13).
- [x] #280 configuration copied to prod (closed 2026-10-21) and #282 cut-over (closed 2026-10-24, released in v2.0.0). Houses, residents and financial history are still the owner's separate task: see "Next" above.

## Issue-Driven Delivery Workflow (2026-08-13)

- [x] Publish approved vertical-slice issues #64 → #65 → #66 with dependency metadata.
- [x] Add the configured issue workflow helper, worktree naming contract, status lifecycle, and repository guidance.
- [x] Add focused helper tests and run the full Vitest suite.
- [x] Grant `project` scope to the GitHub CLI, verify Project 1's live `Backlog`, `In progress`, `In review`, and `Done` options, and run `npm run issue:doctor`.
- [x] Add an hourly monitor with cooldown-based attention alerts, shell-safe dispatch inputs, and publish-before-Done lifecycle enforcement.
- [x] **#141 Custom-role legacy RLS boundary (2026-09-02):** Preserve legacy buckets only for the five built-in roles. Arbitrary custom roles now resolve to `NULL`, preventing direct database access from bypassing application RBAC; a later explicit-permission policy migration is required before granting custom roles direct data access.

## Lint Baseline Remediation (2026-09-02) — Done (PR #155, 7271719)

- Parent #143 is split into dependency-ordered slices #144 -> #145 -> #146 -> #147. All 4 slices plus parent are Done.
- **#144 scope decision:** the global lint program ignores generated Docusaurus output (`website/.docusaurus/**`, `website/build/**`) and the unplanned web resident portal (`src/app/(resident)/**`, `src/components/resident-portal/**`). It continues to enforce every admin-dashboard, shared, scripts, tests, and Docusaurus source file. This preserves the lint gate while aligning it with the admin-dashboard-only rollout policy. Baseline reduced from 108 errors / 423 warnings to 68 errors / 339 warnings.
- #145 was a verified no-op after #144; no in-scope ESLint/type-rule compatibility or TypeScript lint errors remained. #146 resolved admin React Compiler errors. #147 cleared the remaining in-scope unsafe-type, directive, and JSX entity errors (29 files, plus build-discovered narrowing).
- Final verification on `master` (7271719): `npm run lint` passes with 0 errors / 328 warnings, `npm test -- --run` passes 371/371, and `npm run build` passes with env loaded. The isolated worktree has no `.env.local` by design; `scripts/issue-workflow.mjs` now loads `../.env.local` automatically so `review`/`finish` no longer require manual dotenv wrapping. Workflow fixes: normalized Windows worktree paths (`pathsMatch`), routed `npm` through `cmd.exe` on Windows (`commandInvocation`), and closed the Twilio webhook 5s timing flake (15s timeout). #147 merged via PR #155; #142 consolidated via same PR.

## Fast-Track Priorities

**Billing filter and query security (2026-08-23):** Issues #79, #80, and #94 are implemented. Billing resident deep links now initialize filtering, the resident selector loads all residents through a focused authorized name/alias query, and invoice/resident financial reads fail closed on permission checks. TypeScript, 9 focused tests, scoped ESLint, full tests, and production build pass.

1. **P0 Finance:** Financial statements, automatic statement import, reconciliation, billing, payments, and reports.
2. **P0 Performance:** Complete Phase 6 before expanding heavy admin workflows.
3. **P1 Communications:** WhatsApp and SMS integrations for estate/admin operational communications.

## Personnel Accountability

- **#75/#76/#77 Personnel Accountability (2026-08-15):** Estate and Resident-House engagement schema/RPCs, authorized/audited actions, directory badges and filters, engagement editing, history, and end lifecycle actions are implemented.
- **Coverage closed (2026-08-16):** Deeper Resident-House coverage added — 21 tests covering creation (including duplicate `23505` and inactive-target rejection), scoped updates, end-lifecycle (including the already-ended path), and `getActiveResidentHouses` join/fallback labelling, plus resident-house accountability in the lib. Repo test suite green at 180/180.

## WhatsApp Operations Verification

- **Operations console #7 (2026-08-24):** Added admin-only opt-in registry search/state filters, validated CSV import launch with duplicate handling and audit, pending-contact review controls, force-PIN policy controls, disclosure-log search/filtering, active-session inspection/reset, and health counters for inbound/outbound/failures/template errors/cap-limit events. Financial values are excluded from all list projections.
- **Verification:** Focused WhatsApp tests pass 37/37; full Vitest passes 280/280; TypeScript and scoped ESLint pass. Full lint remains blocked by existing generated/static `website/build` findings; build was terminated by the Windows runner.

- **Cloud read-only verification (2026-08-16):** All four WhatsApp identity/session tables are empty, RLS is enabled with service-role-only policies, and production rollout remains disabled with empty pilot targeting.
- **Admin surface wiring:** Mounted opt-in import, pending-contact attach/ignore, and session-reset controls on `/settings/whatsapp`; import now uses the canonical phone-normalizing parser and fails closed on lookup errors.
- **Remaining:** Write-path verification needs an approved reversible non-production fixture. Authenticated browser verification now passes against the empty live state.

**Admin browser smoke pass (2026-08-22):** `playwright-cli` authenticated as the seeded super-admin and loaded the dashboard, primary admin modules, and key settings routes without application runtime errors. The 390x844 mobile menu opened successfully.

**Dashboard review issues #98-#101 (2026-08-22):** Implemented scannable audit activity, accessible mobile navigation, hydration-safe debug/loading/error states, and trustworthy action/financial metrics. Focused Vitest, TypeScript, scoped ESLint, production build, and dashboard Playwright debug/mobile checks pass. Full lint remains blocked by pre-existing generated/static-artifact errors outside this work.

**Admin user guide deployment (2026-08-22):** Added the TypeScript Docusaurus site under `website/`, covering all admin workflow areas with masked Playwright screenshots and a reusable capture script. `npm run typecheck` and `npm run build` pass in `website/`. Published the static site to GitHub Pages at `https://meggarmind.github.io/RESIDIO/`; GitHub Actions automation is included but currently blocked by an account billing lock.

Payment gateway integration is explicitly deferred and is not part of the current finance fast-track.

**Schema baseline:** On 2026-08-10, the cloud Supabase inventory was reconciled with the architecture documentation. Finance, reporting, operations, and assistant tables are documented; the legacy DDL export is flagged as incomplete.

**Legacy import control:** Review legacy tracker records in `docs/importdata/legacy-record-ledger.md` before any database write. Each entry must preserve source facts, separate candidate matches from confirmed matches, and identify unresolved occupancy/payment context.

**Corporate tenant migration (2026-08-11):** `supabase/migrations/20260811130000_allow_corporate_tenants.sql` has been applied to cloud. The verified live model permits corporate `tenant` assignments with `is_live_in = false`; IBB-32 and IBB-38 now pair corporate tenants with their individual non-resident landlords.

**Legacy import reconciliation (2026-08-12):** The review pass is complete at L-0136 and the user authorized reconciliation. A read-only Supabase snapshot and house-match report in `docs/importdata/` confirm all 136 reviewed records map uniquely to existing houses. User-confirmed resident/alias/history corrections are being applied with legacy placeholder contacts and retained alias rows; OJO.K-8’s occupancy history is verified. `legacy-payment-reconciliation.json`/`.csv` compare 203 house/year payment totals, all matched after two provenance-tagged payment inserts. The corporate-tenant migration is live: all six user-named corporate transactors are verified as tenants, with four confirmed individual landlords and two intentionally owner-unassigned cases. OJO.K, IBB, GLB, and KOA tracker move-in reconciliation passes are complete for the reviewed/confirmed records, including normalized KOA `18F1`/`18F2` labels, the IBB-29B Ubah Karl Chinedu/Villanova Realty primary-alias conversion, final tracker-alias audit, verified linked-secondary records, a final active-alias assignment audit (zero active payment-only alias assignments remaining), occupancy-flag normalization (zero multiple-primary or contradictory live-in role combinations), and a clean `LEGACY-NO-PHONE` placeholder audit.

**Legacy import closeout (2026-08-12):** Published `docs/importdata/legacy-import-closeout.md`. The final snapshot confirms 136/136 unique house mappings, and the final payment manifest confirms 203/203 comparable house-year totals matched. Future tracker records and the documented no-assignment houses remain deferred for later/manual processing.

Portal/self-service work remains out of scope. Finance and communications integrations must remain admin/estate operational capabilities, not new resident portal surfaces.

## Invoice Generation Redesign

- **Task 3 / issue #55 complete (2026-08-15):** Durable prepare/approve/cancel/retry/read actions, bounded chunk processing, conservative cron behavior, compatibility generation wrapper, and run-preferred history are merged to `master` (`58fdb31`). Cloud claim/refresh/approval migrations are applied and focused verification passes.
- **Task 4 / issue #54 complete (2026-08-15):** Invoice email delivery now queues after committed invoice creation with a unique `invoice-generated:<invoice-id>` key. Queue, sent, and failed outcomes are persisted and aggregated into candidate/run summaries; queue retries do not recreate invoices.
- **Task 5 / issue #56 complete (2026-08-15):** `/billing` now prepares exact durable requests, supports controlled backfills and scopes, shows live run progress and approval state, and exposes durable history cancellation/retry actions. Playwright coverage is added; execution remains blocked by the Windows runner cleanup failure.
- **Task 6 / issue #57 complete (2026-08-15):** Full regression, focused verification, cloud advisors, RPC grants, and wallet reconciliation checks are recorded. The remaining six Vitest failures and reports/PDF build error are pre-existing baseline issues; no live wallet fixture was created because the cloud has zero wallet batches/items.
- Estate-wide backfill #73: closed 2026-10-16.

## PDF Import Dependencies & APIs

| Dependency       | Purpose                              | Free Tier? | Docs Link | Approved |
|------------------|--------------------------------------|------------|-----------|----------|
| pdfjs-dist       | Core PDF text extraction             | Free (MIT) | [Link](https://github.com/mozilla/pdf.js) | Yes |
| qpdf (CLI)       | PDF decryption (server-side)         | Free (GPL) | [Link](https://github.com/qpdf/qpdf) | Yes |
| @thednp/dommatrix | Polyfill for DOMMatrix in Node.js   | Free (MIT) | [Link](https://github.com/thednp/dommatrix) | Yes |

## Phase 1: Navigation & Structure ✅ COMPLETE

- Grouped nav items into logical sections (Core, People & Property, Financial, Operations, System)
- Created `NavItem` interface and `ADMIN_NAV_ITEMS` config in `src/config/navigation.ts`
- Unified sidebar and mobile nav to use shared config with permission-based filtering

## Phase 2: Card Component System ✅ COMPLETE

- Added `variant` prop to Card with 5 variants: `default`, `stat`, `list`, `featured`, `compact`
- Applied to KPI cards, dashboard lists, property hero, document cards

## Phase 3: Payment Flow Enhancement ✅ COMPLETE

This phase merges the PDF import final steps with the payment flow UI improvements.

### PDF Import Completion
- [x] 3a: Finalize visual polish for the PDF upload section (tactile depth, micro-animations per DESIGN_AGENTS.md)
- [x] 3b: Comprehensive API/Infrastructure Test CLI (MANDATORY — verify worker loading, parsing, error handling)
- [~] 3c: Final manual verification with real sample PDF — deferred (sample PDF is encrypted; requires web UI request scope for password retrieval)

### Payment Flow UI
- [x] 3d: Review and polish payment submission flow (manual proof of payment)
- [x] 3e: Review and polish payment verification/maker-checker UX
- [x] 3f: Ensure import preview (bank + email) has consistent styling and clear action affordances

### Checkpoints
- [x] PDF infrastructure working (worker loading successfully)
- [x] Correct transaction categorization (Deposit vs Withdrawal)
- [x] PDF visual polish applied (AnimatePresence dropzone, tactile button, password reveal animation)
- [x] Payment flow tactile polish (btn-hover-lift on submit, spinner on approval confirm)
- [x] Import preview consistent across bank and email imports (rounded-xl, theme-aware hover, shadow-sm stat tiles)

## Phase 4: Page Improvements ✅ COMPLETE

- [x] 4a: Audit individual pages for layout consistency and spacing
- [x] 4b: Apply card variant system to remaining inconsistent cards
- [x] 4c: Standardize form layouts and field spacing
- [~] 4d: Verify responsive behavior on mobile viewports (deferred — needs browser testing)

### Details
- Spacing: removed double-padding on /billing, expenditure and projects islands, fixed space-y-8→6 on settings pages
- Headers: migrated 7 pages from plain h1 to EnhancedPageHeader (payments/new, residents/new, houses/new, security/contacts, announcements, notifications, reports)
- Card variants: applied variant='featured' interactive animate to project and report cards, variant='stat' animate to audit-logs stat cards
- Forms: added max-w-* constraints to resident/house/security-contact forms, added md: prefix to grid-cols-2 across 6 dialog/page forms, standardized space-y-4→6, normalized submit row to Submit→Cancel pattern, normalized grid class ordering

## Phase 5: Accessibility & Polish ✅ COMPLETE

- [x] 5a: Audit color contrast ratios (OKLCH) — fixed --border light theme (0.922→0.85 for WCAG 1.4.11)
- [x] 5b: Verify keyboard navigation across all interactive elements — added role/tabIndex/onKeyDown to report version selector, AI assistant suggestion bubble
- [x] 5c: Add missing aria-labels and role attributes — 20+ icon-only buttons across tables, detail pages, dropdown triggers, AI assistant
- [~] 5d: Test screen reader compatibility for key flows (deferred — needs browser testing)

---

## Phase 6: Performance Optimization 🔴 CRITICAL / IN PROGRESS

Based on the 2026-08-08 performance audit. Quick wins implemented; remaining work below.

### Quick Wins ✅ COMPLETE

- [x] Remove blanket `force-dynamic` from `(dashboard)/layout.tsx` — all admin pages now static-pre-renderable
- [x] Raise React Query defaults: `staleTime` 1min → 5min
- [x] Add `staleTime: 5min` to `usePendingApprovalsCount` + `useGeneralSettings` (sidebar hooks)
- [x] Lazy-load AI assistant settings on first open (not mount); add `disable_ai_assistant` setting
- [x] Create `(dashboard)/loading.tsx` shell skeleton (no more blank-screen transitions)
- [x] Add `<Suspense>` boundaries around dashboard card groups

### Medium Effort ⏳ PENDING

- [ ] **Dashboard data fetching overhaul:** ~~Replace `fetchFinancialHealth` row-level fetch with aggregate SQL (SUM/COUNT).~~ Done in #775 (`get_dashboard_financial_totals`). Split `getEnhancedDashboardStats` into per-card queries so `<Suspense>` boundaries actually stream. Add `staleTime: 5min` to the dashboard hook.
- [ ] **Middleware DB query reduction:** Move `profiles` + `role_permissions` queries into `Promise.all` with auth check. Consider caching `role_id` in session JWT metadata (avoid 2-4 DB roundtrips per request).
- [ ] **Add `Suspense` + `loading.tsx` to remaining route groups:** `/payments`, `/residents`, `/houses` — each block on their respective data queries with no fallback.

### Larger Investment ⏳ PENDING

- [ ] **Bundle splitting:** `next/dynamic` + `ssr: false` for `framer-motion` (~130KB) and `recharts` (~500KB) chart components. Lazy-load heavy admin dialogs (log-expense, personnel, etc.).
- [ ] **Per-query caching config:** Audit all `useQuery` hooks and add domain-appropriate `staleTime` values (list data 30-60s, config data 5min, dashboard 5min).
- [ ] **Monthly trend aggregation:** Replace `fetchMonthlyTrends`'s 12 parallel queries with a cron-updated materialized view / aggregation table (`dashboard_monthly_summaries`).
- [ ] **`window.location.reload()` → React Query invalidation** in error recovery paths.

### Change Log (Performance)

- 2026-08-08: Performance audit completed; Quick Wins implemented. Medium/Large items added to backlog.
- 2026-08-10: Performance backlog elevated to critical for the finance and communications fast-track.

## Phase 7: WhatsApp Assistant Planning ✅ PRD / ISSUES PUBLISHED

- [x] Domain-modeling grilling completed; canonical terms recorded in `CONTEXT.md`.
- [x] ADR-0001 recorded the deliberate WhatsApp resident-facing exception; ADR-0002 recorded direct Meta Cloud API delivery.
- [x] PRD published as GitHub issue [#1](https://github.com/meggarmind/RESIDIO/issues/1).
- [x] Vertical slices published as GitHub issues [#2](https://github.com/meggarmind/RESIDIO/issues/2)–[#8](https://github.com/meggarmind/RESIDIO/issues/8), dependency-ordered and labeled `ready-for-agent`.
- [x] Implement issue #2 first: WhatsApp Channel Foundation is complete and closed.
- [x] Implement issue #3: Resident Identity and Consent is complete and closed.
- [x] Implement issue #4: Core Financial Standing Menu is complete and closed.
- [x] Implement issue #5: Period-Based WhatsApp Statements is complete and closed.
- [x] Issue #6: Outbound Estate Messaging (closed 2026-10-13).
- [ ] Resolve the SMS implementation-status discrepancy before marking outbound channel work complete.
- [x] Implement issue #8: admin pilot controls, audited estate-wide promotion, configurable daily/burst caps, bounded retention cron, and focused verification are complete. Controlled Meta provider exercise remains credential-dependent.

## Change Log

- 2026-08-10: Estate Assistant close behavior corrected; added global visibility, display-name, and greeting controls under General Settings.
- 2026-08-11: WhatsApp Assistant PRD and seven dependency-ordered implementation issues published; domain glossary and ADRs added.
- 2026-01-08: Initialized UI/UX Review Phases from frontend-developer agent review.
- 2026-01-08: Completed Phase 1 (Navigation) and Phase 2 (Card System).
- 2026-08-07: Merged PDF import final steps (old Steps 7-9) into Phase 3.
- 2026-08-07: Completed Phase 3 — visual polish (dropzone, wizard stepper, stat tiles), test CLI, payment form/approvals polish, import preview consistency.
- 2026-08-07: Completed Phases 4 & 5 — page layout consistency (spacing, EnhancedPageHeader migration, card variants), form standardization (max-w, md:grid-cols-2, space-y-6, submit rows), accessibility (aria-labels on 20+ icon-only buttons, keyboard nav on interactive divs, OKLCH border contrast fix).
**Wallet payment-period closeout (2026-08-13):** Partial-payment-safe receipt periods, immutable cloud allocation snapshots, resident-scoped bulk settlement, future prepayment, batch reversal, reconciliation reporting, and atomic ordinary payment/approval allocation are implemented. The login bootstrap fix resolves the Supabase client lock; both admin wallet Playwright specs pass. Focused wallet/action tests, module integration, targeted lint, and `git diff --check` pass. Full repository TypeScript still has unrelated baseline failures in imports, reports, analytics, PDF, WhatsApp, and dashboard snapshot work.

**Wallet live-verification follow-up (2026-08-15):** Read-only Supabase verification confirmed the snapshot columns and `SECURITY INVOKER` settlement RPC. The cloud project currently contains 11 eligible unpaid invoices and 52 positive wallets but zero wallet payment batches/items, so real partial/full settlement and reversal behavior cannot be exercised without an approved fixture or reversible financial test data. No live rows were changed.
