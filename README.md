# RERA Desk (Phase 0 demo)

> **Prepared for professional review. Not a certificate. Certification and portal submission remain the responsibility of the promoter and the certifying professionals.**

RERA Desk is a back office for RERA compliance work that happens **before** the GujRERA portal: collections, three-account bank reconciliation, withdrawal checks, deadlines across projects, data packs for professionals, and coordination of the certifying architect, engineer and CA.

- It does **not** certify anything.
- It does **not** log in to, scrape, or submit anything on the GujRERA portal, and it stores no portal credentials. The promoter submits on the portal.
- It is an independent tool, not affiliated with GujRERA or any government body.

This is the **Phase 0 clickable demo**. All firms, projects, people, buyers, bank accounts and documents are fictitious. There are no real imports yet.

## What the demo shows

| Module | Where | What to look at |
|---|---|---|
| 9 Portfolio dashboard | `/` | One row per project: next deadline, days left, quarter status, reconciliation gaps, withdrawal headroom, open issues; in-app alerts |
| 3 Reconciliation | Project → Reconciliation | Collection a/c (100%) → Retention (70%) + Transaction (30%): receipts vs bank, sweep split, late/missing sweeps, accounts outside Gujarat, retention debits without a withdrawal record |
| 4 Withdrawal check | Project → Withdrawal check | Headroom today with every step, on both bases (physical % completion and cost incurred); what-if check for a proposed withdrawal; history linked to certificates |
| 6 Deadlines | `/deadlines` | QPR window and late-fee estimate, Form 5, registration validity; alert points at T-15, T-7, T-3, T-0 |
| 7 Professionals and quarter tracker | `/professionals`, Project → Quarter tracker | Assignments per quarter, status per form (8, 1, 2, 2A, 3, 5), fees owed, same-CA warning, "mark submitted on portal" which locks the quarter |
| 8 Data pack | Quarter tracker → Download data pack | Excel workbook per project per quarter; **provisional layout** until the official GujRERA utility is supplied |
| 10 Activity log (basic) | `/audit` | Every change with before/after; log of buyer-data reveals and data-pack downloads |

Modules 1, 2 and 5 (projects/units, collections ledger, cost tracker) exist as seeded data behind these screens but are read-only in Phase 0.

## Setup (Windows or Mac)

1. Install **Node.js 22.12 or newer** from <https://nodejs.org> (the LTS installer). Git is also needed to download the code.
2. In a terminal (Windows: PowerShell; Mac: Terminal):

```bash
git clone https://github.com/thakerswapnil24-gif/RERA-Desk.git
cd RERA-Desk
git checkout claude/rera-desk-mvp-fxc99z   # until this branch is merged
npm install
npm run setup    # creates .env with a fresh encryption key, builds the local database, loads the demo data
npm run dev
```

3. Open <http://localhost:3000>.

`npm run setup` wipes and rebuilds the local demo database. Demo dates are relative to the day you seed, so **run `npm run db:seed` again before each demo** to keep the planted issues and deadlines in place. To freeze "today" (for screenshots), set `DEMO_TODAY=YYYY-MM-DD` in `.env` and re-seed.

If `npm install` fails while building `better-sqlite3`, the Node version probably has no prebuilt binary for it: install the current Node LTS and try again.

Other commands:

| Command | What it does |
|---|---|
| `npm test` | Unit tests with worked examples (reconciliation, withdrawal headroom, deadlines, rules, money, data pack, encryption) |
| `npm run typecheck` | TypeScript check |
| `npm run build` then `npm start` | Production build and server |

## 10-minute demo script

Use **Viewing as** (top right) to switch between demo users. There are no passwords in the demo.

1. **Owner - Sarvam Demo Developers** (promoter, 2 projects). Dashboard: Demo Residency has an overdue QPR; both projects show reconciliation flags.
2. **Demo Heights → Reconciliation**, quarter Q2: a receipt in the ledger that never reached the bank, and a sweep that sent less than 70% to the retention account (amounts and steps shown).
3. **Demo Heights → Withdrawal check**: headroom on both bases with each step; type an amount into the what-if box.
4. **Demo Residency → Overview / Reconciliation**: an account at a branch outside Gujarat, a debit from the collection account that is not a sweep, funds left unswept. **Quarter tracker**: the same CA is the Form 3 CA and the Form 5 auditor (warning), and the overdue QPR shows a late-fee estimate.
5. **Accounts - Vasant Demo Infra** (the other promoter): sees only Demo Greens, where one withdrawal exceeds headroom, one has no certificate linked, one sweep leg is missing, one bank credit is not in the ledger, and Form 5 is overdue.
6. **Ar. N. Patel (professional)**: sees only assigned projects, no buyer details, only own fees; can mark only their own certificate as uploaded ("Upload signed certificate (demo)").
7. Back as the promoter: **Quarter tracker → Mark submitted and lock quarter** (only once the QPR window has opened). The quarter becomes read-only.
8. **Download data pack** for a quarter, then open **Activity log** to see the changes and the download recorded.

## Rules config (`rules/gujarat.ts`)

Every regulatory parameter lives in one file, `rules/gujarat.ts`. Nothing regulatory is hard-coded in the calculations.

- Each rule has **versions**. A version applies from its `effectiveFrom` date until the next version starts. `getRule(key, date)` returns the version in force on a date and **throws** if none applies, so gaps show up as "rule gap" instead of silently using a wrong value.
- Each version has a **source** (citation, links, quality: `PRIMARY` = RERA Act wording, `SECONDARY` = news/articles with official text not read, `OWNER` = your specification, `PRODUCT` = our setting) and `verified: false`.
- `effectiveFromIsPlaceholder: true` marks start dates we do not know.
- The **Rules** page (`/rules`) lists every rule, version, value, source link and status. Every calculation screen lists the rules it used.

**To verify a rule:** read the official text, then in `rules/gujarat.ts` correct the value if needed and set `verified: true`, `verifiedBy: "<name>"`, `verifiedOn: "YYYY-MM-DD"`. **When a rule changes**, add a new version with the new `effectiveFrom` instead of editing the old one, so past quarters keep the old rule. Run `npm test` afterwards (some tests pin current values on purpose).

## Verification status

**0 of 25 rule versions are verified.** The official GujRERA texts could not be read from the build environment, so every Gujarat-specific rule below rests on secondary reports. Please verify against official GujRERA / RERA Act text.

| Rule | Value used | Basis | Open points |
|---|---|---|---|
| `bank.accountStructure` | 70% to separate account (from 2017); from 1 Jan 2025 Collection 100% → Retention 70% + Transaction 30% by auto-sweep | Act s.4(2)(l)(D) (70%); 2025 structure: news reports | Official GujRERA bank directions and exact start date |
| `bank.branchState` | Accounts at a branch in Gujarat | News report and a GujRERA awareness PDF (not read) | Start date is a placeholder (2018-01-01) |
| `withdrawal.formula` | Primary: certified % completion × (estimated land + construction cost) − prior withdrawals; cost-incurred basis shown alongside | Act s.4(2)(l)(D) principle; formula is your specification | Gujarat Form 3 wording not read; other states' Form 3 use cost incurred ÷ estimated cost |
| `qpr.window` | Day 1 to day 7 after quarter end | News reports of the 2024 amendment | No version before 2025, so earlier quarters show a rule gap |
| `qpr.lateFee` | ₹400 to ₹1,000 per day, shown as a range | News reports | Slab thresholds unknown; one report says ₹5,000 per quarter instead (conflict) |
| `qpr.form` | QPR in Form 8 (promoter self-certified) from 1 Jan 2025 | News reports | Whether Forms 1, 2, 3 are still needed with the QPR |
| `form.*` | Forms 1, 2, 2A, 3, 4, 5, 8: who issues each and what for | 2017 Regulations as quoted by secondary sites; Form 2A only from an unofficial guide | Start dates are placeholders; Form 2A content |
| `form5.due` | Within 6 months of FY end | Act s.4(2)(l)(D) | Form 5 format and who may sign (reported: statutory auditor) |
| `registration.validity`, `registration.extension` | Valid till the declared completion date; extension up to 1 year in aggregate | Act s.4, s.5, s.6 | How early to apply for extension (unknown, set to none) |
| `alerts.offsets` | T-15, T-7, T-3, T-0 | Your specification | - |
| `tracker.forms`, `tracker.sameCaWarning` | Track Forms 8, 1, 2, 2A, 3 per quarter and Form 5 per year; warn if the Form 3 CA and Form 5 CA are the same firm | Your specification | No regulatory source found for the same-CA rule |
| `recon.tolerance` | ₹1 tolerance; sweeps within 2 days; receipt-to-bank match within 3 days | Product default chosen for the demo | Confirm with your bank's sweep timing |
| `records.retention` | Keep soft-deleted records 8 years | Placeholder | Set your retention period |

## Data protection (DPDP Act)

- Buyers: only name, PAN, phone and email are stored. PAN, phone and email are encrypted (AES-256-GCM) with the key in `.env` (never commit `.env`).
- Only the promoter and admin can see buyer details; they are masked until someone clicks **reveal**, and each reveal is recorded in the access log. Coordinators and professionals never see them.
- Data packs contain **no** buyer names, PAN, phone or email (checked by a unit test).
- Role-based access: promoters see their own firm; professionals see only projects they are assigned to and only their own fees; the coordinator sees managed-service client firms.
- Demo data is fake. Do not load real buyer data into the demo database.

## Known limitations

- **Demo only.** Local SQLite file, a role switcher instead of login, no passwords. Phase 1: real login, Postgres hosted in an India region.
- **No real imports yet** (Tally / Excel / bank CSV with column mapping and row-level errors): Phase 1.
- **Alerts are in-app only.** Email is Phase 1; WhatsApp is designed for (alert channels) but not built.
- **Professional comments** are not built yet; professionals can view and mark their own certificate as uploaded.
- **Certificate upload is a placeholder record**; no files are stored.
- **Data pack layout is provisional** and is not the GujRERA Excel utility. Send a blank copy of the utility to match its columns. Form 2A has a blank checklist only.
- **All rules are unverified** (see above). The QPR late fee is a range because the slabs are unknown.
- Calculations use the rule versions in force **today** for the whole history. All demo quarters fall after 1 Jan 2025, so this does not change the demo figures; per-date rule switching comes with real data.
- The withdrawal check uses the % completion from the latest architect certificate (Form 1) on file, or the Form 3 linked to the withdrawal.
- Past-quarter data packs show each unit's status as recorded today (units booked after the cut-off show as available).
- The quarter lock covers forms and assignments; Form 5 status stays editable.
- Retention period is a placeholder and there is no purge job.
- `npm audit` reports 10 findings in production dependencies (7 moderate, 3 high), all indirect: `effect` via Prisma's config package, and `glob` / `uuid` / `archiver` via `exceljs`. npm's only offered fixes are downgrades to older major versions, so none were applied. Review before Phase 1.

## Future idea to resolve: "apply from this portal"

Filing or applying on GujRERA from inside RERA Desk would conflict with the current hard rule (no portal login, no submission, no stored portal credentials). The rule stays until you decide otherwise. Whether GujRERA offers an official API for this is not verified.

## Tech (why)

- **Next.js + TypeScript**: one codebase for screens and server logic, widely documented.
- **Prisma + SQLite (demo) / Postgres (Phase 1)**: typed queries; zero-setup local demo; Postgres in an India region for real data.
- **Money in integer paise, percentages in basis points, business dates in IST (Asia/Kolkata)**, so there are no rounding or time-zone surprises.

Project layout: `rules/` (regulatory config), `lib/` (calculation engines and data access), `app/` (screens and actions), `prisma/` (data model and demo seed), `tests/` (worked examples), `docs/PLAN.md` (plan, data model and rule list).
