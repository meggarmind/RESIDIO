# CORE.md

**The canonical instruction set for this repository.** Every agent working on Residio obeys
this file, whatever tool it is running under — Claude Code, Codex, OpenCode, or anything else.

`CLAUDE.md` and `AGENTS.md` exist only to carry *harness mechanics* — tool names, model names,
how a particular tool spawns an isolated sub-agent. They do not carry policy. If a rule about
what this project does or forbids lives anywhere, it lives here.

> **Session bookends — every session, every harness, no exceptions.**
> **First:** read the handoff record — `gh issue view 412 --repo meggarmind/RESIDIO --comments`
> (newest last) — before any substantive work. Also read **#1006**, the pinned definition of the
> board Status columns (`gh issue view 1006 --repo meggarmind/RESIDIO`).
> **Last:** check the board Status of every issue you filed, worked or closed against #1006, and
> list each issue with its final Status in the handoff. Then post a new handoff comment on **#412** before you stop — `gh issue comment 412
> --repo meggarmind/RESIDIO --body-file handoff.md` — even if you were not asked, even if you
> only read, coordinated or reviewed, and even if the work was abandoned (say so). A session that
> ends without it has left nothing for the next one. Content and format: §14 and §16. Do not
> create separate handoff files.

---

## 1. Non-negotiables

Three rules whose violation is expensive. They are duplicated verbatim at the top of
`AGENTS.md` **on purpose**, so they still bind on a session that never opens this file. Do not
"deduplicate" them.

1. **Never work on `master`.** It is a merge target. Branch protection refuses direct pushes
   from every tool, on every machine, including the repo owner. A rejected push is the rule
   working — open a PR rather than routing around it.
2. **Supabase is CLOUD-ONLY.** Never run local Supabase CLI commands. Apply migrations and
   queries through the Supabase MCP tools.
3. **Every write server action needs `authorizePermission()` and `logAudit()`.** No exceptions
   without an allowlist entry and a reason. See §6.

---

## 2. Instruction surfaces

Four files carry instructions. Knowing all four prevents the next agent discovering one by
accident:

| Surface | Read by | Holds |
| --- | --- | --- |
| `CORE.md` (this file) | everyone, by explicit instruction | all project policy |
| `CLAUDE.md` | Claude Code (inlines this file via `@CORE.md`) | Claude Code mechanics only |
| `AGENTS.md` | Codex, OpenCode | Codex/OpenCode mechanics only |
| `.agent/rules/*.md` | always-on rule loaders | pointers back here |

Supporting documents, referenced from the sections below: `DESIGN_AGENTS.md`,
`docs/agents/*.md`, `CONTEXT.md`, `docs/adr/`.

**Where a new directive goes — the routing rule.** When the user gives a new instruction,
classify it *before* writing it down:

- Constrains what the project does or forbids, regardless of tool → **`CORE.md`**
- Names a Claude Code mechanism (Skill, Agent, Workflow, `mcp__*`, `.claude/`, model tiers,
  memory) → **`CLAUDE.md`**
- Names a Codex/OpenCode mechanism (`issue:workflow`, `.worktrees/`, `.opencode/`) →
  **`AGENTS.md`**
- Ambiguous → **`CORE.md`**, phrased tool-neutrally. Default to shared.

Never write the same rule into two files unless it is in the §1 block. After writing it, say
which file it went in.

---

## 3. Product focus — read first

**All forward work is on the ADMIN DASHBOARD.** The Resident Portal and self-service surfaces
(`src/app/(resident)/**`, `src/components/resident-portal/**`) are **not scheduled for rollout
in the foreseeable future**.

- Prioritize, design and build for the **admin** experience — management, finance, security,
  operations, reporting.
- **Do not invest in portal/self-service work**: resident payments, portal wallet, portal
  announcements/documents/profile, impersonation UX, onboarding wizard, resident-facing email
  flows. Keep existing portal code stable and local; do not polish, extend or re-roll it.
- When a task touches portal code, ask whether it is *admin* value. If it is resident-facing
  only, de-prioritize it or flag it before building.

If this direction changes, the user will say so explicitly. Until then, admin-dashboard-first.

---

## 4. Stack and conventions

Residio is a Next.js 16 (App Router) + TypeScript app for residential estate access
management: resident/roster management, payments, billing (invoices, levies, wallet), security
contacts, expenses, and an external access-control API.

```bash
npm run dev              # dev server, http://localhost:3000
npm run build            # production build
npm run lint             # ESLint v9
npm test                 # Vitest (unit/integration, src/__tests__)
npm run test:e2e         # Playwright (e2e/) -- also :ui and :headed variants
npm run db:types         # regenerate src/types/database.generated.ts
npm run docs:drift       # report wiki pages whose sources have moved on
npm run issue:workflow   # issue lifecycle helper (see §8)
```

Locally, run lint, `npx tsc --noEmit` and the test files the change touches. The full Vitest suite
and `next build` run remotely on the real gate before a PR opens (see §16): local full runs on a
loaded machine are ~4x slower and time out falsely (#497).

- **Pre-commit secret scan**: run `npm run hooks:install` once per clone (sets `core.hooksPath` to `.githooks`). Each commit then scans the staged changes with gitleaks when it is installed, else a built-in scan (`scripts/secret-scan.mjs`). Real `.env*` files are refused outright. A false positive takes `secret-scan:allow` in a comment on that line. `--no-verify` skips it; the only backstop is the gitleaks job in `security-gate.yml`, which runs on PRs into `master` and is still in report mode.
- **Next.js 16 differs from older versions.** Before writing framework code (routing, caching, server actions, config), read the matching guide in `node_modules/next/dist/docs/` (after `npm install`) and heed its deprecation notices. Do not rely on memory of earlier versions.
- **Path alias**: `@/*` maps to `src/*`. Always import via `@/...`, never relative.
- State: TanStack React Query. Forms: React Hook Form + Zod. Icons: Lucide.
- DB types: `src/types/database.generated.ts` is generated — never hand-edit. Helpers live in
  `src/types/database.ts`.

### Layout

- `src/app/**` — App Router routes, grouped `(auth)`, `(dashboard)`, `(resident)`
- `src/actions/**` — server actions grouped by domain (billing, payments, residents, houses…)
- `src/lib/**` — supabase clients, auth, audit, email (Resend), pdf, sms, notifications, encryption
- `src/components/**` — `ui/` (shadcn New-York) plus per-domain `components/<domain>/`
- `src/emails/**` — React Email templates. `scripts/` — one-off seed/verify scripts, not in build
- `docs/` — canonical docs; start at `docs/README.md`

### Design system

`DESIGN.md` holds the visual tokens (colors, type scale, radii, shadows, motion).
`docs/design/admin_portal/` is the prescriptive guide for every admin page: archetypes, canonical
components, mobile rules and the audit checklist (owner decision 2026-10-24, #1145).
`DESIGN_AGENTS.md` only points at both and keeps the agent workflow rules. Wrap raw shadcn
components in semantic layout components rather than using them directly in pages.

### Date format in messages and reports

Write every month as a name, never a number. Numeric dates (`31/08/2026`, `08/31/2026`,
`2026-08-31`) read as day-first to some residents and month-first to others; a month name cannot
be misread.

- **WhatsApp messages: `dd mmm yyyy`**, for example `31 Aug 2026`. This covers every resident-facing
  text the assistant or the system sends: replies, reminders, receipts, statements, and template
  parameters (`dueDate`, `paymentDate`, period labels).
- **PDF reports: `dd mmmm yyyy`**, for example `31 August 2026`.

Build dates through one shared formatter per format, not `toLocaleDateString` with a numeric locale.

### Testing

- Unit/integration: Vitest under `src/__tests__`, no network.
- E2E: Playwright specs under `e2e/`, shared login helper in `e2e/fixtures.ts`. Requires Cloud
  Supabase and seeded test users. Log in as `admin@residio.test` / `password123` (super_admin).

---

## 5. Supabase is cloud-only

Do **not** run `supabase start`, `supabase db reset`, or any other local CLI command. Apply
migrations and run queries through the Supabase MCP tools; your harness's file names them.

`npm run db:types` generates types from the cloud project via `scripts/db-types.mjs` (needs
`SUPABASE_ACCESS_TOKEN`; `SUPABASE_PROJECT_REF` overrides the default Residio_Stage) and leaves
the existing file untouched on failure. The local-CLI scripts (`supabase:*` and the old
migrate script) are now guards that fail loudly (#219).

**Applying a migration and committing its file are two separate acts** — the first happens
through the Supabase MCP tools, the second through git, and only the first was ever enforced.
That gap once left the database with dozens of applied migrations that had no file on disk
(#283). `scripts/migration-drift.mjs`, run by `.github/workflows/migration-drift.yml` on
every PR and on a daily schedule, compares each database's applied migration list against
`supabase/migrations/` on the branch it tracks (Residio_Stage against `stage`, Residio_Prod
against `master`; a PR against its base branch's database) and fails the build on any divergence
in either direction, and on two migration files that share a version prefix (#616) — enforcing the
pairing so drift cannot silently reaccumulate after the #279 schema baseline. A PR's own new migrations are reported as pending, not drift, because they are
applied after the merge (§11). Residio_Prod's ledger comes from the #279 baseline, so its `baseline_s*` rows and the migration files at or before `20260907000000` are exempted by an explicit `--baseline-cutoff` flag on the Prod runs only, and everything after the baseline is still compared one to one (counts and details: the header of `scripts/migration-drift.mjs`).

---

## 6. Server actions — the mandatory contract

Every write server action (CREATE/UPDATE/DELETE) under `src/actions/**` MUST:

1. Call `authorizePermission(PERMISSIONS.X)` from `@/lib/auth/authorize` **first** and bail on
   failure.
2. Call `logAudit(...)` from `@/lib/audit/logger` after a successful write.
3. Register new permission constants in `src/lib/auth/action-roles.ts`; add new entity types to
   `AuditEntityType` in `src/types/database.ts`.

```typescript
'use server';

import { authorizePermission } from '@/lib/auth/authorize';
import { PERMISSIONS } from '@/lib/auth/action-roles';
import { logAudit } from '@/lib/audit/logger';
import { getChangedValues } from '@/lib/audit/helpers';

export async function updateSomething(id: string, input: Input) {
  const auth = await authorizePermission(PERMISSIONS.MODULE_UPDATE);
  if (!auth.authorized) return { data: null, error: auth.error || 'Unauthorized' };

  const { data: oldRecord } = await supabase.from('table').select('*').eq('id', id).single();
  const { data, error } = await supabase.from('table').update(input).eq('id', id).select().single();

  if (!error && data) {
    const changes = getChangedValues(oldRecord, data);
    await logAudit({
      action: 'UPDATE',
      entityType: 'table_name',   // must exist in AuditEntityType
      entityId: id,
      entityDisplay: data.name,   // human-readable identifier
      oldValues: changes.old,
      newValues: changes.new,
    });
  }

  return { data, error };
}
```

`logAudit` is a thin delegate to the audit recorder (`@/lib/audit/recorder`): it does the single
`getUser()` and passes the actor on. Explicit `oldValues`, `newValues` and `entityDisplay` are
written as given; when they are omitted the recorder derives them from `oldRow` / `newRow`. Code
that already holds the actor may call `recordAudit` directly. Either way an audit failure is logged
and never fails the action. See `src/lib/audit/README.md`.

**Audit actions available**: `CREATE` / `UPDATE` / `DELETE`; `VERIFY` / `APPROVE` / `REJECT`;
`ASSIGN` / `UNASSIGN`; `ACTIVATE` / `DEACTIVATE`; `GENERATE` / `ALLOCATE`.

### Adding a new permission

1. Add the constant to `src/lib/auth/action-roles.ts`:
   ```typescript
   NEW_MODULE_VIEW: 'new_module.view',
   NEW_MODULE_CREATE: 'new_module.create',
   ```
2. Migration to extend the category enum:
   ```sql
   ALTER TYPE permission_category ADD VALUE IF NOT EXISTS 'new_module';
   ```
3. Migration to seed the permissions and assign them to roles:
   ```sql
   INSERT INTO app_permissions (name, display_name, description, category, is_active)
   VALUES ('new_module.view', 'View New Module', 'Can view new module', 'new_module', true)
   ON CONFLICT (name) DO NOTHING;

   INSERT INTO role_permissions (role_id, permission_id)
   SELECT r.id, p.id FROM app_roles r CROSS JOIN app_permissions p
   WHERE r.name IN ('super_admin', 'chairman') AND p.category = 'new_module'
   ON CONFLICT DO NOTHING;
   ```

### Checklist before calling a feature complete

- [ ] Every write action has an `authorizePermission()` check
- [ ] Permission constants added to `src/lib/auth/action-roles.ts`
- [ ] Permission category enum migration created
- [ ] Permissions seeded with role assignments
- [ ] Every write action calls `logAudit()` after success
- [ ] New entity types added to `AuditEntityType`
- [ ] New pages added to `ROUTE_PERMISSIONS`

**UI actions need the write permission, not just the route's view permission.** A page guarded
by `module.view` must still filter its buttons by `module.create` / `module.update` /
`module.delete`. Gate on the action, not the page.

**Visibility follows access** (owner decision 2026-10-29). Show a link, tab, button or form only
when the user can complete what it opens. "Complete" covers every server action the screen needs,
reads included: a dialog whose list loads through an action the user cannot call is a broken
screen, not a gated one. So:

- The client check and the server guard name the same permission. A read that feeds a write
  form is guarded by the write's permission (or narrower), never by a broader one.
- When a user can see the entry point but one part of the screen needs more, hide that part and
  say why in one line. Never show an empty control.
- A load that the server refuses shows an error with the reason, never an empty list.
- Applies across the admin app: sidebar and settings nav, page tabs, row actions, dialogs.

*Why:* on Roles & Access the Chairman held `system.assign_roles`, so the page and the Change role
button showed, but the role list loaded through a `system.manage_roles` action. The pop-up opened
with an empty role list and no Title field (2026-10-29 review).

### Enforcement, and what "green" means

`src/__tests__/integration/module-integration.test.ts` scans `src/actions/**` **per exported
function** (#390, `src/__tests__/helpers/action-scanner.ts`) and fails for any write action that
lacks the permission check or the audit call, unless it is listed in `PERMISSION_ALLOWLIST` /
`AUDIT_ALLOWLIST`. New entries are `path.ts::functionName`; a bare file entry is reserved for the
permanent ones below.

The suite passing means "no *new* gaps", not "no gaps". The allowlists are the live record of the
known ones, and their sizes change as entries are removed, so the counts are not copied here: read
the two arrays. Some entries are permanent and deliberate: recipient-facing, cron, webhook and
pre-auth flows (`payments/submit-payment-proof`, `billing/pay-*-with-wallet`,
`paystack/initialize-payment`, `paystack/verify-payment`, `paystack/webhook-handler`,
`reports/process-schedules`, `two-factor/verify`,
`auth/register-resident-portal`) cannot take an admin RBAC guard because they authenticate as a
resident, via `CRON_SECRET`, or by signature verification. **Do not add hard permission checks
there.** Entries marked "not yet fixed" in that file (#556) are gaps to close, not precedent.

Re-run `npm test` after adding any write action.

---

## 7. Branching and isolation

**Never work on `master`** (§1). This repo is worked by two machines running Claude Code,
OpenCode and Codex, sometimes concurrently. **No session may assume it is the only one.**

**The remote branch list is the live registry — not the handoff record (§14).**

```bash
git ls-remote --heads origin      # who is working on what, right now
```

Check it before taking a branch, and **push your own branch early**: the push is the
declaration. The handoff record (pinned issue #412, §14) is written at end of session, so it is
not a live signal.

Branch prefixes declare the lane:

| Prefix | Used for |
| --- | --- |
| `codex/issue-<n>-<slug>` | issue work from Codex |
| `claude/issue-<n>-<slug>` | issue work from Claude Code |
| `opencode/issue-<n>-<slug>` | issue work from OpenCode |
| `feat/<slug>` | features not tied to an issue |
| `fix/<slug>`, `fix/issue-<n>-<slug>` | fixes |
| `chore/<slug>` | tooling, docs, instruction changes |
| `qa/<date>` | QA campaigns |
| `merge/<slug>` | integration branches |

These are lane defaults, not walls. When you cross lanes, say so rather than letting the prefix
mislead the next session.

- Sync `stage` into your branch **before** starting work not central to the feature.
- Apply a migration only from the branch that introduces it, and only after that branch merges.

**`stage` leads, `master` is production** (owner decision 2026-10-11, #420):

```
feature branch --PR--> stage   (Coolify residio-stage-image, deployed by CI from GHCR on every push; Residio_Stage: UAT)
stage --PR "Release vX.Y.Z" (merge commit)--> master   (Coolify residio-prod, Residio_Prod)
after EVERY merge-commit release and hotfix: sync PR (branch cut from stage, master merged in) --> stage
(a fast-forward release, #1137, needs no sync PR)
hotfix: branch from master --PR--> master, then the sync PR above
```

- **Feature and fix PRs target `stage`.** Only release PRs (from `stage`) and hotfix PRs target
  `master`. Both branches are protected and require the `PR gate` check.
- **Promote with a merge commit, never a squash**, so `stage` and `master` keep a shared history
  and the next release PR does not re-present already-shipped commits.
- **After every merge-commit release and every hotfix, merge `master` back into `stage`** in its own PR,
  before the next release. Both branches require "up to date before merging", and a merge-commit
  promotion leaves `master` holding a merge commit that `stage` lacks, so the next release PR
  shows BEHIND and cannot merge until this is done. Open the PR from a branch **cut from `stage`**
  with `master` merged in (`git merge --no-ff origin/master`); a PR from `master` itself cannot
  work, because it is behind `stage` and can never satisfy the same rule. Merge it with a **merge
  commit, never a squash**, or `master` does not enter `stage`'s history. After a plain release it
  changes no file (check: the merged tree equals `stage`'s tree); after a hotfix it carries the
  fix.
- **Fast-forward release** (#1137, available once the owner grants `master` branch protection an
  exception for it): run `.github/workflows/release-fast-forward.yml` by hand with the full SHA of
  `stage`'s tip, the release size and the UAT/DAST confirmation. It checks that the commit is
  `stage`'s tip, that `master` is its ancestor and that Stage runs it, pushes it to `master` as a
  fast-forward and tags it. `master` then holds the exact commit that ran on Stage, so **no
  merge-back PR is needed after a fast-forward release**. The merge-commit path above, and its
  merge-back, stay for hotfixes and until the owner switches over. `release.yml` tags a merge
  commit with two parents, or a commit that is on `stage` and not already tagged.
- **Label every PR into `master`** with exactly one of `release:major` (not a drop-in upgrade:
  new required env var, breaking migration, access-control API change), `release:minor` (new
  capability, drop-in), `release:patch` (fixes) or `release:none`. On merge,
  `.github/workflows/release.yml` pushes the next `vX.Y.Z` tag, computed from the last tag (Prod
  is still deployed by hand). No
  label means no tag. **The tag is the version**: nothing is committed to `master`, and
  `package.json`'s `version` is not hand-edited.
- **Every release tag gets a release notes page** in the admin guide wiki,
  `website/docs/release-notes/vX-Y-Z.md`, plus its row in that folder's `index.md` (owner
  request 2026-10-27, #1236). It says what is new and what changed, from a product view, in
  ASD-STE100. `release.yml` and `release-fast-forward.yml` call `release-notes.yml`, which pushes
  a draft on `chore/release-notes-vX-Y-Z` and opens an issue and a draft PR into `stage`. The
  session that handles the release finishes the page and takes that PR through the gate. Style
  guide and template: `docs/agents/release-notes.md`.
- **Release gate** (#1136): on a PR from `stage` into `master`, `.github/workflows/release-gate.yml`
  fails unless Stage's `/api/version` `sha` equals the PR head SHA and the PR carries the label
  `uat-dast-passed`, which only the owner sets after UAT and DAST pass. A hotfix PR passes.
- **Rollback is the previous release on `master`** (its `vX.Y.Z` tag; for releases before the
  first tag, its merge commit), redeployed in Coolify, or a revert PR. Never move `stage`,
  `master` or tag refs by hand.

Full rules: `docs/agents/branching.md`.

---

## 8. Delivery lifecycle

Work is **issue-first and worktree-isolated**, for every harness. No implementation begins
without a published issue number.

Implementation is isolated in `.worktrees/issue-<number>`, on a branch whose prefix names your
lane (§7). The repository helper drives the lifecycle:

```bash
npm run issue:doctor
npm run issue:workflow -- start <issue> [--lane <lane>]
npm run issue:workflow -- review <issue> [--check "issue-specific command"]
npm run issue:workflow -- resume <issue>
npm run issue:workflow -- finish <issue> [--check "issue-specific command"]
```

`--lane` (or `ISSUE_WORKFLOW_LANE`) selects the branch prefix at creation time. A worktree
created under one lane can be resumed, reviewed and finished from any other — the worktree path
is lane-independent.

Failed checks, dirty worktrees, missing project configuration and merge conflicts must leave the
issue unfinished and preserve its worktree. Parent initiative issues are never closed by child
completion.

> **`finish` is coordinator-only; no sub-agent may run it.** It never merges and never applies
> migrations. Run it once and it requires the issue worktree clean and the issue In review, runs the
> checks, lists the migrations the branch adds against `origin/<defaultBranch>` (§11), pushes the
> branch, opens or reuses the PR into `defaultBranch` (body says "Closes #N"), sets the board to In
> review, and stops. After the PR merges (§16), rerun it: it prints the migrations still to apply to
> Residio_Stage, and removes the worktree and local branch only when the branch tip is inside the
> merged PR head and the tree is clean. The merge closes the issue and the board automation (§9) moves
> it. Use "Part of #N" for a PR that must not close its issue, such as a slice of a parent initiative.

---

## 9. Issue tracker, triage and the board

Issues and PRDs live as GitHub issues in `meggarmind/RESIDIO`, accessed via the `gh` CLI.
External PRs are not a triage surface. See `docs/agents/issue-tracker.md`.

**Triage labels**: `backlog` (replaces `needs-triage`), `needs-info`, `ready-for-agent`,
`ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

**Project board** ("MeggaView", GitHub Projects v2). New issues are auto-added by
`.github/workflows/add-issues-to-project.yml`. **`.github/workflows/board-sync.yml` moves labels and
Status** from issue, branch, PR and release events, and reconciles drift nightly (#1104; rules in
`scripts/board-sync.mjs`, settings in `.github/board-automation.json`). Board and field IDs, and the
manual `gh project item-edit` commands for the cases below, are in `docs/agents/project-board.md`.

`Status` columns: **Backlog → Ready → In progress → In review → On stage → Done**. Definitions: pinned issue #1006.

The automation does all of these. You do only the judgement calls:

1. A branch named `<lane>/issue-<n>-…` is created → **In progress**
2. A PR links the issue (`Closes #N`, or `Part of #N`) → **In review**
3. A PR with `Closes #N` merges into `stage` → the issue closes, **On stage**, `on-stage` label added
4. A release PR merges into `master` → issues it shipped → **Done**, `on-stage` removed, "Released in vX.Y.Z" comment
5. Parents and umbrellas take their Status from their children and are never closed by the automation.
6. Issues labelled `pinned` (and #412, #1006) are never touched.

The two backward moves are automatic: a PR closed unmerged → **In progress**; a reopened issue →
**Ready** or **In progress**. Everything else backward stays manual.

Your judgement calls: set `ready-for-agent` after you refine an issue (the owner can veto by adding
`backlog`; a warning posts if Scope, success criteria or Validation is missing), put `Closes #N` in
the PR, and set the board by hand only when the automation has not (the sync is a few seconds behind
an event; the nightly run catches the rest).

**Harness labels.** At point 1, also add your own harness label if it is not already there:

```bash
gh issue edit <N> --add-label harness:claude   # or harness:codex / harness:opencode
```

This repo is worked by three harnesses (§7) that all authenticate as the same GitHub login, so
the assignee cannot tell them apart (#297) and a board single-select cannot hold two values. The
label is the only carrier that can.

The labels are **additive and permanent**: they record that a harness *has worked* the ticket,
not that it currently holds it. Two harnesses on one ticket is two labels. **Never remove another
harness's label**, and do not remove your own when the PR merges — together they are the record of
who worked what. `.github/workflows/harness-label.yml` adds the label from the branch prefix when
a PR opens, as a backstop for sessions that forget; it does not replace this step, which covers the
window before the first push.

**These labels are not a lock.** Who holds a branch *right now* is still `git ls-remote --heads
origin` (§7), and nothing here changes that.

---

## 10. Planning becomes issues

Whenever a plan, spec or PRD is finalized — or any planning discussion converges on a concrete
set of next steps — break it into vertical-slice issues and **file them**. Do not describe the
plan back and stop.

An epic gets one umbrella issue carrying the design and the verified facts, plus one issue per
slice. **Brief each slice for an agent starting cold**: the exact files and line numbers, what
"done" means, and what *not* to do. That is the only context the implementing agent will have.

### Issue authoring

Use an evidence-led body for defects and implementation slices, in this order where applicable:
`## Summary`, `## Root Cause`, `## What Breaks If This Is Never Done`, `## Required Change`,
`## Scope`, `## Provenance`, and `Related:`. A genuine multi-slice initiative may instead use the
broader PRD format (`## Problem Statement`, `## Solution`, user stories, decisions, testing and
out-of-scope work). Do not turn an implementation slice into a PRD merely to make it look fuller.

Every new child issue must be attached to exactly one native GitHub map parent immediately after
creation, then verified before reporting it as filed. A textual `#number` reference is related
context, not a parent relationship.

### Guardrails on creating issues

Filing is cheap; the backlog it produces is not. A tracker that grows faster than it is worked
stops being a plan and becomes a second thing to manage. These five rules bind every session, and
each exists because it was violated on 2026-09-07, when one session filed **24 issues and closed
7**.

1. **One issue per decision-and-owner — not per activity.** Before filing two issues, ask whether
   one person would do both in one sitting, gated by the same unknown. If yes, they are one issue.
   *Violated by #270, #271 and #272 — provisioning, container build, cron scheduling and DNS were
   filed separately, then collapsed back into #269. They shared one decision (#264), one owner and
   one sequence. Slicing by activity produced three tickets of ceremony and zero clarity.*

2. **Verify a defect still exists before filing it.** Date the relevant commits against the report
   and check for a later definition that supersedes the one you are looking at. *#243 described a
   migration reverting an earlier one; a later migration had already restored it, committed the
   same day the issue was filed. The issue was investigated, disproved and closed — after a session
   had planned around it.*

3. **Never ticket a decision the owner has not made.** An issue may pose a question. It must not
   encode an answer inferred from a neighbouring one. *#265 was filed on an inferred "promote the
   database in place", reversed within hours, and took four dependent tickets with it.*

4. **Findings in passing are filed, not charted.** §15 requires filing a defect discovered
   out-of-scope rather than absorbing it — that rule stands. But such issues are labelled and left
   **out of the active plan**. They must not expand the frontier of the work in hand.

5. **Report the net, and say it plainly.** Any session filing more than three issues reports
   created versus closed and states the net movement. If the owner asked for the backlog to shrink
   and it grew, say so in those words rather than describing the new issues as progress.

**No issue without a stated consequence.** Every issue says what breaks, or stays broken, if it is
never done. If that sentence cannot be written, it is a note or a comment on an existing issue —
not a new one.

### Improvement ideas go in #1130

An improvement nobody has decided to make is not an issue. Post it as a **new comment** on the
pinned, closed issue **#1130** "Improvement ideas: tracked as comments", in the format its body
gives. Do not file it as an issue, put it on the board or add it to a plan. Defects are still filed
(guardrail 4 above). Never edit #1130's body or earlier comments. When the owner decides to do
an idea, file a normal issue for it with `needs-triage`, then reply to the idea's comment with the
issue number (owner decision 2026-10-24).

---

## 11. Migrations on merge

Merging a branch that adds migrations obliges you to apply them, and to verify by name against
the **database's applied list** — never against the migrations directory, which looks correct in
every failure mode. There are **two databases and two merges** (§7), so every migration is applied
twice, at two different times:

| Merge | Apply to | When |
| --- | --- | --- |
| feature PR into `stage` | **Residio_Stage** | right after the merge, before UAT |
| release PR `stage` → `master` | **Residio_Prod** | right after the merge, before the prod deploy |
| hotfix PR into `master` | **Residio_Prod**, then Residio_Stage on the merge-back | right after each merge |

Standing rule, not a suggestion:

1. **Before merging**, diff `git ls-tree` on the PR's **base ref** and its head to enumerate the
   migrations the branch adds. The base is `origin/stage` for a feature PR and `origin/master` for
   a release or hotfix PR. Never hard-code one.
2. **After merging**, apply them to that base's database and verify by name there. If you cannot,
   say so in the merge report and record it on the tracking issue. An unapplied migration nobody
   knows about is how six of them ended up orphaned on this project. A migration applied to
   Residio_Stage but not yet to Residio_Prod is normal between releases; the release PR lists
   them.
3. **Check open issues before applying anything touching RBAC, auth or RLS.** A migration can be
   correct in intent and still be the direct cause of an open P0.
4. **Record any deliberately withheld migration twice** — on its issue and in
   the next handoff comment on #412 — so a later reader does not "fix" the gap by applying it.
5. **Restoring the authored version is recommended, not required.** MCP `apply_migration` stamps its
   own timestamp. Since #374 `migration-drift.mjs` pairs by name, so a stamped version is not drift
   and CI stays green either way (#305). To make the ledger version match the file, run
   `npm run db:reconcile-version -- <version> <name>` and execute the printed SQL on the same
   database via MCP. Never rename the file to match the stamp.

6. **Auto-merged PRs (§16) do not change this.** The coordinator confirms the merge completed
   (`gh pr view <n> --json state,mergedAt`), then applies and verifies the PR's migrations
   immediately. Unlike a hand-merged PR, nothing prompts this step, so it is the coordinator's
   job to notice the merge. Escalate to the owner only when applying fails.

Migrations are **written** by an implementing agent and **never applied** by one. See §16 for
the rollback-fidelity requirement. Full detail: `docs/agents/migrations-on-merge.md`.

---

## 12. Documentation drift

The wiki in `website/docs` is pinned to the app: each page declares the source globs it
documents and the commit it was last verified against.

- `npm run docs:drift` reports pages whose sources have moved on.
- `npm run docs:verify -- <path>` re-stamps one after review.

**Standing instruction**: when a change under `src/**` alters something a page describes — a
renamed control, a new or removed setting, a changed rule or sequence of steps — update that
page in the same piece of work and re-stamp it. Run `npm run docs:drift` before wrapping up any
session that touched `src/**`. **Never run `docs:verify -- --all`** to clear a report you have
not read. See `docs/agents/doc-drift.md`.

---

## 13. Verification protocol

After every code modification, before calling it done:

**Static analysis**
- Run a lint check over the modified files.
- Ensure every hook used (`useEffect`, `useState`, …) is explicitly imported.
- No unused variables or broken imports introduced.

**Supabase / database integrity**
- **Join ambiguity**: when adding a `.select()` join, check whether the table has multiple
  foreign keys to that relation. If it does, use explicit join syntax
  (`relation_name:table_name!column_name(...)`) or you will get `PGRST201` at runtime.
- **Schema sync**: any new column added in a migration must be added to the `.select()` strings
  of the corresponding server actions.

**UI consistency**
- **Payload symmetry**: `create` and `update` actions must return the same joined shape as `get`
  actions, or the UI shows blank columns until a refresh.
- **State sync**: a page holding local state needs a `useEffect` syncing it with fresh server
  props when `router.refresh()` fires.
- **Payee/context**: when displaying an entity that can be a Vendor, Resident or Staff member,
  handle every case rather than leaving blanks.

**Error handling**
- `console.error` blocks carry meaningful context and do not swallow the database error object.
- High-level pages have error boundaries or explicit "no data" states.

---

## 14. Progress tracking

Four records, four distinct jobs. Keep them in their lanes:

| Record | Job |
| --- | --- |
| GitHub issues | **the tracker and the backlog** — the authoritative record of what is to be done. Close completed items, add discovered follow-ups |
| `ACTIONPLAN.md` | the active plan — update it whenever work completes or invalidates a step |
| Pinned issue **#412** "Session state: live handoff record" | the sole live handoff record — one comment per session |
| `SESSION_STATE.md` | frozen archive (as of 2026-10-07): read-only history, never appended |

Issue #412 is read before substantive work and gets a new comment before finishing, whether or
not you were asked (the bookends block at the top of this file). **The session that talks to the
user posts it** — a dispatched sub-agent never does; the coordinator folds its results into the
coordinator's own comment. A session that coordinates, reviews or only reads still posts one, saying
so. Record what was actually performed, decisions taken, verification results,
known failures and remaining work. **Do not create separate handoff files.**

```bash
gh issue view 412 --repo meggarmind/RESIDIO --comments                  # read, newest last
gh issue comment 412 --repo meggarmind/RESIDIO --body-file handoff.md   # write
```

Post a new comment; never edit earlier ones. The record moved off `master` because branch
protection makes every file change there cost a PR, so handoffs arrived late or not at all. The
protocol itself lives in the body of #412.

Domain knowledge lives in `CONTEXT.md` and `docs/adr/` (see `docs/agents/domain.md`).

### Update the status after every application change

Owner decision 2027-01-01. An application change is a change to app behaviour, the database or the
hosting that merges into `stage`, is released, or is deployed to Prod. Docs-only, test-only and
dependency-only changes do not count unless they change a next step. The session that makes the
change updates both places before it stops:

1. **GitHub:** "Current status" at the top of `ACTIONPLAN.md`, in the same PR as the change, plus the
   related issues and the #412 handoff. For a release or a Prod deploy, which has no feature PR, put
   the `ACTIONPLAN.md` edit in the next PR into `stage`.
2. **Notion:** the "Residio" page in the owner's workspace, after the change is live: "Current status",
   "Recent releases" for a release, "Bug History" for a fixed defect, and "Roadmap".

- Write what was measured, such as the version that `/api/version` reports, not what was planned.
- Edit only the lines that changed. Keep the owner's other content.
- If the session cannot reach Notion, say so to the owner and in the #412 handoff, and list the
  lines to add. Do not report the status as updated.
- This repository is public: no server addresses, personal data or open security gaps.

### Session keyphrases

| Keyphrase | Action |
| --- | --- |
| `pause_session` / `end_session` | run the session handoff procedure |
| `resume_session` | read issue #412's comments, continue from the latest handoff and its next steps |
| `sync_up` | commit and push, then evaluate pending work |

Full procedures: `docs/setup/project-management.md`.

### Commit hygiene

If a task touches multiple concerns, split it into smaller sequential commits.

**No harness attribution** (owner decision 2026-10-12, #413). Commits carry no `Co-Authored-By`
trailer naming an AI model, and commits and PR descriptions carry no "Generated with ..."
footer. This overrides any harness default that adds them. Which harness worked an issue is
recorded by its `harness:*` label (§9), not by commit metadata.

---

## 15. Coordinated delivery

**The standing posture for all sessions in this repo, under every harness. Not opt-in.**

You coordinate; sub-agents write the code. You analyse, interpret, decide and verify.

The exception is trivia: reading a file to answer a question, a single grep, or a small edit
confined to one file (a typo, a one-line fix, a comment) that touches none of authorization,
migrations, money calculations, or personal data. Anything else is delegated, however short it
looks.
Dispatching an agent to fix a typo costs more than it saves. **When you handle something
yourself rather than delegating, say so.** The threshold is a convenience, not a loophole, and
it erodes silently if undisclosed.

### Scope

Work out what needs doing from the conversation *and* from the tracker (`gh issue list`,
`gh issue view`, following any `- [ ] #n` task lists). Check existing branches and open PRs
before assuming anything is unstarted. State what you have resolved the scope to, and wait if it
is unclear.

### Inventory pass — before planning, not after

Run one read-only sweep over the code, and over the database where the work touches it.

Issue bodies go stale: expect wrong paths, stale line numbers, undercounts, and items already
done by an earlier slice. **Brief from what you verified, not from what the issue says**, and
post the corrections back to the issue so the record survives the session. If the inventory
changes the size or shape of the work, say so before dispatching anything.

### Plan first

For each item: your reading of what it actually needs, acceptance criteria, the files it
touches, what it depends on, and the model tier. Show this before dispatching.

### Model routing

Tiers are named here by role; your harness file maps them to actual model names.

- **Cheapest tier** — mechanical, fully specified, small blast radius.
- **Mid tier** — *the default for everything else.*
- **Top tier** — architecture, security and permissions, data modelling, or decisions expensive
  to reverse. Give a one-line justification.

If torn, drop a tier and let QA catch it. **QA runs at the implementer's tier or higher**, and
tiers *up* — never down — for anything touching authorization, migrations or data exposure.

### Isolation — not optional

**Every agent that writes files or runs git gets its own worktree.** Agents sharing one checkout
fight over HEAD: commits land on the wrong branch, and one agent's git operations destroy
another's working tree. Never run two tree-mutating agents in the same directory, even briefly.

Test runs are tree-mutating in effect — a full suite in one worktree slows the machine enough to
fail timing-sensitive specs in another. Serialise gate runs where you can.

This nests inside §8: `.worktrees/issue-<n>` is the integration point for the issue, and each
dispatched agent gets its own worktree beneath it.

### Dispatch

**At most 5 concurrent tree-mutating agents per machine**, rising to 8 total when a peer on a
different system is available (§17). Run independent items in parallel; serialise anything
sharing a file.

Each brief states: objective, acceptance criteria, files in scope, files off-limits, an existing
file in the repo to mirror, the exact gate commands to run, and that *done* means tests written
and passing with lint clean. No new dependencies, no adjacent refactors.

Every implementer brief also carries these clauses verbatim:

- Do not spawn sub-agents.
- Do not push, do not open a PR, do not apply migrations. Commit and stop.
- Verify the branch before every commit; stage explicit paths, never `git add -A`.
- If files you did not edit show as modified, they belong to someone else. Leave them.
- Report anything you noticed but left alone.
- Every changed line must trace to the acceptance criteria (§19).

### QA

After each item, dispatch a **fresh** QA agent that has not seen the implementer's reasoning and
must not read its transcript. Prefer running it on a peer session (§17), where that blindness is
structural rather than promised.

It checks acceptance criteria one by one, scope creep, repo conventions, error handling, and
leftovers.

**QA must mutation-test the tests**: change the thing each assertion claims to protect and
confirm the test fails. Report which mutations were caught. This is the highest-value thing QA
does — it repeatedly finds assertions that look like they verify behaviour and cannot fail.

**QA has no database access.** When a finding depends on live state, QA flags it unresolved
rather than assuming. Closing those is the coordinator's job.

Verdict: **PASS**, **PASS WITH NOTES**, or **FAIL**, with `file:line` references and defects
separated from preferences. Send defects back to the implementer. Two attempts, then escalate to
the user.

### Your verification duties

**Never relay an agent's claim as fact.** Check it against the artefact — the diff, the file,
the database — before it reaches the user. Agents have variously mis-scoped a grep, misdiagnosed
a flake, and asserted a rollback was faithful when it was not.

Where the work changes who can do what, or what a schema contains, **measure the delta rather
than predicting it**. A transaction that applies the change, probes it, and ends in `ROLLBACK`
gives real numbers with nothing committed.

### Flakes

A failing spec is not a failure until it has been re-run alone on an otherwise idle machine.
Check whether it also fails on the base branch. Re-running during another agent's install has
nearly caused a clean branch to be reported as broken.

### Stop and ask the user when

- criteria are ambiguous, or an acceptance criterion turns out to be unachievable as written
- a schema or API contract would change
- the set of people who can see or do something changes, **even as a side effect**
- personal data or credentials are in scope
- something fails QA twice
- the work uncovers a defect outside its scope — **file it as its own issue rather than
  absorbing it**, so a security fix is never hidden inside a refactor

**Unattended runs.** Inside a run of the autonomous delivery runbook
(`docs/agents/autonomous-delivery.md`, owner decision 2026-10-15, #625), once its start gate is
confirmed, this list becomes *decide from precedent, log, or park*: the run answers what the
owner's recorded decisions and these docs settle, parks the rest for the owner, and writes every
decision to `docs/decisions/autopilot/`. Nothing else in this file is relaxed.

---

## 16. Reporting and continuity

Branch per issue, commits referencing it, **PR only after a pass.**
**Open a pull request for every issue you complete.**

**Who merges** (owner decision 2026-10-15). Repo auto-merge is enabled. The user merges only
release PRs (`stage` → `master`) and hotfix PRs into `master`. Every other PR — feature and fix PRs
into `stage` — the coordinator arms for auto-merge once the real gate (below) and QA (§15) have
passed:

```bash
gh pr merge <n> --repo meggarmind/RESIDIO --auto --squash   # GitHub merges when `PR gate` is green
```

- Arm it only after QA is PASS or PASS WITH NOTES. GitHub cannot see the QA verdict, so arming is
  the coordinator's assertion that it passed. A FAIL or an unresolved §15 stop-and-ask condition
  means do not arm.
- A PR that adds migrations is armed like any other, but the coordinator then owns §11 rule 2:
  once it merges, apply the migrations to Residio_Stage and verify by name, without being asked.
  Report only if that fails, so the owner can fix the blocker or apply by hand.
- Never arm auto-merge on a PR into `master`, and never merge one on the owner's behalf.

Before opening the PR, the coordinator pushes the branch and runs the real gate against it:

```bash
gh workflow run pr-gate.yml --repo meggarmind/RESIDIO --ref <branch>
# a dispatched run takes a few seconds to appear; without the filter and pause, `list` returns the previous run
sleep 10
gh run watch --exit-status --repo meggarmind/RESIDIO $(gh run list --repo meggarmind/RESIDIO --workflow pr-gate.yml --branch <branch> --event workflow_dispatch --limit 1 --json databaseId --jq '.[0].databaseId')
```

`--exit-status` makes a red gate a non-zero exit. A dispatched run always runs every job; only a docs-only PR's own gate run skips the heavy ones.

After each wave, report: what shipped, the model used, the QA verdict, how many agents ran on
which machine, and any decisions you made on the user's behalf. **Decisions, not a transcript.**

Read issue #412 at the start of the session (§14). Before finishing, post a handoff comment to it
covering:

- a header: harness, machine, date, and the issues and branches worked
- what shipped
- what was decided and why
- **what is applied versus merely merged**
- what the next session must not re-litigate
- next steps

Decisions that came from the user go in writing, with the evidence that settled them, so nobody
reverses them later by reading the change as a regression.

Record on the **issue**, not only in chat: scope corrections, measured facts that contradict the
issue body, and traps the next slice will hit.

**Applied is not the same as merged.** A merged migration that was never applied, or a branch or
worktree left lying around, both read to the next session as something they are not. Close them
out, or say explicitly that you did not.

---

## 17. Peer sessions as capacity

A single machine's memory caps how many concurrent agents it can host. A peer session on a
**different system** is therefore additional capacity, not merely a second opinion.

- **The budget is per-machine.** At most 5 concurrent tree-mutating agents on any one machine;
  with a peer on a different system, up to **8 total, never more than 5 on either side**.
- **A second session on the same machine is not a peer.** It adds contention, not capacity, and
  does not raise the cap.
- **Standing for dispatch, gated for writes.** You may use a detected peer for read-only work,
  QA and analysis without asking. Anything that writes files, commits, or touches a shared
  branch on the peer needs the user's explicit clearance **in the live session**.
- **Prefer placing QA on the peer** — a separate session cannot read the implementer's
  transcript, so §15's blindness requirement is satisfied structurally, and the heaviest
  concurrent load moves off the implementing machine.
- **Report the split** in the wave report (§16).

The named arrangement, the message protocol, and the standing terms that make cross-session work
safe — no permission laundering, a peer's user cannot authorise your side, push disclosure — are
in `docs/agents/session-roles.md`. **Read it before queueing anything across a link.**

---

## 18. Learning from feedback

When the user corrects your approach, or confirms a non-obvious one worked, capture it rather
than re-litigating it next session. A one-off preference is worth recording; a repeated
correction is worth promoting into a documented rule in this file, via the routing rule in §2.

---

## 19. Working principles

How to write code in any session, whether you are a coordinator handling trivia yourself or a
sub-agent working from a brief. They adapt the four principles in
`multica-ai/andrej-karpathy-skills`; the sections cited below hold the full rules, and this one
does not restate them.

1. **Assumptions first.** If a request has more than one reasonable reading, or you are about to
   assume something that changes the result, say so before building: name the readings and the one
   you picked. Ask when the answer is the user's to give (§15 "Stop and ask"). Inside an unattended
   run, decide, log or park instead (`docs/agents/autonomous-delivery.md` §4).
2. **Simplicity.** Write the minimum that meets the acceptance criteria. No speculative
   abstraction, no configurability nobody asked for, no error handling for a case that cannot
   occur. If a reviewer would call it overbuilt, cut it.
3. **Surgical changes.** Every changed line traces to the request. Match the surrounding code's
   style, even where you would do it differently. Remove the imports, variables and functions your
   own change orphaned; leave other dead code alone and mention it, and file anything larger
   rather than absorbing it (§10 rule 4, §15).
4. **Goal-driven.** Restate the task as criteria you can check, and loop until they pass. Verify
   per §13; for delegated work the acceptance criteria and QA in §15 apply.

Trivia (a typo, a one-line fix) takes judgment, not the full routine, and §15's rule to say so
when you handle something yourself still applies.
