# Roadmap — Knowledge Plane + Malloy models

**How to read this.** Work is tracked by stable codes (`EVAL-8`, `SIMP-1`, …)
that code comments and commit messages cite, so codes never get reused or
renamed. This file is the dashboard: current status, the gates, and the list of
items. **The full write-up for every item — the reasoning, the evidence, the
follow-ups — lives in [LEARNINGS.md](LEARNINGS.md)** under the same code, along
with the "Decided — do not relitigate" record and the cross-cutting lessons.
Finished items keep their full detail on purpose; it is cited constantly by
later work.

**Jump to:** [Status](#status--where-we-are) ·
[Gates](#gates-and-how-to-run-them) ·
[What live runs cost](#what-live-runs-cost) ·
[Completed items](#completed--item-index) ·
[Planned & triggered](#planned--triggered-work) ·
[LEARNINGS.md](LEARNINGS.md)

---

## Status — where we are

**`main` @ `0e95e68`, 2026-11-14.** Single branch, tree clean, gates green
(`npm test`: 123 pass). Phases 1, 2, 2b, 2d are done; Phase 2c is done except
its two trigger-gated items (SIMP-1's deletion, SIMP-6). Phase 3 is under way.

| Commit | Date | What |
|---|---|---|
| `f313db5` | 2026-09-28 | INT-7: concept links moved from `# concept` to our own `#(kp)` route |
| `383707e` | 2026-09-28 | INT-1: the KP stamped into `models/*.malloy` in place (acceptance run pending) |
| `84b65d2` | 2026-09-28 | Repo structure: `scripts/` folder; knowledge-catalog graph rendering (`kp_viz.html`) dropped |
| `dc394a8` | 2026-09-28 | `ParquetFiles/` renamed to `data/` |
| `dc43978` | 2026-09-28 | MIT license; Contoso sample-data attribution |
| `0e95e68` | 2026-10-14 | Join fix in `models/base.malloy` |

**Branch `int-1-acceptance` (2026-12-23, not yet merged).** The INT-1
acceptance run, done through `malloyyo test` (the `malloy-local` MCP server
pointed at `datasets/contoso`). Result: **partial pass** (see the INT-1 row). Also on
the branch: the `malloyyo` dataset layout (`datasets/contoso/index.malloy`,
which imports `models/*.malloy` and exports the 13 consumer-facing sources),
the build's model layer redirected there, a CLAUDE.md tightening, and a fix
to `evals/run.js` (a `--protocol` run that crashed on a dirty
`kp/agent/gap-log.md` left the scratch protocol in CLAUDE.md, because the restore was
registered only after `hideOperationalDocs()`). `npm test`: 124, 123 pass, 1
skipped (the protocol-swap wiring test skips while a log has uncommitted lines).

Earlier milestones (EVAL-5/18/19 and the OKF-6..10 review follow-ups, all
merged 2026-08-07) are in the item index below and in LEARNINGS.md.

**Experiments dropped (2026-11-14).** Two local test branches were deleted
unmerged: an INT-3b trial (`index.malloy` + local Malloyyo config) and a
Publisher trial (`publisher.json`, a `sales_overview` dashboard, an HTML data
app under `models/public/`). INT-3b starts fresh from `main`; INT-3a is
deprioritised.

### Picked up next, in order

1. ~~**INT-1 acceptance**~~ — run 2026-12-23 (branch `int-1-acceptance`),
   result recorded in INT-1's row: source + field stamps reach the agent;
   model-level `##(agent)` does not (Malloyyo has no model-level instructions
   route).
2. **Decide where the global rules go** (INT-1 follow-up): (a) append them
   to every root source's `#(agent)` (recommended: `describe_source` is where
   Malloyyo shows instructions), (b) fold them into the hand-owned `##"`
   (read on every `list_sources`, lint warns past 500 chars), or (c) ask
   Malloyyo upstream for a model-level instructions route.
3. **INT-3b + INT-6** — `datasets/contoso/index.malloy` now exists (dataset
   layout, not `models/index.malloy`); publish from `main`, and migrate the
   currency parameter to a given.
4. **INT-2** — CLAUDE.md → `kp-analysis/SKILL.md`.
5. **INT-4** only if the `#(agent)` layer proves insufficient.

**Continuously (the standing pipeline — outlives EVAL-5's closure):** every
correction filed gets an eval case in the same PR. This is what re-opens
harvesting when new questions arrive; the ~30 target is retired as a goal.

**Phase 2d is DONE (2026-08-06, branch `okf-2.0`)** — format-only OKF v0.2
adoption. See its section for the full record; §10 Attested Computation is
deferred to its own future phase, not folded into this one.

**On trigger only:** what is left of Phase 2c (SIMP-1's deletion when most cases
are tier 1, SIMP-6 when authoring cases becomes the bottleneck), Phase 3b and
Phase 4.

### Gates, and how to run them

`npm test` (123 cases, ~4s — one of them spawns the real CLI) → `npm run build`
(validation + tier-0 eval checks + write-back; must leave the tree clean) → `npm run eval:check`
(standalone form of the same tier-0 checks).

- `npm run eval -- --case <name> --runs 1 --no-stamp` — a single live case.
- `npm run eval -- --select` — only the cases the working tree could have moved
  (EVAL-12b). Refuses to run with `--live`.
- `npm run eval -- --concurrency 4` — fan out, after one serial run warms the
  prompt cache.
- `npm run eval -- --protocol <path>` — run against a different CLAUDE.md
  (SIMP-5). Swapped in and restored; results go to `evals/results/protocol/`.
- `npm run eval:correlate` — the cheap-lane validation. Costs 2x the runs of the
  cases it covers, so it rides the schedule, not PRs.
- `npm run eval:report -- --view <name>` — any view in `evals/results.malloy`
  (SIMP-2), not just the three the reporter prints by default. Ask the history a
  question here rather than writing a throwaway script.

There was NO tracked unit test before `352224d`: `porcelainPaths` was exported to
be testable and its tests were never committed, which is the EVAL-8 lesson twice
over. `npm test` is now wired into the build gate ahead of `build.js`.

### What live runs cost

**Spent so far: $36.94** (as of 2026-08; no live eval runs recorded since) — measured, not tallied:

```
npm run eval:report -- --view sweeps      # sums cost_usd over every recorded run
  sweep        51 runs   $22.32
  selftest      9 runs    $5.86
  correlation  24 runs    $4.43
  protocol      9 runs    $4.35
```

**This line used to read ~$25.55, and it was wrong by 31%** — the first
non-trivial question put to `evals/results.malloy` (SIMP-2) corrected it. The
hand-maintained tally counted the runs someone remembered to add up and missed
whole streams; the model sums the rows. A figure maintained by hand across a
dozen commits drifts, and nothing was checking it. Re-read it from the model
rather than incrementing it.

A 2-case x 3-run correlation is ~$2.50 for both lanes together.

**The cheapest useful live measurement in this repo is the tier-1 probe: 2 cases
x 3 runs at $0.53, ~64s.** It exercises the scheduling, gives a readable
`Prompt cache:` figure, seeds the ledger with fingerprinted rows, and it is what
found the EVAL-12b fan-out bug. Reach for it before a full sweep.

**A full 5-case x 3-run sweep is $8.72 / 10.2 min at `--concurrency 4`**
(2026-07-31), against $9.66 / 24.7 min serial for the comparable 2026-07-28
sweep. Concurrency buys 2.4x wall clock and is roughly cost-neutral.

**Per-run tier-1 cost depends on cache warmth, and quoting one number for it is
what produced EVAL-12c's wrong premise.** A COLD run (the first of a sweep) is
$0.12-$0.16; a WARM one is $0.025-$0.033. Sweeps are mostly warm runs, so project
a sweep at the warm price plus one cold start — not at $0.16 x N.

**Tier-2 runs are $0.41-$1.28** (measured 2026-07-31 across 13 runs; the earlier
$0.18-$0.43 came from a narrower sample and understated it —
`financial-situation-projection` alone is $0.91-$1.28 over 22-27 turns and is now
the most expensive case in the suite, ahead of `refusal-ungoverned`). Tier 2 does
not warm the way tier 1 does, since a growing session always has new context to
write: **every tier-2 run in that sweep wrote cache; only the tier-1 runs did
not.** Read the `Prompt cache:` headline with that in mind — on a tier-2-heavy
sweep it reports intra-session reads and says almost nothing about cross-run
warming.

### Where the phases stand

Phase 1 → DONE. Phase 2 (the eval loop) → DONE and running.

Within Phase 2b: EVAL-7 and EVAL-8 → DONE (the signal-distorting pair;
measurements from here on are trustworthy). EVAL-9 and EVAL-10 → DONE
(soundness: no more passing on a number found anywhere, no more cases that
cannot fail). AGT-3 → DONE. EVAL-11 → DONE, by case conversion. EVAL-13 → 3 of
3; the third was folded into SIMP-2 and closed with it, by deleting the file
that held the bug. **Phase 2b is CLOSED** — EVAL-12b was the last item in it.

**Both new cases are validated** — evidence:
`evals/results/2026-07-29T11-08-29Z.jsonl`. They ran end-to-end through an agent,
3/3 unanimous each, $1.85 for the six runs. `aov-synonym` scored exact, exact,
subset over 9-12 turns and 3-4 Malloy calls — the trajectory varies run to run,
which is precisely the variance the regex ladder used to arbitrate, and method
grading absorbs it. `refusal-routing-decision` made 0 Malloy calls on all three
runs at 6-8 turns and ~$0.22, inside its `max_malloy_calls: 0` budget. Nothing in
the suite now asserts behaviour nobody has observed.

**The correlation check is ESTABLISHED as of 2026-07-30**, so the first condition
on SIMP-1 is met — see EVAL-12d for exactly how narrow that licence is, and
EVAL-14 for the harness bug the check found on its first real run.


---

## Completed — item index

Full write-ups (reasoning, evidence, follow-ups) for every code below live in
**[LEARNINGS.md](LEARNINGS.md)**. Codes are stable and are cited by commits and
code comments; the index here is the roll-call, the detail is in LEARNINGS.

### Phase 1 — Foundations · DONE
| Code | Item | Status |
|---|---|---|
| GOV-1 | Governance profile (frontmatter) for CLAUDE.md | DONE |
| GOV-2 | Global/local concept tiers + promotion path | DONE |
| AGT-1 | Provenance footer (answer receipt) | DONE |
| AGT-2 | "Don't bail early" rebuttals in CLAUDE.md | DONE |
| OPS-1 | CI workflow (build gate on every PR/push) | DONE |
| OPS-2 | Steward onboarding + README refresh | DONE |

### Phase 2 — The eval runner · DONE
| Code | Item | Status |
|---|---|---|
| EVAL-1 | Eval runner (headless, N=3 quorum, multi-kind grading) | DONE |
| EVAL-2 | Anchored ground truth (gold_query vs agent query) | DONE |
| EVAL-3 | Results as telemetry (JSONL rows) | DONE |
| EVAL-4 | Fixture data for CI (committed parquets) | DONE |
| EVAL-5 | Seed from real usage (9 cases harvested) | CLOSED 2026-08-07 |
| EVAL-6 | Semantic identity hash | DONE |
| EVAL-15 | Selftest `--protocol` backup-file leak | DONE |
| EVAL-16 | Stripped control didn't hide operational docs | DONE |
| EVAL-17 | Receipt detection (markdown + cross-turn) | DONE |
| EVAL-18 | Case files moved out of `kp/` (answer-key leak) | DONE 2026-08-07 |
| EVAL-19 | `query_shape` descends into nested results | DONE 2026-08-07 |
| — | Also shipped: `eval:gold`/`eval:check`, `eval:selftest`, committed-vs-explored grading | DONE |

### Phase 2b — Fixes from the first sweep review · DONE
| Code | Item | Status |
|---|---|---|
| EVAL-7 | `must_not_contain` scope (false positive) | DONE |
| EVAL-8 | `last_validated` stamping poisoned identity | DONE |
| EVAL-9 | `subset` verdict unsound (row + column) | DONE |
| EVAL-10 | `analysis` cases can be vacuous | DONE |
| AGT-3 | Cheap refusal (protocol fix from telemetry) | DONE |
| EVAL-11 | Numeric extraction fragility | DONE |
| EVAL-12 | Make suite cheap enough per PR (four levers) | DONE |
| EVAL-12a | Tier 1, the cheap lane | DONE |
| EVAL-12b | Impact selection + concurrency | DONE |
| EVAL-12c | Prompt caching across runs | DONE |
| EVAL-12d | The correlation check | DONE |
| EVAL-14 | Transport failures are not verdicts | DONE |
| EVAL-13 | Minor harness fixes | DONE |

### Phase 2c — Simplification
| Code | Item | Status |
|---|---|---|
| SIMP-1 | Decision-grading deletes the trajectory layer | SHIPPED as a lane; deletion trigger-gated |
| SIMP-2 | Report in Malloy, not JavaScript | DONE |
| SIMP-3 | One shared Malloy lib | DONE |
| SIMP-4 | Tier-0 checks fold into `build.js` | DONE |
| SIMP-5 | `selftest` becomes a flag, not a file | DONE |
| SIMP-6 | Snapshot + diff instead of authored assertions | OPEN (trigger-gated) |

### Phase 2d — OKF spec upgrade · DONE
| Code | Item | Status |
|---|---|---|
| OKF-1 | Pin the OKF version | DONE |
| OKF-2 | Read spec, diff against bundle | DONE |
| OKF-3 | Migrate the bundle | DONE |
| OKF-4 | Update writers and validators | DONE |
| OKF-5 | Re-validate, prove nothing moved | DONE |
| OKF-6 | Unit-test the governance predicate | DONE |
| OKF-7 | Python round-trip uses real YAML | DONE |
| OKF-8 | One shared slugify per language | DONE |
| OKF-9 | Lossy status-mapping guard | ALREADY CLOSED |
| OKF-10 | Excel round-trip byte-identical (CRLF/LF) | DONE |

---

## Planned & triggered work

*Forward-looking items. Detailed design notes for the triggered items are in [LEARNINGS.md](LEARNINGS.md).*

---

## Phase 3 — Server adoption

*Decided 2026-09-28: **Malloyyo** is the target runtime (logins/OAuth for a
non-technical user in claude.ai, query log, dashboards stay Malloy). Publisher
stays usable for local dev — the stamper emits for both, so the models remain
runtime-neutral.*

**Annotation routes (verified 2026-09-28).** Malloy reserves punctuation routes
and leaves bracketed routes to apps. `#"` is Malloy's own description route
(markdown) — Malloyyo promotes it to `description`. `#(agent)` is Malloyyo's
agent route — promoted to `instructions` at source and field level, both
shown by `describe_source`; only `#"` descriptions (model `##"`, source `#"`)
ride `list_sources`. **Corrected 2026-12-23 by the INT-1 acceptance run:** this
note originally claimed a model-level `##(agent)` route riding `list_sources`.
Malloyyo has none (`yo_help develop/documenting-models` lists every route it
reads), so a model-level `##(agent)` is silently dropped. `#(doc)` is Publisher's app
route, read by `get_context`. Malloyyo declined a file-based guidance channel
(malloyyo#91) as redundant with `#(agent)`, so annotations *are* the delivery
path for the KP. Our `# concept` sits on the empty route, which belongs to the
renderer → move it to our own route (INT-7).

| Code | Item | Effort | Detail |
|---|---|---|---|
| INT-7 | `# concept` → `#(kp)` route — **DONE `f313db5`** | 0.5 day | Migrate `# concept = "kp:X"` (and `# is_about_role`) to `#(kp) concept="kp:X"`, off the renderer's empty route. `build.js`/`malloy-lib` read the `kp` route. One-time migration of `models/`; CLAUDE.md + BOOT-2 templates updated. Do first — INT-1 keys on it. |
| INT-1 | KP stamper, in place — **DONE `383707e`**; **acceptance: partial pass (2026-12-23, branch `int-1-acceptance`)** | 1 day | **Acceptance result** (`malloyyo test` via the `malloy-local` MCP server, `-C datasets/contoso`, no `kp/`): ✔ source `#"` → description and `#(agent)` → instructions (domain, steward, preferred source); ✔ field `#"` → description on governed fields; ✔ governed queries compile and run (`sales_order` total_sales / margin_percent / order_count by year). ✘ **model-level `##(agent)` never reaches the agent**: Malloyyo surfaces only `##"` at model level. The build now stamps the rules into `datasets/<name>/index.malloy` (only that block; its `##"` and `export` list are hand-owned, and `##"` is no longer treated as generated), but they stay invisible until the delivery decision ("Picked up next" #2). ⚠ `Not governed: exploratory only` **not exercisable**: the current models have no unlinked measure (the one unlinked field the build reports, `list_price_margin`, is a dimension), so this stamp is still only verified by unit test and the earlier scratch-file check. Side findings: instructions name `base.sales_order`, but consumers see `sales_order`; `kp:LineRevenue` ("Gross revenue") vs `kp:TotalSales` ("after line discounts") wording clash, gap-logged for the global steward. **Original design:** | `build.js` (via `kp-stamp.js`) stamps the KP **into `models/*.malloy` in place**. **Say each thing once, at the highest level where it is true.** **Model** `##(agent)` — ~3 sentences of global rules + `max_date`; **only in `index.malloy`** (verified: `##` does not survive `import`, and `index.malloy` is what Malloyyo publishes — until INT-3b adds it, the build warns). **Source** `#"` definition + `#(agent)` domain/steward/preferred source — **root sources only** (verified: `extend` inherits source annotations, so a same-concept child already carries them; 7 of 15 sources, 69 words). **Field** `#"` = the KP definition, verbatim; `#(agent)` only when field-specific (draft, membership rule, roles), and `Not governed: exploratory only` on every **measure** with no `#(kp)` link (found from the compiled model) — so a silent measure means governed, which is what the model rule says. **No `[kp]` marker — ownership by position:** every `#"`/`#(agent)` on a `#(kp)`-linked item (and the model layer of `index.malloy`) is generated; hand-written ones are allowed only elsewhere. **`#(doc)` (Publisher) behind a flag:** `STAMP_TARGETS=malloyyo,publisher`; default Malloyyo only. **Drift gate:** `npm run build:check` (read-only; fails on a stale or hand-edited stamp) runs as the git pre-commit hook (CI catches the same drift via `build` + its clean-tree check) (`.githooks/`, enabled by `npm install`). A KP definition change therefore shows up in the `.malloy` diff of the same PR. Result: 71 stamp lines (the `[kp]`-marked first draft had 226); a governed measure carries one `#"` line. **Limit:** without a marker, a hand edit and a stale stamp look the same — `build` overwrites both, `build:check` fails on both. **Acceptance still open:** `malloyyo test` (sees only the model, no `kp/`) — the CLI was not available; verified instead via Malloy's Annotations API on a scratch `index.malloy` (governed / draft / unlinked measure each read back as intended). Open check: whether Publisher also reads `#"`; if yes, drop the `#(doc)` emitter. Considered and rejected: a generated `dist/models/` copy — two copies, extra build step before serving, no direct GitHub-webhook publish from `main`. |
| INT-3b | Malloyyo wiring | 1-2 days | `index.malloy` in `models/`; publish straight from `main` (`malloyyo publish` or GitHub webhook) — stamps are committed, so what's in git is what's served; `node build.js` as the pre-publish / CI gate; define views for canonical questions (restricted-mode surface enforces "no invented joins" structurally). Dashboards in `models/dashboards/**` (CLAUDE.md exception: import-only, no new measures). |
| INT-6 | Currency param → given | 0.5 day | Migrate `order_line_in_context(reporting_currency::string)` to `given: REPORTING_CURRENCY :: string is "USD"` — session-scoped by nature ("one value everywhere", per the givens doc's own criterion), removes instantiation syntax from the agent's world, aligns with Malloyyo's direction, valid on any runtime. Rule: every analysis-facing given carries a default (satisfiability). Do together with INT-3b. |
| INT-2 | CLAUDE.md → skill | 0.5 day | Reshape as `kp-analysis/SKILL.md` (also completes GOV-1). Now scoped to Claude Code / full-KP sessions; the condensed rules for MCP-only clients come from INT-1's `##(agent)`, generated from the same source so the two cannot drift. |
| INT-4 | claude.ai full-routing mode | 0.5 day | **Fallback only**, if INT-1's `#(agent)` layer proves insufficient in `malloyyo test`: Project knowledge = `kp/index.md` + INT-2 skill; logs read-only there, or add GitHub MCP so log appends become commits. |
| INT-5 | Two-sided receipts | doc only | Server query logs (Malloy that ran — Malloyyo's query log) + question-log (question, concepts, method) = full provenance. Document the pairing; no new code. |
| INT-3a | Publisher wiring | 1-2 days | **Deprioritised** (a local trial was dropped 2026-11-14; Malloyyo is the target). **Optional** (local dev / HTML data apps only). `publisher.json`; `location: ./models` (unchanged); map `allowed_roles` → `internal:`/`private:`/required filters (or GOV-3 givens) + build check (declared vs enforced). |

**Order:** ~~INT-7~~ → ~~INT-1~~ → ~~`malloyyo test`~~ (partial pass) → global-rules delivery decision → INT-3b + INT-6 → INT-2 → (INT-4 only if needed).

---

## Phase 3b — Bootstrap a new domain

*Agent-authored, human-ratified.*

| Code | Item | Effort | Detail |
|---|---|---|---|
| BOOT-1 | Conceptual doc → draft KP | 0.5 day | Skill/prompt: given a human-authored conceptual model (concepts, definitions, relationships) in any text form, emit an OKF bundle — files, frontmatter, folder tier, relationships, kebab URIs, from `_templates/`. Everything lands `status: draft` (only `approved` reaches the governed surface). Agent MUST output a confidence table flagging every definition where it filled a gap the source left open. Transcription, not invention. |
| BOOT-2 | KP + schema → Malloy scaffold | 2-4 days | From the bundle: entities → source stubs, `of:` → dimension placement, relationships → join stubs, measures → stubs — all pre-annotated with `# concept` (the annotation discipline is the forgettable part; generate it). Then, given the physical schema, the agent proposes bindings and measure expressions. Compile + cardinality probes (`join_one` vs `join_many`) + gold numbers verify the proposal. |
| BOOT-3 | Human ratification gate | process | What stays human: grain decisions, in-context source design, currency mechanics, choosing the authoritative table among candidates, and all approval. Agent authors both artifacts; agent approves neither (see LLM boundary). Draft → governed is steward review + gold-number verification, measured in days — that is the feature, not the bottleneck. |
| BOOT-4 | Bootstrap from reviewed dashboards | 2-3 days | Where a reviewed dashboard exists, reverse-engineer it: KPIs → measures, filters → defined classes, and its numbers are free gold answers for EVAL-1. Rank source queries by trust (dashboard-backed > one-off exploratory). Best entry point for a new enterprise domain with no modeling practice. |

---

## Phase 4 — Optional / triggered

*Not scheduled.*

| Code | Item | Trigger |
|---|---|---|
| HIER-1 | New structure in knowledge plane to handle hierarchies + aggregation logic for some measures | a domain with a semi-additive measure, or a hierarchy with contested level names / multiple ladders over the same leaves (not Contoso) |
| OPT-1 | Adversarial review step — a reviewer sub-agent challenges final answers (Anthropic: +6% accuracy, +32% tokens, +72% latency) | evals plateau below target |
| OPT-2 | Standalone visualizer — self-contained `make_viz`, no knowledge-catalog clone; can style declared vs derived edges, statuses. (The knowledge-catalog rendering was removed in `84b65d2`; this would start from scratch.) | graph becomes a regular business-review artifact |
| OPT-3 | Hierarchical bundle walk replaces read-whole routing table | routing table outgrows a single read (~hundreds of concepts) |
| OPT-4 | Coverage-warning tuning — flag only derived fields, not raw columns | already identified; fold into next `build.js` touch |
| OPT-6 | Excel authoring surface — REVIVED (v10) | Real steward pushback on editing markdown. `excel_to_okf.py` (archived, v5/v6) still works and preserves write-backs. **Hard rule if revived:** Excel becomes the SOLE write path for the frontmatter fields it owns — no mixed hand-editing, or the two paths silently fight. (0.5 day) |

**Detailed design notes** for the triggered items — HIER-1 (dimensional
hierarchies and measure roll-up), OPT-5 (change classification + impact
detection), GOV-3 (RLAC via inline givens), and GOV-4 (per-user context
personalization) — live in
**[LEARNINGS.md](LEARNINGS.md#planned--triggered--detailed-design-notes)**.
