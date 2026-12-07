# RERA Desk: Phase 0 plan

> Prepared for professional review. Not a certificate. Certification and portal submission remain the responsibility of the promoter and the certifying professionals.

Status: **Phase 0 demo built; stopped for owner review.** Every rule below is still `verified: false` until the owner checks it against official GujRERA / RERA Act text. See the README for setup, the demo script and known limitations.

## 0. Decisions so far
| Topic | Decision | Who |
|---|---|---|
| Scope | One-stop tracker: track Form 8 (QPR) **and** Forms 1, 2, 2A, 3, 4, 5 | Owner (round 2) |
| Withdrawal basis | Show both bases: physical % completion (primary, per owner spec) and cost incurred; plus a "lower of both" cautious view | Owner (round 2) |
| Legal points | Kept separate: rules stay configurable and unverified until checked | Owner (round 2) |
| "Apply from this portal" | Future idea. Conflicts with the hard rule (no portal login, submission or credential storage); the rule stays until the owner changes it. Official API availability unverified | Open |
| Reconciliation tolerances | ₹1 amount tolerance; sweep within 2 days; receipt-to-bank match within 3 days | Default (product setting) |
| Bank branch state | Entered manually per account (no IFSC lookup) | Default |
| Login | Demo role switcher; real login in Phase 1 | Default |
| Record retention | 8 years after soft delete (placeholder) | Default, owner to set |
| Demo database | SQLite file (zero setup); Postgres in an India region from Phase 1 | Default |

## 1. Stack (proposed)
- **Next.js (App Router) + TypeScript**: one codebase for UI and server logic, and it has the most tutorials for a solo builder.
- **Prisma + SQLite (Phase 0) / Postgres (Phase 1)**: relational data fits ledgers and reconciliations, and Prisma gives typed queries and migrations. The Phase 0 demo uses a local SQLite file so it runs with no database install.
- **Hosting (Phase 1)**: app and DB in an India region (AWS ap-south-1 Mumbai, via a managed Postgres that offers Mumbai). Confirm the region at signup. Expected cost is roughly a few thousand ₹/month at MVP scale (an estimate, not a quote).
- Money is stored as `BigInt` paise. All dates are computed in `Asia/Kolkata`. Tests use Vitest.

## 2. Phase 0 scope (demo only)
Seed data: 2 promoters, 3 projects, 120 units, the last 4 quarters (dates relative to the day of seeding). A role switcher stands in for login (Promoter A, Promoter B, Professional, Coordinator, Admin), with no passwords in the demo.

| Module | Demo screen |
|---|---|
| 3 Reconciliation | Per project/quarter: collection receipts vs bank lines, sweep check (70/30), flags (unmatched, short sweep, non-Gujarat branch) |
| 4 Withdrawal check | Step-by-step headroom table per withdrawal, linked certificate (dummy PDF) |
| 6 Deadlines | Calendar/list across projects, T-15/7/3/0 badges, late-fee status, in-app alerts only |
| 7 Professional panel | Assignment per project per quarter, form status board, fees owed, same-CA warning |
| 8 Data pack | Excel export, sheets labelled **PROVISIONAL LAYOUT** until the official utility is supplied |
| 9 Portfolio dashboard | One row per project: next deadline, days left, quarter status, recon gaps, headroom, open issues |

Out of Phase 0: real imports, email, real auth, professional comments, file storage. A basic activity log screen is included.

## 3. Build steps (each ends with run/check instructions)
1. Scaffold, Prisma schema, seed script, disclaimer banner component.
2. `rules/gujarat.ts` with versioning and `getRule(key, date)`, plus tests.
3. Pure calculation libs with worked-example tests: `reconcile.ts`, `withdrawal.ts`, `deadlines.ts`.
4. Screens: dashboard → deadlines → reconciliation → withdrawal → professionals → data pack export.
5. README: setup, rules config, verification status, known limitations.

## 4. Data model (Prisma, abbreviated)
- **Firm**(promoter) 1-n **Project**(regNo, name, district, regDate, regValidTill, extendedTill, estLandCost, estConstructionCost, splitRuleVersion)
- **Phase/Tower** 1-n **Unit**(no, carpetAreaSqm, status: available/booked/agreement/cancelled, agreementValuePaise)
- **Buyer**(nameEnc, panEnc, phoneEnc, emailEnc): field-level AES-GCM, key in env. Only these fields are stored.
- **PaymentPlan** 1-n **Milestone**(label, pct, linkedStage) → **Demand**(unit, milestone, amountPaise, dueDate) → **Receipt**(amountPaise, date, mode, ref, collectionAccountId)
- **BankAccount**(project, type: COLLECTION|RETENTION|TRANSACTION, bank, ifsc, branchState, accountNoMasked)
- **BankLine**(account, date, narration, debitPaise, creditPaise, ref) ↔ **Match**(receipt|sweep|withdrawal, status, method)
- **CostEntry**(project, date, category: LAND|CONSTRUCTION|OTHER, amountPaise, source) and **CostEstimate**(versioned)
- **Withdrawal**(project, date, amountPaise, fromAccount=RETENTION, certificateId)
- **Professional**(type: CA|ARCHITECT|ENGINEER, name, firmName, membershipNo, isStatutoryAuditorFor[])
- **Quarter**(project, fy, q, status: OPEN|SUBMITTED_ON_PORTAL, lockedAt, lockedBy)
- **Assignment**(quarter, professional, role) and **FormStatus**(quarter, form, status: NOT_STARTED|DATA_SHARED|RECEIVED|UPLOADED_BY_PROMOTER, fileId)
- **ProfessionalFee**(assignment, amountPaise, paidPaise)
- **Certificate/File**(kind, form, uploadedBy, storageKey)
- **Alert**(deadlineKey, project, dueDate, offsetDays, readAt)
- **AuditLog**(actor, entity, entityId, action, before, after, at) and **AccessLog**(actor, entity, at)
- Soft delete is a `deletedAt` column on every business table.
- Deadlines are computed from rules plus project data, not stored, and cached for alerts.

## 5. Rule list (to live in `rules/gujarat.ts`; all `verified: false`)
Source quality: **P** = primary text (Act), **S** = secondary (news/firm article/search summary only; official text not retrieved).

| ID | Rule | Value used | Effective | Source | Q |
|---|---|---|---|---|---|
| G-01 | Separate account share | 70% of amounts realised from allottees to separate (retention) account in a scheduled bank | 2017-05-01 | RERA Act 2016 s.4(2)(l)(D) | P |
| G-02 | Three-account structure | Collection 100% → Retention 70% / Transaction 30% via bank auto-sweep | 2025-01-01 | GujRERA bank directions (not retrieved); reported by housivity.com, rerafiling.com, propnewstime.com | S |
| G-03 | Bank branch in Gujarat | RERA accounts must be in scheduled-bank branches in Gujarat | TBC | GujRERA RERA Bank Account Directions, 2018 (not retrieved); reported by constructionworld.in | S |
| G-04 | Withdrawal principle | Withdrawal from separate account for land + construction cost, in proportion to % completion, certified by engineer, architect and CA | 2017-05-01 | Act s.4(2)(l)(D) | P |
| G-05 | Withdrawal formula | `allowed = completionPct × estimatedCost − priorWithdrawals`; headroom shown alongside retention balance | TBC | Owner spec; Gujarat Form 3 text not retrieved. Other states' Form 3 (Haryana, Bihar) use *cost-incurred ÷ estimated cost*, see Q2 | S |
| G-06 | QPR filing window | Days 1–7 after quarter end (Jan/Apr/Jul/Oct 1–7) | 2025-01-01 | Act s.11(1); window per deshgujarat.com (20-Dec-2024), geosquare.in | S |
| G-07 | QPR late fee | ₹400–₹1,000 per day by project cost; slab thresholds **unknown** (null) | 2025-01-01 | GujRERA (General) (Amendment) Regulation 2024 (not retrieved); deshgujarat.com. Conflict: taxguru.in reports ₹5,000/quarter | S |
| G-08 | QPR form | Form 8 (promoter self-certified) replaces Forms 1/2/3 for progress updates | 2025-01-01 | Same amendment; propnewstime.com, realtyfirstmag.com | S |
| G-09 | Professional forms | Form 1 Architect, 2 Engineer, 3 CA: registration/alteration/extension/QPR/withdrawal; Form 4 Architect on completion | 2017 | GujRERA (General) Regulations 2017 (quoted via ibclaw.in) | S |
| G-10 | Form 2A | Engineer quality certificate | TBC | gujrera.com guide (unofficial) | S |
| G-11 | Annual audit (Form 5) | Within 6 months of FY end (30 Sep for 31 Mar FY end), by a CA | 2017-05-01 | Act s.4(2)(l)(D) (6 months); Form 5/statutory-auditor per Gujarat Regulations (not retrieved) | P/S |
| G-12 | Registration validity | Valid till completion date declared by promoter | 2017-05-01 | Act s.4(2)(l)(C), s.5 | P |
| G-13 | Extension | Up to 1 year on application (force majeure / reasonable circumstances); lead time for applying **unknown** | 2017-05-01 | Act s.6 | P |
| G-14 | Same CA warning | Warn if Form 3 CA = Form 5 CA | — | Owner requirement; no regulatory source found yet | — |
| G-15 | Alert offsets | T-15, T-7, T-3, T-0 | — | Product setting, not regulatory | — |
| G-16 | Land/construction cost definition | Per Explanation to s.4(2)(l)(D) and the Gujarat Rules | 2017-05-01 | Act s.4(2)(l)(D) Explanation; Gujarat Rules section no. TBC | P/S |
| G-17 | Retention period for records | **unknown**, owner to set | — | Owner config | — |
