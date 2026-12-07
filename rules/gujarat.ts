/**
 * GUJARAT RULES CONFIG - the only place regulatory parameters live.
 *
 * How it works
 * - Each rule has one or more VERSIONS. A version applies from its
 *   `effectiveFrom` date until the next version starts.
 * - Every version carries its source and `verified: false` until the owner
 *   checks it against official GujRERA / RERA Act text. To verify, set
 *   `verified: true`, `verifiedBy` and `verifiedOn` (and fix the value if needed).
 * - `kind: "PRODUCT"` rules are our own product settings (not law).
 *
 * Source quality
 *   PRIMARY   - wording of the RERA Act 2016 itself
 *   SECONDARY - news / professional-firm articles; official text NOT read yet
 *   OWNER     - the product owner's specification
 *   PRODUCT   - our own product default
 *
 * Nothing here is legal advice. Calculations that use these rules are
 * prepared for professional review only.
 */
import type { ISODate } from "@/lib/dates";
import type { Bps, Paise } from "@/lib/money";

export type SourceQuality = "PRIMARY" | "SECONDARY" | "OWNER" | "PRODUCT";
export type FormCode = "FORM_1" | "FORM_2" | "FORM_2A" | "FORM_3" | "FORM_4" | "FORM_5" | "FORM_8";
export type Issuer = "ARCHITECT" | "ENGINEER" | "CA" | "PROMOTER";

export interface RuleSource {
  citation: string;
  urls?: string[];
  quality: SourceQuality;
}

export interface RuleVersion<T> {
  effectiveFrom: ISODate;
  /** true when we do not know the real start date and used a safe early date. */
  effectiveFromIsPlaceholder?: boolean;
  value: T;
  source: RuleSource;
  verified: boolean;
  verifiedBy?: string;
  verifiedOn?: ISODate;
  notes?: string;
}

export interface Rule<T> {
  title: string;
  kind: "REGULATORY" | "PRODUCT";
  versions: RuleVersion<T>[];
}

// ---------- value shapes ----------
export interface AccountStructure {
  accounts: ("SEPARATE" | "COLLECTION" | "RETENTION" | "TRANSACTION")[];
  retentionBps: Bps; // share of each receipt that must reach the retention/separate account
  transactionBps: Bps;
  autoSweep: boolean;
}
export interface BranchState {
  requiredState: string;
}
export interface WithdrawalFormula {
  primaryBasis: "PHYSICAL" | "COST";
  showBoth: boolean;
  costCategories: ("LAND" | "CONSTRUCTION")[];
}
export interface QprWindow {
  opensDaysAfterQuarterEnd: number;
  dueDaysAfterQuarterEnd: number;
}
export interface QprLateFee {
  perDayMinPaise: Paise;
  perDayMaxPaise: Paise;
  /** Empty until the official slab table is supplied. Basis of "project cost" also to confirm. */
  slabs: { upToProjectCostPaise: Paise | null; perDayPaise: Paise }[];
}
export interface QprForm {
  promoterForm: FormCode;
  professionalCertificatesInQpr: boolean;
}
export interface FormInfo {
  name: string;
  issuedBy: Issuer;
  usedFor: string;
}
export interface Form5Due {
  monthsAfterFyEnd: number;
}
export interface RegistrationValidity {
  basis: "DECLARED_COMPLETION_DATE";
}
export interface RegistrationExtension {
  maxAggregateMonths: number;
  applyLeadDays: number | null;
}
export interface AlertOffsets {
  daysBefore: number[];
}
export interface ReconTolerance {
  amountPaise: Paise;
  sweepWindowDays: number;
  receiptDateWindowDays: number;
}
export interface FormsTracked {
  perQuarter: FormCode[];
  perYear: FormCode[];
}
export interface SameCaWarning {
  enabled: boolean;
}
export interface RecordRetention {
  years: number;
}

// ---------- sources used more than once ----------
const ACT_4_2_l_D = "Real Estate (Regulation and Development) Act, 2016, s.4(2)(l)(D)";
const URL_3_ACCOUNTS = [
  "https://housivity.com/blog/gujarat-reras-new-banking-rules-for-developers-what-homebuyers-must-know",
  "https://rerafiling.com/rera-news-detail.php/authorities/2106/gujarat-rera-introduces-new-banking-rules-for-developers",
  "https://propnewstime.com/getdetailsStories/MTM1MDM=/gujarat-introduces-new-banking-regulations-to-boost-transparency-in-real-estate-projects",
];
const URL_2025_AMENDMENT = [
  "https://deshgujarat.com/2024/12/20/gujrera-introduces-daily-late-fee-for-delayed-quarterly-progress-reports-from-january-2025/",
  "https://propnewstime.com/getdetailsStories/MTMzODU=/gujrera-simplifies-quarterly-reporting-with-new-form-8-effective-january-2025",
  "https://realtyfirstmag.com/rera/gujarat-rera-eases-project-reporting-rules",
];
const REGS_2017 = "GujRERA (General) Regulations, 2017 - official text not read yet";
const URL_FORMS = [
  "https://ibclaw.in/project-application-gujarat-rera-circular-no-2-2017-dated-29-07-2017/",
  "https://gujrera.gujarat.gov.in/formsAndTemplates",
];

function form(
  name: string,
  issuedBy: Issuer,
  usedFor: string,
  source: RuleSource,
  effectiveFrom = "2017-05-01",
  placeholder = true,
  notes?: string,
): RuleVersion<FormInfo> {
  return {
    effectiveFrom,
    effectiveFromIsPlaceholder: placeholder,
    value: { name, issuedBy, usedFor },
    source,
    verified: false,
    notes,
  };
}

const FORM_SOURCE_2017: RuleSource = { citation: REGS_2017, urls: URL_FORMS, quality: "SECONDARY" };
const FORM_SOURCE_2025: RuleSource = {
  citation: "GujRERA (General) (Amendment) Regulation, 2024 (Form 8 replaces Forms 1-3 for QPR) - official text not read yet",
  urls: URL_2025_AMENDMENT,
  quality: "SECONDARY",
};

/** Identity helper: gives each rule full type checking and a precise value type. */
function defineRule<T>(rule: Rule<T>): Rule<T> {
  return rule;
}

// ---------- THE RULES ----------
export const RULES = {
  "bank.accountStructure": defineRule<AccountStructure>({
    title: "RERA bank accounts and split of buyer receipts",
    kind: "REGULATORY",
    versions: [
      {
        effectiveFrom: "2017-05-01",
        value: { accounts: ["SEPARATE"], retentionBps: 7000, transactionBps: 0, autoSweep: false },
        source: { citation: ACT_4_2_l_D, quality: "PRIMARY" },
        verified: false,
        notes: "70% of amounts realised from allottees to a separate account in a scheduled bank.",
      },
      {
        effectiveFrom: "2025-01-01",
        value: {
          accounts: ["COLLECTION", "RETENTION", "TRANSACTION"],
          retentionBps: 7000,
          transactionBps: 3000,
          autoSweep: true,
        },
        source: {
          citation: "GujRERA directions on three project bank accounts - official text not read yet",
          urls: URL_3_ACCOUNTS,
          quality: "SECONDARY",
        },
        verified: false,
        notes:
          "Collection 100% -> Retention (separate) 70% + Transaction 30% via bank auto-sweep. Effective date as reported in news.",
      },
    ],
  }),

  "bank.branchState": defineRule<BranchState>({
    title: "RERA accounts must be held at a bank branch in Gujarat",
    kind: "REGULATORY",
    versions: [
      {
        effectiveFrom: "2018-01-01",
        effectiveFromIsPlaceholder: true,
        value: { requiredState: "Gujarat" },
        source: {
          citation: "GujRERA 'RERA Bank Account Directions, 2018' - official text not read yet",
          urls: [
            "https://constructionworld.in/latest-construction-news/real-estate-news/gujrera-orders-developers-to-open-project-bank-accounts-in-gujarat/62916",
            "https://gujrera.gujarat.gov.in/resources/staticpage/RERA%20Bank%20Account%20-%20Promtoer%20Awareness.pdf",
          ],
          quality: "SECONDARY",
        },
        verified: false,
        notes: "Exact start date not known.",
      },
    ],
  }),

  "withdrawal.formula": defineRule<WithdrawalFormula>({
    title: "Withdrawal limit from the retention (separate) account",
    kind: "REGULATORY",
    versions: [
      {
        effectiveFrom: "2017-05-01",
        value: { primaryBasis: "PHYSICAL", showBoth: true, costCategories: ["LAND", "CONSTRUCTION"] },
        source: {
          citation: `${ACT_4_2_l_D} provisos (withdraw in proportion to % completion, certified by engineer, architect and CA in practice); formula per owner specification`,
          urls: ["https://old.wirc-icai.org/images/material/FM-in-RERA-NS.pdf"],
          quality: "OWNER",
        },
        verified: false,
        notes:
          "PHYSICAL basis (owner spec): certified % completion x estimated land+construction cost - prior withdrawals. " +
          "COST basis shown alongside: Form 3 formats of other states (e.g. Haryana, Bihar) use cost incurred / estimated cost. " +
          "Gujarat Form 3 wording not read yet.",
      },
    ],
  }),

  "qpr.window": defineRule<QprWindow>({
    title: "Quarterly progress report (QPR) filing window",
    kind: "REGULATORY",
    versions: [
      {
        effectiveFrom: "2025-01-01",
        value: { opensDaysAfterQuarterEnd: 1, dueDaysAfterQuarterEnd: 7 },
        source: {
          citation: "RERA Act 2016 s.11(1)(b)-(e) (quarterly updates); window as reported for GujRERA (Jan/Apr/Jul/Oct 1-7)",
          urls: [
            URL_2025_AMENDMENT[0],
            "https://www.geosquare.in/gujarat-rera-revamps-quarterly-progress-report-rules-to-boost-transparency-and-compliance-428056972042-news",
          ],
          quality: "SECONDARY",
        },
        verified: false,
        notes: "The window may pre-date 2025; earlier versions not researched.",
      },
    ],
  }),

  "qpr.lateFee": defineRule<QprLateFee>({
    title: "Late fee for delayed QPR",
    kind: "REGULATORY",
    versions: [
      {
        effectiveFrom: "2025-01-01",
        value: { perDayMinPaise: 40_000, perDayMaxPaise: 100_000, slabs: [] },
        source: {
          citation: "GujRERA (General) (Amendment) Regulation, 2024 - official text not read yet",
          urls: [URL_2025_AMENDMENT[0], "https://taxguru.in/?p=957244"],
          quality: "SECONDARY",
        },
        verified: false,
        notes:
          "Reported as Rs 400-1,000 per day depending on project cost; slab thresholds unknown, so the app shows a range. " +
          "CONFLICT: a taxguru item reports Rs 5,000 per quarter. Day count assumed to start the day after the due date.",
      },
    ],
  }),

  "qpr.form": defineRule<QprForm>({
    title: "Form used for the QPR",
    kind: "REGULATORY",
    versions: [
      {
        effectiveFrom: "2025-01-01",
        value: { promoterForm: "FORM_8", professionalCertificatesInQpr: false },
        source: FORM_SOURCE_2025,
        verified: false,
        notes: "Promoter self-certifies progress in Form 8. Professional certificates reportedly still needed for withdrawals.",
      },
    ],
  }),

  "form.FORM_1": defineRule<FormInfo>({
    title: "Form 1 - Architect's certificate",
    kind: "REGULATORY",
    versions: [
      form("Form 1 - Architect's certificate", "ARCHITECT", "Registration, alteration, extension, QPR, withdrawal from separate account", FORM_SOURCE_2017),
      form("Form 1 - Architect's certificate", "ARCHITECT", "Withdrawal from separate account; registration / alteration / extension (QPR now via Form 8)", FORM_SOURCE_2025, "2025-01-01", false),
    ],
  }),

  "form.FORM_2": defineRule<FormInfo>({
    title: "Form 2 - Engineer's certificate",
    kind: "REGULATORY",
    versions: [
      form("Form 2 - Engineer's certificate", "ENGINEER", "Registration, alteration, extension, QPR, withdrawal from separate account", FORM_SOURCE_2017),
      form("Form 2 - Engineer's certificate", "ENGINEER", "Withdrawal from separate account; registration / alteration / extension (QPR now via Form 8)", FORM_SOURCE_2025, "2025-01-01", false),
    ],
  }),

  "form.FORM_2A": defineRule<FormInfo>({
    title: "Form 2A - Engineer's quality certificate",
    kind: "REGULATORY",
    versions: [
      form(
        "Form 2A - Engineer's quality certificate",
        "ENGINEER",
        "Quality certificate (per unofficial guide)",
        {
          citation: "Unofficial guide only - GujRERA Form 2A text not found",
          urls: ["https://www.gujrera.com/guides/engineer-user-account-creation/"],
          quality: "SECONDARY",
        },
      ),
    ],
  }),

  "form.FORM_3": defineRule<FormInfo>({
    title: "Form 3 - Chartered Accountant's certificate",
    kind: "REGULATORY",
    versions: [
      form("Form 3 - CA certificate", "CA", "Registration, alteration, extension, QPR, withdrawal from separate account", FORM_SOURCE_2017),
      form("Form 3 - CA certificate", "CA", "Withdrawal from separate account; registration / alteration / extension (QPR now via Form 8)", FORM_SOURCE_2025, "2025-01-01", false),
    ],
  }),

  "form.FORM_4": defineRule<FormInfo>({
    title: "Form 4 - Architect's completion certificate",
    kind: "REGULATORY",
    versions: [form("Form 4 - Architect's completion certificate", "ARCHITECT", "On completion of each building / wing", FORM_SOURCE_2017)],
  }),

  "form.FORM_5": defineRule<FormInfo>({
    title: "Form 5 - Annual report on statement of accounts (CA)",
    kind: "REGULATORY",
    versions: [
      form("Form 5 - Annual audit report", "CA", "Annual statement of accounts certified by a CA (reported: the promoter's statutory auditor)", {
        citation: `${ACT_4_2_l_D} (annual audit by CA in practice); Form 5 per ${REGS_2017}`,
        urls: ["https://solpro.co.in/index.php/2025/02/05/compliances-for-promoters-in-gujarat-rera-an-overview/"],
        quality: "SECONDARY",
      }),
    ],
  }),

  "form.FORM_8": defineRule<FormInfo>({
    title: "Form 8 - Promoter's self-certified QPR",
    kind: "REGULATORY",
    versions: [form("Form 8 - QPR (promoter self-certified)", "PROMOTER", "Quarterly progress report", FORM_SOURCE_2025, "2025-01-01", false)],
  }),

  "form5.due": defineRule<Form5Due>({
    title: "Annual audit (Form 5) due date",
    kind: "REGULATORY",
    versions: [
      {
        effectiveFrom: "2017-05-01",
        value: { monthsAfterFyEnd: 6 },
        source: { citation: `${ACT_4_2_l_D} proviso: accounts audited within six months after the end of every financial year`, quality: "PRIMARY" },
        verified: false,
        notes: "For FY ending 31 March, due 30 September. Gujarat may also set a filing date for Form 5 on the portal - to confirm.",
      },
    ],
  }),

  "registration.validity": defineRule<RegistrationValidity>({
    title: "Registration validity",
    kind: "REGULATORY",
    versions: [
      {
        effectiveFrom: "2017-05-01",
        value: { basis: "DECLARED_COMPLETION_DATE" },
        source: { citation: "RERA Act 2016 s.4(2)(l)(C) and s.5(3): valid for the period declared by the promoter for completion", quality: "PRIMARY" },
        verified: false,
      },
    ],
  }),

  "registration.extension": defineRule<RegistrationExtension>({
    title: "Extension of registration",
    kind: "REGULATORY",
    versions: [
      {
        effectiveFrom: "2017-05-01",
        value: { maxAggregateMonths: 12, applyLeadDays: null },
        source: { citation: "RERA Act 2016 s.6 (force majeure; reasonable circumstances - aggregate not exceeding one year)", quality: "PRIMARY" },
        verified: false,
        notes: "How early the extension must be applied for in Gujarat is unknown (applyLeadDays = null).",
      },
    ],
  }),

  // ---------- product settings (not law) ----------
  "alerts.offsets": defineRule<AlertOffsets>({
    title: "Alert schedule before each deadline",
    kind: "PRODUCT",
    versions: [
      {
        effectiveFrom: "2017-05-01",
        value: { daysBefore: [15, 7, 3, 0] },
        source: { citation: "Owner specification (T-15, T-7, T-3, T-0)", quality: "OWNER" },
        verified: false,
      },
    ],
  }),

  "recon.tolerance": defineRule<ReconTolerance>({
    title: "Reconciliation tolerances",
    kind: "PRODUCT",
    versions: [
      {
        effectiveFrom: "2017-05-01",
        value: { amountPaise: 100, sweepWindowDays: 2, receiptDateWindowDays: 3 },
        source: { citation: "Product default: Rs 1 rounding tolerance; sweep expected within 2 days; receipt-to-bank date gap up to 3 days", quality: "PRODUCT" },
        verified: false,
        notes: "Change these to match your banks' sweep timing.",
      },
    ],
  }),

  "tracker.forms": defineRule<FormsTracked>({
    title: "Forms tracked by the quarter tracker",
    kind: "PRODUCT",
    versions: [
      {
        effectiveFrom: "2017-05-01",
        value: { perQuarter: ["FORM_8", "FORM_1", "FORM_2", "FORM_2A", "FORM_3"], perYear: ["FORM_5"] },
        source: { citation: "Owner instruction: track everything, whichever forms apply", quality: "OWNER" },
        verified: false,
      },
    ],
  }),

  "tracker.sameCaWarning": defineRule<SameCaWarning>({
    title: "Warn when the Form 3 CA and the Form 5 CA are the same entity",
    kind: "PRODUCT",
    versions: [
      {
        effectiveFrom: "2017-05-01",
        value: { enabled: true },
        source: { citation: "Owner requirement - no regulatory source found yet", quality: "OWNER" },
        verified: false,
      },
    ],
  }),

  "records.retention": defineRule<RecordRetention>({
    title: "How long records are kept after soft delete",
    kind: "PRODUCT",
    versions: [
      {
        effectiveFrom: "2017-05-01",
        value: { years: 8 },
        source: { citation: "Placeholder chosen to mirror Companies Act 2013 s.128(5) (books of account: 8 financial years). Not a RERA rule - owner to set.", quality: "PRODUCT" },
        verified: false,
      },
    ],
  }),
};

export type RuleKey = keyof typeof RULES;
type ValueOf<K extends RuleKey> = (typeof RULES)[K] extends Rule<infer T> ? T : never;

export interface ResolvedRule<K extends RuleKey> {
  key: K;
  title: string;
  value: ValueOf<K>;
  version: RuleVersion<ValueOf<K>>;
}

/** The version of a rule in force on `asOf`. Throws if none applies (so gaps are never silent). */
export function getRule<K extends RuleKey>(key: K, asOf: ISODate): ResolvedRule<K> {
  const rule = RULES[key] as unknown as Rule<ValueOf<K>>;
  const applicable = rule.versions
    .filter((v) => v.effectiveFrom <= asOf)
    .sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : -1));
  if (applicable.length === 0) {
    throw new Error(`No version of rule "${key}" is in force on ${asOf}`);
  }
  const version = applicable[0];
  return { key, title: rule.title, value: version.value, version };
}

/** Short reference shown on screens: "qpr.window @ 2025-01-01 (unverified)". */
export function ruleRef(key: RuleKey, asOf: ISODate): string {
  const r = getRule(key, asOf);
  return `${key} @ ${r.version.effectiveFrom}${r.version.verified ? "" : " (unverified)"}`;
}

export function formInfo(code: FormCode, asOf: ISODate): FormInfo {
  return getRule(`form.${code}` as RuleKey, asOf).value as FormInfo;
}

/** Flat list for the Rules page and README. */
export function listRules(): { key: RuleKey; rule: Rule<unknown> }[] {
  return (Object.keys(RULES) as RuleKey[]).map((key) => ({ key, rule: RULES[key] as unknown as Rule<unknown> }));
}
