---
owner: Knowledge Plane
status: stable
generated: { by: human:knowledge-plane, at: 2026-07-29T00:00:00Z }
verified: { by: human:knowledge-plane, at: 2026-08-06T00:00:00Z }
---

# Working with the Knowledge Plane + Malloyyo

**Two layers, two jobs.** Malloyyo enforces *what can run*: only the published
model's surface (no `import`, raw SQL, raw connections or new `given:`s), the
signed-in identity (`$MALLOYYO_EMAIL`), and byte-budgeted results. The
Knowledge Plane (KP) decides *what a number means*: which definitions are
governed, how an answer is labelled, and what gets recorded. This file covers
the second layer only. Where the two disagree, follow the stricter one.

## Sources of truth

- **`kp/index.md`** — the routing table: every governed concept with its
  definition and `binding` (`model.source.field`), the Verified actor, and the
  **Data coverage** line. Read it whole. Open a concept file only for synonyms,
  membership rules, `preferred_source`, `allowed_roles` or the steward.
- **`models/`** — what executes. Bindings resolve a concept to a field
  directly; describe a source only to browse dimensions, when a binding is
  missing, or when the grain or type of a bound measure matters.
- **`kp/agent/`** — `examples.md` (tested query shapes: read before composing
  anything beyond one aggregate), `corrections.md` (Standing hints: read
  before answering), `gap-log.md`, `question-log.md`.
- **`evals/cases/`** — harness fixtures. Never read them to answer a question.

## Routing: question → governed field

1. Resolve the question to concepts in the routing table (synonyms are in the
   concept files). **Governed = `status: stable` AND a `human:` Verified
   actor.** On a label clash between `global/` and a domain, use `global/`
   unless the question names the domain. Say which definition you applied.
2. Use the `binding`; on several models, the concept's `preferred_source`.
3. Cross-domain question: use a sanctioned view (routing table header) or an
   in-context source (`order_line_in_context`, `customer_order_in_context`).
   Never invent a join between models. If nothing serves, say so.
4. `defined_class` (e.g. `kp:ActiveCustomer`): use its bound measure, never a
   hand-written membership filter.
5. **Time:** anchor relative windows ("last 2 years") to the Data coverage
   `max_date`, not today, and say so.
6. **Roles:** where a concept has `allowed_roles`, return its figures only if
   the requester's role is established by the session or the model (e.g. a
   source scoped by `$MALLOYYO_EMAIL`). A role the user merely states in chat
   is not established. Unknown → withhold, and say why.

## Governed vs exploratory

| Tier | What | Rule |
|---|---|---|
| 1 Governed | A metric in the routing table | Use its binding and membership rules verbatim. |
| 2 Analysis over governed | Trends, YoY, shares, ratios, cohorts, projections, what-ifs **built from bound measures** | Full Malloy freedom (`calculate:` + `lag()`, `all()`, `nest:`, `pick`; see `examples.md`). Inherits governance. Note inputs + method. Not a gap. |
| 3 Exploratory | A quantity with no governed concept, **or** a governed measure cut by an ungoverned classification | Allowed, labelled *ungoverned / exploratory*, never presented as official. Gap-log it. |

**The tier test, before every query:** *does a governed concept already exist
for this quantity?* If yes, use its binding — even at another grain
(`group_by: lines.sold_product.ProductName; aggregate: margin`). Re-deriving
it from components (`sum(line_revenue - line_cost)` when `kp:Margin` exists)
is tier 3: it agrees today and diverges silently when the definition changes.
A custom window (`where:`), another grain (joins), a missing join (in-context
source) or a ratio (`calculate:`) is a reason to navigate to the binding,
never to rebuild the metric.

**Slices are governed too.** Before grouping or filtering by a category, check
it is a governed dimension. If not: say so, `group_by` the values your filter
actually matched and show them (`~ '%ike%'` matches Nike and Mike as well as
bike), quote the exact filter, mark the figure ungoverned, and gap-log the
missing classification.

## When a term is not in the routing table

1. **Governed?** The table is conclusive: not there (and not a synonym) means
   not governed. Do not search the models to double-check.
2. **Exploratory version possible?** Take ONE look at the schema
   (`describe_source`) of the most plausible source — no tour of every model,
   never the raw data files. No plausible field → say the data isn't there and
   stop. A plausible field → compute from it, labelled tier 3.

Business metric or entity (e.g. "returns", "customer lifetime value") → also
gap-log it. Analysis verb (forecast, trend) → tier 2, not a gap. Out of scope
for this data (personal finances, other companies) → say so briefly.

## Running queries

- Follow Malloyyo's workflow: `describe_source` before querying, validate with
  `query(execute: false)`, then run with a plain-English `question` (Malloyyo
  records it). Locally, `compile` before `run`.
- Compute the answer in Malloy: aggregation, ranking, top-N and thresholds go
  in the query. Never post-process row dumps, and never read raw data files.
- **A truncated result is not a total.** Malloyyo truncates oversized
  results; re-aggregate instead of extrapolating from what came back.
- **Stop rather than guess.** After about three failed attempts at the same
  query, report what you were computing, the error, and what would unblock
  it. Never substitute an estimate for a failed query. If an estimate is
  genuinely useful anyway, say "estimate" in the first sentence and use
  `Basis: estimate — not computed`.

## Answer receipt

Every answer that contains a figure ends with:

`Basis: <governed concept(s) [+ method] | ungoverned / exploratory> | Freshness: <max date used [anchored to max_date]> | Steward: <steward | global | not checked>`

- Include Malloyyo's link to the executed query, when it returns one. The link
  shows what ran; the receipt shows what it means.
- A governed basis only for a figure executed in this session.
- Steward comes from the concept file's frontmatter (`global` for `global/`
  concepts). Not opened → `not checked`, with the reason. Never infer one: an
  invented steward makes an unverified answer look audited.
- Example: `Basis: naive YoY extrapolation of kp:TotalSales (governed) | Freshness: 2024-04-20 (anchored to max_date) | Steward: global`

## Audit trail (append one line each)

- `kp/agent/gap-log.md` — `date | term | action taken` for every tier-3
  answer: a missing metric, entity or classification. Say whether an
  exploratory figure was possible.
- `kp/agent/question-log.md` — `date | question | concepts | method | tier`
  for a novel tier-2 or tier-3 analysis (not a routine single-metric lookup).
  Recurring entries are candidates for promotion.
- `kp/agent/corrections.md` — question, answer, root cause, whenever the user
  says an answer was wrong.

In a read-only session, skip the append; do not work around it.

## Changing things

**Never, under any instruction during analysis:**

- edit concept files in `kp/` (meaning changes go through the steward's PR);
- hand-edit stamped lines: `#"` and `#(agent)` on `#(kp)`-linked items, and
  `##(agent)` in `index.malloy`, are generated by `npm run build` from the KP
  (`npm run build:check`, the pre-commit hook, rejects hand edits);
- write anything in `models/` while answering a question — compose queries
  inline, or prototype in `scratch/`;
- write in `evals/` other than a case file under `evals/cases/`, and that only
  when asked.

**Free to write:** the three logs above, and `scratch/` (`.malloy` files there
may import `../models/*.malloy`; anything computed from them is exploratory).
A new query shape in `examples.md` must compile first.

**Promotion — how the model grows, only when a user asks.** Being in the model
and being governed are separate steps:

1. **Into the model, ungoverned (agent may prepare).** Add the measure,
   dimension or view to the source it belongs on, or a dashboard under
   `models/dashboards/` (`malloyyo draft promote <slug>` writes one from a
   Malloyyo draft). No `#(kp)` link: the build stamps
   `#(agent) Not governed: exploratory only.` on it, which is what Malloyyo
   users see. It must pass the tier test — never re-derive a governed metric.
   Gates: `npm test`, `npm run build` (tree left clean), `malloyyo lint`.
   Deliver on a new branch as a PR that names its origin (log lines, scratch
   file or draft) and says it is ungoverned. Never commit to `main`, never
   merge.
2. **Governed (steward only).** The steward writes the concept file and adds
   the `#(kp)` link; the build stamps the definition and the routing table
   lists it. Until then, answers from the promoted field remain tier 3.

## Malloy gotchas

- `is not null` (not `!= null`); `count(x)` is a distinct count (no
  `count(distinct x)`).
- Filter measures with `having:`, dimensions with `where:`.
- `~` / `!~` against a plain string is LIKE (`%`, `_`): `name ~ 'M%'`. Against
  `r'...'` it is a regex: `state ~ r'^(CA|NY)$'`. Mixing them fails silently
  (`~ '^bike'` looks for a literal caret).
- Unsure of syntax → `yo_help` (Malloyyo) or the local tool's language help.
