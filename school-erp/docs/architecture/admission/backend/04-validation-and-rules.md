# 04 — Validation and Business Rules

Two different things, deliberately separated:

- **Validation** is about *shape*. Is this a date? Is this phone number ten digits? Is this field
  present? It is the same for every school, it is code, it lives in Zod.
- **Rules** are about *policy*. Is this child old enough? Are there RTE seats left? Does this
  concession need the principal? It differs per school, it is data, it lives in the rule engine.

Conflating them is how an ERP ends up needing a deploy to change a minimum age.

---

## 4.1 Validation layers

| # | Layer | Runs | Enforces |
|---|---|---|---|
| 1 | Client Zod | On blur, on Next | Format, length, pattern — convenience only |
| 2 | Server Zod | Every action, always | **The authority for shape** |
| 3 | Cross-field | In the schema, via `superRefine` | "current = permanent", date order, emergency ≠ primary |
| 4 | Cross-entity | `validation.service` | Class open, sibling exists, no live duplicate |
| 5 | Rule engine | `rule.service` | Everything configurable (§4.4) |
| 6 | Database | Always | Constraints, triggers, RLS — the last line |

**Layer 2 runs even when layer 1 has.** A server action is a public HTTP endpoint; the client schema
is a convenience for the user, not a guarantee for the server.

---

## 4.2 Zod strategy

### One schema, two consumers

```ts
// schemas/application.schema.ts   — no directive, importable from both runtimes
export const leadSchema = z.object({ … });
export type LeadInput  = z.input<typeof leadSchema>;
export type LeadValues = z.output<typeof leadSchema>;
```

The form imports it for `zodResolver`; the action imports it for `safeParse`. One declaration, two
enforcement points, no drift.

**Schemas never live in `actions/`** (`00-README.md` §0.6). This has crashed this codebase twice.

### Input and output types must match for `zodResolver`

A learned constraint from the plans module in this repo:

```ts
// ✗ input is number|null|undefined, output is number|null → resolver type mismatch
const quota = z.number().nullable().optional().transform(v => v ?? null);

// ✓ identical input and output
const quota = z.number().nullable();
```

`.transform()` and `.default()` inside a form schema make `z.input` and `z.output` diverge, and
`useForm<Output>` then rejects `zodResolver(schema)`. Transforms belong in the action, after parsing.

### Reusable primitives

```ts
export const phone = z.string().trim()
  .regex(/^(\+91[\s-]?)?[6-9]\d{9}$/, 'Enter a 10-digit mobile number')
  .transform(normalisePhone);

export const optionalPhone = z.union([phone, z.literal('')]).nullable();

export const email = z.string().trim().toLowerCase().email('Enter a valid email address');

export const pincode = z.string().regex(/^[1-9][0-9]{5}$/, 'Enter a 6-digit PIN code');

export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date');

export const money = z.number().nonnegative().multipleOf(0.01);

export const reason = z.string().trim().min(10, 'Give a reason of at least 10 characters');
```

**Indian mobile numbers start 6–9.** `\d{10}` accepts `0123456789`, which is not a number anyone can
call, and the parent discovers this when nobody rings them.

**`reason` is a shared primitive** because a reason is required in eleven places and "at least 10
characters" must mean the same thing in all of them.

### Cross-field

```ts
export const applicationSchema = z.object({ … }).superRefine((v, ctx) => {
  if (v.emergencyPhone && v.emergencyPhone === v.primaryPhone) {
    ctx.addIssue({ code: 'custom', path: ['emergencyPhone'],
      message: 'The emergency contact must be a different number from the primary contact.' });
  }
  if (v.previousSchoolFrom && v.previousSchoolTo && v.previousSchoolTo < v.previousSchoolFrom) {
    ctx.addIssue({ code: 'custom', path: ['previousSchoolTo'],
      message: 'The leaving date must be after the joining date.' });
  }
});
```

An emergency contact that is the same unreachable phone is not an emergency contact — which is why
this is a hard validation rather than a configurable rule.

### Error mapping

```ts
export function flattenZod(e: z.ZodError): Record<string, string[]> {
  return e.issues.reduce((acc, i) => {
    const key = i.path.join('.') || '_form';
    (acc[key] ??= []).push(i.message);
    return acc;
  }, {} as Record<string, string[]>);
}
```

Returned as `ActionResult.fields`, so a form renders messages inline without re-deriving them, and
the wizard's cross-step counter (`../07-application-wizard.md` §7.4) can count them.

---

## 4.3 The brief's validation list, mapped

| Requirement | Layer | Where |
|---|---|---|
| Age | **Rule** | Configurable band per class per quota (§4.5) |
| Date | Zod | `isoDate`, plus order checks in `superRefine` |
| Email | Zod | `email`, plus a typo-domain warning |
| Phone | Zod | `phone` — Indian format, normalised |
| Admission number | Cross-entity + DB | Uniqueness is `uq_application_admission_no` |
| Class | Cross-entity | Exists, open, in this session |
| Section | Cross-entity | Belongs to the class, has room |
| Academic year | Cross-entity | Exists, writable (archived years are read-only) |
| Documents | **Rule** | Mandatory set per class per quota |
| Payments | Zod + rule | Amount shape; sufficiency is a rule |
| Duplicate student | `dedupe.service` | Score-based (§4.6) |
| Duplicate parent | `dedupe.service` | Proposes a **sibling link**, not a duplicate |
| Duplicate phone | `dedupe.service` | 45 points; allow-list for consultants |
| Duplicate email | `dedupe.service` | 35 points |

**Age is a rule, not validation**, and that is the whole argument of this document. Every school has
a different band, every state has different relaxations, and a school that cannot change it without
a deploy will enter fake dates of birth instead.

---

## 4.4 The rule engine

Full model in `../11-business-rules.md`; this is the runtime.

```ts
export interface Rule {
  id: string;
  subject: RuleSubject;           // closed vocabulary
  operator: RuleOperator;         // closed set
  value: unknown;
  classIds: string[];             // empty = all
  quotaCodes: string[];           // empty = all
  effect: 'block' | 'warn' | 'require_approval' | 'allow';
  message: string;
  severity: 'info' | 'warn' | 'error';
  sortOrder: number;
}
```

### Evaluation

```ts
export async function evaluate(ctx: Ctx, entity: ApplicationDetail, phase: RulePhase) {
  const rules    = await settingsRepo.rulesFor(ctx.db, phase, entity.classId, entity.quotaCode);
  const subjects = await resolveSubjects(ctx, entity);      // ALL I/O, one pass
  return rules.map(r => applyOperator(r, subjects[r.subject]));   // pure
}
```

**All I/O happens in `resolveSubjects`, then evaluation is pure.** This is what makes the engine
unit-testable, what makes `impactOf` able to run 300 applications through it cheaply, and what stops
a rule set of 40 rules producing 40 queries.

### Precedence

Implements `../11-business-rules.md` §11.17:

```ts
const EFFECT_RANK = { block: 3, require_approval: 2, warn: 1, allow: 0 } as const;

function resolve(verdicts: RuleVerdict[]): RuleVerdict[] {
  const failed = verdicts.filter(v => !v.passed);
  return failed.sort((a, b) =>
    EFFECT_RANK[b.effect] - EFFECT_RANK[a.effect]     // strictest first
    || specificity(b) - specificity(a)                // class+quota beats class beats global
    || a.sortOrder - b.sortOrder);
}
```

### The closed subject vocabulary

Adding a subject is a code change **and** an ADR. An open subject list is a query language, and a
query language in a settings screen is an injection surface. Full list in
`../11-business-rules.md` §11.14; CI guard G10 asserts every stored `subject` is in it.

### Messages

Every rule carries a sentence with a fix, not a label:

```
✗ "Age validation failed"
✓ "Aarav will be 5y2m on 1 April 2026. Grade I needs 5y10m.
   [Apply for UKG]  [Request an age relaxation]"
```

The engine interpolates `{child}`, `{actual}`, `{expected}`, `{class}`, `{cutoffDate}` into the
tenant's message template, so a school writing its own message still gets the numbers.

---

## 4.5 The 18 default rules

Seeded on tenant creation (`../11-business-rules.md` §11.15), editable from minute one. In service
terms each is a row; the engine has no knowledge of any of them, which is the point.

Rules 1–2 (age band, sibling relaxation) exercise `eligibility.service.ageInMonthsAtCutoff`; rules
8–11 (sibling, staff, RTE eligibility, RTE entry class only) exercise the quota resolvers; rule 15
(duplicate ≥ 60) delegates to `dedupe.service`.

---

## 4.6 Duplicate detection

```ts
const SIGNALS = [
  { key: 'phone_exact',        weight: 45 },
  { key: 'email_exact',        weight: 35 },
  { key: 'name_dob',           weight: 40 },   // trigram ≥ 0.8 AND dob exact
  { key: 'name_parent',        weight: 25 },   // both trigram ≥ 0.8
  { key: 'govt_id_exact',      weight: 60 },
  { key: 'parent_phone_only',  weight: 15, proposes: 'sibling' },
];
```

| Score | Action |
|---|---|
| ≥ 60 | **Block**, return candidates with their signals |
| 30–59 | Warn, allow with acknowledgement |
| `parent_phone_only` alone | Propose a **sibling link** |

**The sibling branch is the highest-value part.** A shared parent phone with a different child name is
almost never a duplicate and almost always a sibling — and it is the case that today makes a family
type all their details twice.

**Allow-listing exists** because a consultant or a hostel legitimately shares a number across forty
applicants. After three acknowledgements the number goes on a per-tenant allow-list rather than
warning forever, which is what makes staff stop reading warnings.

Scoring is pure and unit-tested against a fixture of known pairs; the candidate query uses the
trigram and phone indexes in `../db/05-indexes-and-search.md` §5.2.

---

## 4.7 Where each check lives, and why

| Check | Zod | Service | Rule | DB |
|---|:--:|:--:|:--:|:--:|
| Phone format | ✅ | | | |
| Email format | ✅ | | | |
| Required field present | ✅ | | ✅ configurable | |
| Date order | ✅ | | | ✅ |
| Emergency ≠ primary contact | ✅ | | | ✅ |
| Age band | | ✅ compute | ✅ decide | |
| Class open | | ✅ | ✅ | ✅ |
| Documents complete | | ✅ | ✅ | |
| Fee sufficient | | ✅ | ✅ | ✅ |
| Seat available | | ✅ | | ✅ **authoritative** |
| Quota eligibility | | ✅ | ✅ | |
| Duplicate | | ✅ | ✅ threshold | ✅ partial unique |
| Admission no unique | | | | ✅ **authoritative** |
| One live offer | | | | ✅ **authoritative** |
| Σ quota ≤ capacity | | ✅ preview | | ✅ **authoritative** |
| Self-approval | | ✅ | | ✅ **authoritative** |
| Session writable | | ✅ | | ✅ **authoritative** |

**The six marked authoritative are enforced only by the database**, and every one is a
concurrency or integrity invariant that application code cannot hold under load. Everything above
them is there to produce a good message *before* the constraint fires — but the constraint is what
makes the guarantee.
