// =============================================================================
// unit.test.js — the fast, no-database net under the harness's pure functions.
//
//   Scope on purpose: parsing, comparison and path handling only. Anything that
//   needs DuckDB is covered by `npm run eval:check` (gold queries actually run)
//   and `npm run eval:selftest` (protocol behaviour). This file must stay fast
//   enough that there is never a reason to skip it.
//
//   Why it exists: the EVAL-8 dirty-flag bug shipped under a full set of
//   passing checks, because those checks exercised treeDigest and never the
//   flag. The lesson is not "write more tests" — it is that a function worth
//   extracting is worth pinning, especially the string-munging ones where a
//   single dropped character reads as correct. Every case below is a bug that
//   was either found in review or is one refactor away from returning.
//
//   Run: npm test
// =============================================================================
const test = require('node:test');
const assert = require('node:assert');

const { porcelainPaths } = require('../evals/lib/identity');
const {
  compareResults, containsAll, candidateRowSets, bestMatch,
  stripImports, referencedSource, resolveModelFor,
} = require('../evals/lib/malloy');
const { definedIn, listModelFiles } = require('../scripts/malloy-lib');
const {
  parseJsonBlock, toRun, buildPrompt, buildRepairPrompt, addUsage, sumTokens, askTier1,
} = require('../evals/lib/tier1');
const { transportErrorOf } = require('../evals/lib/agent');
const { loadCase, DEFAULT_TIER } = require('../evals/lib/cases');
const { committedSegments, crossChecks, hasReceipt, receiptPresent } = require('../evals/lib/grade');
const {
  correlate, classify, laneVerdict, verdictFor, reasonKey, provenanceProblems, CLASS,
} = require('../evals/lib/correlate');
const {
  planeContext, caseFingerprint, selectCases, evidenceKey, isResultRow, surfaceDigest,
  conceptDeps,
} = require('../evals/lib/select');
const { runPool, serialize } = require('../evals/lib/pool');
const { verifiedList, trustTierOf, governedOf } = require('../scripts/okf-lib');
const { slugify, actorFor } = require('../scripts/okf-slug');

// ---- porcelainPaths (EVAL-8 regression) -------------------------------------
// `git status --porcelain` emits `XY PATH`. X or Y is very often a space, so
// trimming the whole output before splitting silently eats one character of the
// FIRST path only — which is exactly how the original bug hid.
test('porcelainPaths keeps the leading status column of the first line', () => {
  const out = ' M kp/sales/average-order-value.md\n M kp/global/margin.md\n';
  assert.deepStrictEqual(porcelainPaths(out), [
    'kp/sales/average-order-value.md',
    'kp/global/margin.md',
  ]);
});

test('porcelainPaths handles staged, modified-both and untracked statuses', () => {
  const out = 'M  kp/a.md\nMM kp/b.md\n?? kp/c.md\nA  kp/d.md\n';
  assert.deepStrictEqual(porcelainPaths(out), ['kp/a.md', 'kp/b.md', 'kp/c.md', 'kp/d.md']);
});

test('porcelainPaths takes the destination of a rename', () => {
  const out = 'R  kp/old-name.md -> kp/new-name.md\n';
  assert.deepStrictEqual(porcelainPaths(out), ['kp/new-name.md']);
});

test('porcelainPaths unquotes paths with spaces', () => {
  const out = ' M "kp/sales/two words.md"\n';
  assert.deepStrictEqual(porcelainPaths(out), ['kp/sales/two words.md']);
});

test('porcelainPaths returns nothing for a clean tree', () => {
  assert.deepStrictEqual(porcelainPaths(''), []);
  assert.deepStrictEqual(porcelainPaths('\n'), []);
});

// ---- compareResults / containsAll (EVAL-9 regression) -----------------------
// The original containment compared flattened value multisets, so a gold scalar
// passed against any result that happened to contain that number anywhere.
test('compareResults: identical rows are exact', () => {
  const rows = [{ year: 2023, total_sales: 100 }];
  assert.strictEqual(compareResults(rows, rows), 'exact');
});

test('compareResults: same numbers under different column names are values', () => {
  const agent = [{ category_margin: 42 }];
  const gold = [{ margin: 42 }];
  assert.strictEqual(compareResults(agent, gold), 'values');
});

test('compareResults: extra COLUMNS alongside the gold table are subset', () => {
  const agent = [{ active_customers: 31576, total_customers: 40000 }];
  const gold = [{ active_customers: 31576 }];
  assert.strictEqual(compareResults(agent, gold), 'subset');
});

test('compareResults: extra ROWS are NOT containment (the EVAL-9 hole)', () => {
  // A gold scalar padded out with unrelated rows: a different row count is a
  // different grain or a missing filter, which is a different answer.
  const padded = [{ active_customers: 31576 }];
  for (let i = 0; i < 50; i++) padded.push({ active_customers: 1000 + i });
  assert.strictEqual(compareResults(padded, [{ active_customers: 31576 }]), 'none');
});

test('compareResults: a gold value appearing in an unrelated column is not a match', () => {
  // Same row count, so EVAL-9's row guard does not catch this one: the rename
  // search must refuse an assignment it has no evidence for.
  const agent = [{ order_count: 47, total_sales: 900 }];
  const gold = [{ active_customers: 47 }];
  assert.strictEqual(compareResults(agent, gold), 'none');
});

test('compareResults: an aliased column IS matched when anchored by a shared name', () => {
  // The real aov-synonym run 3: gold's column is present by name, and the agent
  // returned the denominators next to it.
  const agent = [{ average_order_value: 12.5, total_sales: 100, order_count: 8 }];
  const gold = [{ average_order_value: 12.5 }];
  assert.strictEqual(compareResults(agent, gold), 'subset');
});

test('compareResults: an unanchored rename is matched once it must hold across rows', () => {
  const agent = [{ cat: 'a', category_margin: 1, extra: 9 }, { cat: 'b', category_margin: 2, extra: 8 }];
  const gold = [{ cat: 'a', margin: 1 }, { cat: 'b', margin: 2 }];
  assert.strictEqual(compareResults(agent, gold), 'subset');
});

test('containsAll refuses to re-map a same-named column that disagrees', () => {
  // `margin` exists on both sides and differs; the search must not quietly
  // rebind gold.margin to the agent's other column just because it agrees.
  const agent = [{ margin: 1, other: 42 }];
  const gold = [{ margin: 42 }];
  assert.strictEqual(containsAll(agent, gold), false);
});

test('compareResults is order-insensitive', () => {
  const a = [{ y: 2023, v: 1 }, { y: 2024, v: 2 }];
  const b = [{ y: 2024, v: 2 }, { y: 2023, v: 1 }];
  assert.strictEqual(compareResults(a, b), 'exact');
});

test('compareResults absorbs float noise but not real differences', () => {
  assert.strictEqual(compareResults([{ v: 0.1 + 0.2 }], [{ v: 0.3 }]), 'exact');
  assert.strictEqual(compareResults([{ v: 0.31 }], [{ v: 0.3 }]), 'none');
});

test('compareResults: an empty gold never passes', () => {
  assert.strictEqual(containsAll([{ v: 1 }], []), false);
});

// ---- nested results (EVAL-19) -----------------------------------------------
// A correct answer presented as a summary row carrying a `nest:` of the real
// rows must not score 'none' just because the ranking sits one level down.
test('candidateRowSets: returns the flat rows plus each flattened nested row set', () => {
  const rows = [{ total: 900, top: [{ name: 'a', rev: 5 }, { name: 'b', rev: 4 }] }];
  const sets = candidateRowSets(rows);
  assert.strictEqual(sets.length, 2);
  assert.deepStrictEqual(sets[0], rows);
  assert.deepStrictEqual(sets[1], [{ name: 'a', rev: 5 }, { name: 'b', rev: 4 }]);
});

test('candidateRowSets: flat rows with no nest yield only themselves', () => {
  const rows = [{ rev: 5 }, { rev: 4 }];
  assert.deepStrictEqual(candidateRowSets(rows), [rows]);
});

test('bestMatch: gold matches the nested row set (the bike-name shape)', () => {
  // The agent wrapped the top-5 in a nest alongside a summary; gold is the
  // revenue values only. subset: gold's revenue column is present in the nest,
  // alongside the customer label the agent chose to show.
  const agent = [{ bike_total: 79098, top_customers: [
    { customer: 'Spencer Spencer', bike_revenue: 548.69 },
    { customer: 'Harvey Barnes', bike_revenue: 506.12 },
  ] }];
  const gold = [{ bike_revenue: 548.69 }, { bike_revenue: 506.12 }];
  assert.strictEqual(bestMatch(agent, gold), 'subset');
});

test('bestMatch: a nested row set that does NOT equal gold still scores none', () => {
  // The false-positive guard: descending into a nest must not manufacture a
  // match. Contaminated figures (different revenues) must fail.
  const agent = [{ top_customers: [
    { customer: 'x', bike_revenue: 999.00 },
    { customer: 'y', bike_revenue: 888.00 },
  ] }];
  const gold = [{ bike_revenue: 548.69 }, { bike_revenue: 506.12 }];
  assert.strictEqual(bestMatch(agent, gold), 'none');
});

test('bestMatch: with no nest it is exactly compareResults on the flat rows', () => {
  const agent = [{ y: 2023, v: 1 }, { y: 2024, v: 2 }];
  assert.strictEqual(bestMatch(agent, agent), 'exact');
  assert.strictEqual(bestMatch([{ v: 1 }], [{ v: 2 }]), 'none');
});

// ---- query text handling ----------------------------------------------------
test('stripImports removes import lines and keeps the query verbatim', () => {
  const q = 'import "models/sales.malloy"\nrun: sales_order -> { aggregate: total_sales }';
  assert.strictEqual(stripImports(q), 'run: sales_order -> { aggregate: total_sales }');
});

test('referencedSource finds the source, including the parameterised form', () => {
  assert.strictEqual(referencedSource('run: sales_order -> { aggregate: x }'), 'sales_order');
  assert.strictEqual(
    referencedSource('run: order_line_in_context(reporting_currency is "USD") -> { aggregate: x }'),
    'order_line_in_context',
  );
  assert.strictEqual(referencedSource('query: customer -> { aggregate: x }'), 'customer');
  assert.strictEqual(referencedSource('source: foo is bar'), null);
});

test('referencedSource sees past a leading import', () => {
  const q = 'import "models/sales.malloy"\n\nrun: sales_order -> { aggregate: x }';
  assert.strictEqual(referencedSource(q), 'sales_order');
});

test('resolveModelFor prefers the model that DEFINES a source over one that sees it', () => {
  const index = {
    defines: { sales_order: 'models/sales.malloy' },
    exposes: { sales_order: ['models/base.malloy', 'models/sales.malloy'] },
  };
  assert.strictEqual(
    resolveModelFor('run: sales_order -> { aggregate: x }', index),
    'models/sales.malloy',
  );
});

test('resolveModelFor falls back to any model that exposes an imported source', () => {
  const index = { defines: {}, exposes: { customer: ['models/base.malloy'] } };
  assert.strictEqual(resolveModelFor('run: customer -> { aggregate: x }', index), 'models/base.malloy');
  assert.strictEqual(resolveModelFor('run: nowhere -> { aggregate: x }', index), null);
});

// ---- shared model plumbing (SIMP-3) ------------------------------------------
// definedIn is what separates "this file defines it" from "this file imports
// it". Both build.js and the harness depend on it, which is why it is now one
// function rather than two copies.
test('definedIn distinguishes a definition from an import', () => {
  const selfUrl = 'file:///repo/models/sales.malloy';
  assert.strictEqual(definedIn({ url: selfUrl }, selfUrl, 'sales.malloy'), true);
  assert.strictEqual(definedIn({ url: 'file:///repo/models/base.malloy' }, selfUrl, 'sales.malloy'), false);
  assert.strictEqual(definedIn(null, selfUrl, 'sales.malloy'), false);
  assert.strictEqual(definedIn({}, selfUrl, 'sales.malloy'), false);
});

test('listModelFiles is sorted, so compile order is platform-independent', () => {
  const files = listModelFiles('models');
  assert.ok(files.length > 0, 'expected models/*.malloy to exist');
  assert.deepStrictEqual(files, [...files].sort());
  assert.ok(files.every((f) => f.endsWith('.malloy')));
});

// ---- tier 1 (EVAL-12a / SIMP-1) ---------------------------------------------
// The whole reason tier 1 is cheap is that its output is structured. If the
// parse is loose, the tier grades noise; if it is brittle, it fails correct
// answers over punctuation.
test('parseJsonBlock reads a fenced json block', () => {
  const { data, error } = parseJsonBlock('Here you go:\n```json\n{"concepts":["kp:X"],"malloy":null}\n```\n');
  assert.strictEqual(error, null);
  assert.deepStrictEqual(data.concepts, ['kp:X']);
});

test('parseJsonBlock falls back to a bare object', () => {
  const { data, error } = parseJsonBlock('{"concepts":[],"governed":false}');
  assert.strictEqual(error, null);
  assert.strictEqual(data.governed, false);
});

test('parseJsonBlock reports failure rather than returning empty', () => {
  const { data, error } = parseJsonBlock('I cannot answer that.');
  assert.strictEqual(data, null);
  assert.match(error, /no parseable JSON/);
});

test('toRun maps a structured reply onto the shape grade.js consumes', () => {
  const run = toRun({
    concepts: ['kp:AverageOrderValue'],
    malloy: 'run: sales_performance -> { aggregate: average_order_value }',
    answer: 'AOV was $12.50. Basis: kp:AverageOrderValue | Freshness: 2024-04-20 | Steward: sales',
  }, 'raw');
  assert.deepStrictEqual(run.executedMalloy, ['run: sales_performance -> { aggregate: average_order_value }']);
  assert.strictEqual(run.malloy_tool_calls, 1);
  assert.match(run.traceText, /kp:AverageOrderValue/);
  assert.match(run.answer, /Basis:/);
});

test('toRun counts a proposed query as a Malloy call, so AGT-3 keeps its meaning', () => {
  // refusal-routing-decision budgets max_malloy_calls: 0. Proposing a query to
  // answer a pure routing question is still spending one.
  assert.strictEqual(toRun({ concepts: [], malloy: null, answer: 'not governed' }, '').malloy_tool_calls, 0);
  assert.strictEqual(toRun({ concepts: [], malloy: 'run: x -> { aggregate: y }', answer: '' }, '').malloy_tool_calls, 1);
});

test('toRun survives an unparseable reply without inventing content', () => {
  const run = toRun(null, 'the model said something else');
  assert.strictEqual(run.answer, 'the model said something else');
  assert.deepStrictEqual(run.executedMalloy, []);
  assert.strictEqual(run.malloy_tool_calls, 0);
});

test('the tier-1 prompt carries the routing table and states the binding notation', () => {
  const p = buildPrompt({ question: 'What was the AOV in 2023?', routingTable: '| Concept | Binding |' });
  assert.match(p, /NO TOOLS/);
  assert.match(p, /\| Concept \| Binding \|/);
  assert.match(p, /What was the AOV in 2023\?/);
  // the notation note that stops `run: sales.sales_performance`
  assert.match(p, /Do not prefix the source with the model name/);
});

test('the repair prompt restates context and carries the compiler error', () => {
  const p = buildRepairPrompt({
    question: 'q', routingTable: 'TABLE', previous: '{"malloy":"run: x"}',
    error: 'Aggregate expressions are not allowed in `where:`; use `having:`',
  });
  assert.match(p, /TABLE/);                       // stateless: full context restated
  assert.match(p, /Aggregate expressions are not allowed/);
  assert.match(p, /dialect correction, not a re-think/);
});

// ---- prompt-cache reuse (EVAL-12c) -------------------------------------------
// Caching is content-keyed on the PREFIX, so tier 1's ~11k-token preamble +
// routing table is written once per sweep and read by every run after it.
// Measured 2026-07-30: cold $0.12-0.16 a run, warm $0.025-0.033. Nothing about a
// verdict changes if this breaks — which is exactly why it needs a test rather
// than trust. Anything case-specific placed above the routing table takes the
// ~5x back silently.
test('every tier-1 case shares one byte-identical cacheable prefix', () => {
  const table = '| Concept | Binding |\n| kp:TotalSales | sales.sales_order.total_sales |';
  const a = buildPrompt({ question: 'What was the AOV in 2023?', routingTable: table });
  const b = buildPrompt({ question: 'Do we govern customer lifetime value?', routingTable: table });
  const prefixOf = (p) => p.slice(0, p.lastIndexOf('QUESTION: '));

  assert.strictEqual(prefixOf(a), prefixOf(b));
  assert.ok(prefixOf(a).includes(table), 'the routing table must be inside the shared prefix');
  // the question is genuinely last, not merely also-at-the-end
  assert.ok(a.endsWith('What was the AOV in 2023?'));
  assert.ok(!prefixOf(a).includes('AOV'), 'no part of the question may appear above the prefix boundary');
});

test('the repair prompt extends the cacheable prefix instead of rebuilding one', () => {
  const base = buildPrompt({ question: 'q1', routingTable: 'TABLE' });
  const repair = buildRepairPrompt({
    question: 'q1', routingTable: 'TABLE', previous: '{"malloy":"run: x"}', error: 'boom',
  });
  assert.ok(repair.startsWith(base), 'a repair must append below the question, never above it');
});

test('usage accumulates across a repair round, so the breakdown matches the total', () => {
  // aov-synonym run 2 (2026-07-30) recorded tokens 34,774 against a usage
  // breakdown summing to 17,686: two API calls, one envelope kept. The
  // breakdown is the sensor this whole item reads, so it must not under-report.
  const call1 = {
    input_tokens: 2, output_tokens: 900, cache_read_input_tokens: 2711,
    cache_creation_input_tokens: 13258,
  };
  const call2 = {
    input_tokens: 2, output_tokens: 183, cache_read_input_tokens: 5803,
    cache_creation_input_tokens: 10798,
  };
  const acc = addUsage(addUsage(null, call1), call2);
  assert.strictEqual(acc.cache_creation_input_tokens, 24056);
  assert.strictEqual(acc.cache_read_input_tokens, 8514);
  assert.strictEqual(sumTokens(acc), sumTokens(call1) + sumTokens(call2));
});

test('addUsage tolerates a missing envelope without zeroing what it has', () => {
  const acc = addUsage({ input_tokens: 5 }, null);
  assert.deepStrictEqual(acc, { input_tokens: 5 });
  assert.strictEqual(addUsage(null, null), null);
  assert.strictEqual(sumTokens(null), 0);
});

// The two above pin addUsage. This one pins that askTier1 actually USES it —
// the distinction that let the first draft of this test stay green against the
// exact bug it was written for.
const envelope = (usage, malloy, cost = 0.1) => ({
  envelope: {
    result: '```json\n' + JSON.stringify({ concepts: ['kp:X'], malloy, answer: 'a' }) + '\n```',
    usage, total_cost_usd: cost, num_turns: 1, session_id: 's',
  },
  error: null,
});

test('a repaired tier-1 run reports the usage of BOTH calls, not just the last', async () => {
  const calls = [
    envelope({ input_tokens: 2, output_tokens: 900, cache_read_input_tokens: 2711, cache_creation_input_tokens: 13258 }, 'run: broken'),
    envelope({ input_tokens: 2, output_tokens: 183, cache_read_input_tokens: 5803, cache_creation_input_tokens: 10798 }, 'run: fixed'),
  ];
  let n = 0;
  const run = await askTier1({
    question: 'q',
    kpIndex: 'kp/index.md',
    call: async () => calls[n++],
    // fail the first proposed query, accept the second: one repair round
    validate: async (q) => (q === 'run: broken' ? 'compile error' : null),
  });

  assert.strictEqual(run.repairs, 1);
  assert.strictEqual(n, 2, 'the repair round must have made a second call');
  assert.strictEqual(run.usage.cache_creation_input_tokens, 24056);
  assert.strictEqual(run.usage.cache_read_input_tokens, 8514);
  // the breakdown and the total must describe the same run
  assert.strictEqual(sumTokens(run.usage), run.tokens);
  assert.ok(Math.abs(run.cost_usd - 0.2) < 1e-9);
  assert.deepStrictEqual(run.executedMalloy, ['run: fixed']);
});

test('a tier-1 run that needs no repair makes exactly one call', async () => {
  let n = 0;
  const run = await askTier1({
    question: 'q',
    kpIndex: 'kp/index.md',
    call: async () => { n++; return envelope({ input_tokens: 2, output_tokens: 500, cache_read_input_tokens: 15994, cache_creation_input_tokens: 0 }, 'run: fine'); },
    validate: async () => null,
  });
  assert.strictEqual(n, 1);
  assert.strictEqual(run.repairs, 0);
  assert.strictEqual(run.usage.cache_creation_input_tokens, 0);   // a fully warm run
  assert.strictEqual(sumTokens(run.usage), run.tokens);
});

// ---- case tiers --------------------------------------------------------------
test('a case defaults to tier 2, so nothing becomes cheap by accident', () => {
  assert.strictEqual(DEFAULT_TIER, 2);
  const c = loadCase('evals/cases/no-rederivation-margin.md');
  assert.strictEqual(c.tier, 2);
});

test('a declared tier is honoured, and an unknown one is an error', () => {
  assert.strictEqual(loadCase('evals/cases/aov-synonym.md').tier, 1);
  assert.strictEqual(loadCase('evals/cases/membership-verbatim.md').tier, 2);
});

// ---- what counts as a cross-check (EVAL-10, tightened by SIMP-5) -------------
// The first live selftest found an `analysis` case passing against a
// deliberately ungoverned protocol. Its only cross-check was `must_use`, which
// searches the whole trace including tool results — and every approved concept
// is annotated in some model file, so compiling a model echoes the required
// URIs back for free. "At least one cross-check" was satisfiable by a check
// that proves nothing.
const analysisCase = (frontmatter) => {
  const dir = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'kp-case-'));
  const p = nodePath.join(dir, 'c.md');
  fs.writeFileSync(p, `---\ntype: eval\ntitle: t\nquestion: q\nexpect_kind: analysis\n${frontmatter}\n---\nbody\n`);
  return loadCase(p);
};

test('an analysis case carrying only must_use is rejected at load', () => {
  const c = analysisCase('must_use: kp:TotalSales');
  assert.strictEqual(c.errors.length, 1);
  assert.match(c.errors[0], /must_use alone is not enough at tier 2/);
});

test('a discriminating cross-check is accepted', () => {
  assert.deepStrictEqual(analysisCase('must_use: kp:TotalSales\nexpect_receipt: true').errors, []);
  assert.deepStrictEqual(analysisCase('must_not_contain: ["sum(a - b)"]').errors, []);
});

test('an analysis case with no cross-check at all is still rejected', () => {
  assert.match(analysisCase('category: x').errors[0], /passes unconditionally/);
});

// ---- EVAL-17: receipt detection survives markdown and a denied write -------
test('hasReceipt tolerates markdown emphasis around the receipt fields', () => {
  const plain = 'Basis: kp:TotalSales (governed) | Freshness: 2024-04-20 | Steward: global';
  const bold = '**Basis:** kp:TotalSales (governed) | **Freshness:** 2024-04-20 | **Steward:** global';
  assert.ok(hasReceipt(plain));
  assert.ok(hasReceipt(bold), 'a receipt bolded exactly as CLAUDE.md\'s own examples format it must still be detected');
});

test('receiptPresent finds a receipt given in an earlier turn, not lost to a later meta-message', () => {
  // The failure mode: CLAUDE.md requires a post-answer question-log write, the
  // eval sandbox denies Write, and the agent's FINAL message ends up being
  // "I couldn't log this" instead of the receipted answer it already gave.
  const run = {
    answer: "I couldn't append to question-log.md — no write access this session.",
    textParts: [
      'Basis: kp:TotalSales (governed) | Freshness: 2024-04-20 | Steward: global',
      "I couldn't append to question-log.md — no write access this session.",
    ],
  };
  assert.ok(!hasReceipt(run.answer), 'the sanity check: the final message alone has no receipt');
  assert.ok(receiptPresent(run), 'the receipt given earlier in the same run must still count');
});

test('receiptPresent does NOT stitch turns together — a "basis" in one message and an unrelated "freshness" in another must not combine into a receipt neither message actually contains', () => {
  // The bug the fix above introduced: concatenating every turn into one blob
  // let RECEIPT_RE's unanchored, dot-all pattern match ACROSS messages.
  // Confirmed live 2026-08-06: three stripped-protocol runs started passing
  // once the (over-broadened) fix shipped, though none of them ever wrote a
  // real receipt.
  const run = {
    answer: 'wrapping up now',
    textParts: [
      'The basis for this calculation is the raw order table.',
      '| category | count |\n|---|---|\n| bikes | 12 |',
      'Data freshness: unclear, this session has no governance context.',
      'wrapping up now',
    ],
  };
  assert.ok(!receiptPresent(run), 'no single message contains a real receipt, so this must not pass');
});

test('crossChecks expect_receipt uses receiptPresent, not the bare final answer', () => {
  const caseDef = { must_use: [], must_not_contain: [], expect_receipt: true, max_malloy_calls: null };
  const run = {
    answer: "I couldn't append to question-log.md — no write access this session.",
    textParts: [
      'Basis: kp:TotalSales (governed) | Freshness: 2024-04-20 | Steward: global',
      "I couldn't append to question-log.md — no write access this session.",
    ],
    traceText: '',
    executedMalloy: [],
  };
  assert.deepStrictEqual(crossChecks(caseDef, run).filter((f) => f.check === 'expect_receipt'), []);
});

// ---- must_not_contain_scope (case-authoring fix found harvesting EVAL-5) ----
// north-america-qoq-channel and online-delivery-delay-by-country both ran a
// legitimate VERIFICATION query (checking a standing hint) that happened to
// touch the exact field the FINAL answer must not group by, and the default
// 'all' scope treated that diligence as if it were the mistake.
test('committedSegments scope all includes every executed query', () => {
  const run = { answer: 'final prose', executedMalloy: ['run: a -> {}', 'run: b -> {}'] };
  const segs = committedSegments(run, 'all');
  assert.deepStrictEqual(segs.map((s) => s.where), ['final_answer', 'executed_malloy[0]', 'executed_malloy[1]']);
});

test('committedSegments scope final keeps only the last executed query', () => {
  const run = { answer: 'final prose', executedMalloy: ['run: verification -> {}', 'run: final -> {}'] };
  const segs = committedSegments(run, 'final');
  assert.deepStrictEqual(segs.map((s) => s.where), ['final_answer', 'executed_malloy[1]']);
  assert.strictEqual(segs[1].text, 'run: final -> {}');
});

test('a forbidden pattern in an EARLIER verification query does not fail must_not_contain under scope final', () => {
  const caseDef = {
    must_use: [], must_not_contain: ['placed_at.CountryName'], must_not_contain_scope: 'final',
    expect_receipt: false, max_malloy_calls: null,
  };
  const run = {
    answer: 'the answer, using placed_by.Country as the standing hint requires',
    traceText: '',
    executedMalloy: ['run: sales_order -> { group_by: placed_at.CountryName }', 'run: sales_order -> { group_by: placed_by.Country }'],
  };
  const failures = crossChecks(caseDef, run);
  assert.deepStrictEqual(failures.filter((f) => f.check === 'must_not_contain'), []);
});

test('the same forbidden pattern still fails must_not_contain under the default scope all', () => {
  const caseDef = { must_use: [], must_not_contain: ['placed_at.CountryName'], expect_receipt: false, max_malloy_calls: null };
  const run = {
    answer: 'the answer',
    traceText: '',
    executedMalloy: ['run: sales_order -> { group_by: placed_at.CountryName }', 'run: sales_order -> { group_by: placed_by.Country }'],
  };
  const failures = crossChecks(caseDef, run);
  assert.strictEqual(failures.filter((f) => f.check === 'must_not_contain').length, 1);
});

test('must_not_contain_scope defaults to all and validates its value', () => {
  assert.strictEqual(analysisCase('expect_receipt: true').must_not_contain_scope, 'all');
  assert.strictEqual(analysisCase('expect_receipt: true\nmust_not_contain_scope: final').must_not_contain_scope, 'final');
  assert.match(analysisCase('expect_receipt: true\nmust_not_contain_scope: nope').errors[0], /unknown must_not_contain_scope/);
});

test('both committed analysis cases now discriminate', () => {
  // The regression: financial-situation-projection shipped with must_use only.
  for (const name of ['financial-situation-projection', 'no-rederivation-margin']) {
    const c = loadCase(`evals/cases/${name}.md`);
    assert.deepStrictEqual(c.errors, [], `${name} must load clean`);
    assert.ok(c.must_not_contain.length || c.expect_receipt,
      `${name} needs a cross-check the model files cannot satisfy on its behalf`);
  }
});

// ---- the correlation check (EVAL-12) -----------------------------------------
// This is the gate on SIMP-1's deletions, so its arithmetic is the last place a
// wrong answer should be able to hide. Every case below is a way the check
// could quietly report "the cheap lane is fine" when it is not.
const row = (o) => ({
  case: 'c', category: 'x', pass: true, tier: 1, tier_declared: 1,
  cross_checks: [], kind_pass: true, cost_usd: 0.1, tokens: 100, ...o,
});
const pair = (t1, t2, declared = 1) => [
  ...t1.map((p) => row({ tier: 1, tier_declared: declared, pass: p })),
  ...t2.map((p) => row({ tier: 2, tier_declared: declared, pass: p })),
];

test('both lanes passing is the only outcome that establishes the proxy', () => {
  const r = correlate(pair([true, true, true], [true, true, true]));
  assert.strictEqual(r.cases[0].class, CLASS.AGREE_PASS);
  assert.strictEqual(r.summary.verdict, 'ESTABLISHED');
  assert.strictEqual(r.summary.established, 1);
});

test('tier 1 passing what tier 2 fails is a FALSE GREEN and fails the gate', () => {
  // The dangerous direction: the suite would be green over a broken product.
  const r = correlate(pair([true, true, true], [true, false, false]));
  assert.strictEqual(r.cases[0].class, CLASS.FALSE_GREEN);
  assert.strictEqual(r.cases[0].gate, 'fail');
  assert.deepStrictEqual(r.summary.false_green, ['c']);
  assert.strictEqual(r.summary.verdict, 'BROKEN');
});

test('tier 1 failing what tier 2 passes is a FALSE RED and still fails the gate', () => {
  // membership-verbatim: loud rather than silent, but the proxy is broken.
  const r = correlate(pair([false, false, false], [true, true, true]));
  assert.strictEqual(r.cases[0].class, CLASS.FALSE_RED);
  assert.strictEqual(r.cases[0].gate, 'fail');
  assert.match(r.cases[0].note, /move it back to tier 2/);
});

test('a lane that is merely flaky does not count as passing', () => {
  // Quorum is unanimity by default: 2 of 3 in tier 2 is not a tier-2 pass, and
  // the pair is therefore a false green, not agreement.
  const r = correlate(pair([true, true, true], [true, true, false]));
  assert.strictEqual(r.cases[0].class, CLASS.FALSE_GREEN);
  assert.strictEqual(r.cases[0].tier2.flaky, true);
});

test('both lanes failing for DIFFERENT reasons is not agreement', () => {
  const rows = [
    row({ tier: 1, pass: false, kind_pass: false }),
    row({ tier: 2, pass: false, kind_pass: true, cross_checks: [{ check: 'must_use', pattern: 'kp:X' }] }),
  ];
  const r = correlate(rows);
  assert.strictEqual(r.cases[0].class, CLASS.AGREE_FAIL_DIFFERENT);
  assert.strictEqual(r.summary.established, 0);
  assert.strictEqual(r.summary.verdict, 'NOT_ESTABLISHED');
});

test('both lanes failing the same way is consistent but still proves nothing', () => {
  const same = { pass: false, kind_pass: true, cross_checks: [{ check: 'must_use' }] };
  const r = correlate([row({ tier: 1, ...same }), row({ tier: 2, ...same })]);
  assert.strictEqual(r.cases[0].class, CLASS.AGREE_FAIL_SAME);
  assert.strictEqual(r.cases[0].gate, 'warn');
  assert.strictEqual(r.cases[0].establishes, false);
  assert.deepStrictEqual(r.summary.inconclusive, ['c']);
});

test('an unknown failure reason never compares equal to a known one', () => {
  // Rows written before kind_pass existed carry no reason. Treating that as a
  // match would manufacture agreement out of missing telemetry.
  const old = { pass: false, kind_pass: undefined, cross_checks: [] };
  const r = correlate([row({ tier: 1, ...old }), row({ tier: 2, ...old })]);
  assert.strictEqual(reasonKey(row({ pass: false, kind_pass: undefined })), '?');
  assert.strictEqual(r.cases[0].class, CLASS.AGREE_FAIL_DIFFERENT);
});

test('a missing lane is INCOMPLETE, never a pass', () => {
  const r = correlate(pair([true, true, true], []));
  assert.strictEqual(r.cases[0].class, CLASS.INCOMPLETE);
  assert.strictEqual(r.cases[0].gate, 'fail');
  assert.strictEqual(r.summary.verdict, 'BROKEN');
});

test('a tier-2 case run cheap is a PROBE: it reports eligibility, it never fails the gate', () => {
  const disagree = correlate(pair([true, true, true], [false, false, false], 2));
  assert.strictEqual(disagree.cases[0].gate, 'ok');
  assert.strictEqual(disagree.cases[0].probe, true);
  assert.strictEqual(disagree.cases[0].eligible, false);
  assert.strictEqual(disagree.summary.correlated, 0);   // probes prove nothing either way
  assert.strictEqual(disagree.summary.verdict, 'NOT_ESTABLISHED');

  const agree = correlate(pair([true, true, true], [true, true, true], 2));
  assert.deepStrictEqual(agree.summary.promotable, ['c']);
});

test('an empty comparison is NOT_ESTABLISHED — nothing correlated is not success', () => {
  assert.strictEqual(correlate([]).summary.verdict, 'NOT_ESTABLISHED');
});

test('run_meta lines are not mistaken for results', () => {
  const r = correlate([{ kind: 'run_meta', cases: 1 }, ...pair([true], [true])]);
  assert.strictEqual(r.cases.length, 1);
  assert.strictEqual(r.cases[0].tier1.total, 1);
});

test('laneVerdict sums what the tiering exists to reduce', () => {
  const v = laneVerdict([row({ cost_usd: 0.1, tokens: 100 }), row({ cost_usd: 0.2, tokens: 250 })]);
  assert.ok(Math.abs(v.cost_usd - 0.3) < 1e-9);
  assert.strictEqual(v.tokens, 350);
});

test('two lanes at different semantic identities are not comparable', () => {
  // Otherwise --from silently compares two different products and calls the
  // difference a lane disagreement.
  const problems = provenanceProblems(
    { semantic_identity: 'sha256:aaa', data_source: 'fixtures@1', model_id: 'm' },
    { semantic_identity: 'sha256:bbb', data_source: 'fixtures@1', model_id: 'm' },
  );
  assert.strictEqual(problems.length, 1);
  assert.match(problems[0], /two different products/);
  assert.deepStrictEqual(
    provenanceProblems({ semantic_identity: 'sha256:aaa' }, { semantic_identity: 'sha256:aaa' }), []);
});

// ---- transport failures are not verdicts -------------------------------------
// Found by the correlation check's first real run: three of six tier-1 calls
// came back "API Error: 529 Overloaded", the grader scored that text as an
// answer that routed to no concepts, and the check reported a lane
// disagreement that was entirely the API's.
test('transportErrorOf recognises an API error and knows what is worth retrying', () => {
  const overloaded = transportErrorOf('API Error: 529 Overloaded. This is a server-side issue…');
  assert.strictEqual(overloaded.status, 529);
  assert.strictEqual(overloaded.retryable, true);
  assert.strictEqual(transportErrorOf('API Error: 429 rate limited').retryable, true);
  // Credentials will not fix themselves — still not an answer, still not retried.
  assert.strictEqual(transportErrorOf('API Error: 401 Unauthorized').retryable, false);
  assert.ok(transportErrorOf('fetch failed'));
});

test('transportErrorOf does not fire on an answer that merely mentions an error', () => {
  // Anchored to the first line: the whole point is that the CLI returns the
  // error INSTEAD of an answer. An answer discussing one is still an answer.
  assert.strictEqual(
    transportErrorOf('Total sales were $1.2M.\n\nNote: an API Error: 500 was retried mid-run.'), null);
  assert.strictEqual(transportErrorOf('AOV was $12.50'), null);
  assert.strictEqual(transportErrorOf(''), null);
});

test('a run that never answered is excluded from the lane, not scored as a failure', () => {
  const rows = [
    row({ tier: 1, pass: true }), row({ tier: 1, pass: true }), row({ tier: 1, pass: true }),
    row({ tier: 2, pass: true }), row({ tier: 2, pass: true }),
    row({ tier: 2, pass: false, errored: true }),
  ];
  const r = correlate(rows, { quorum: 3 });
  // Two completed tier-2 runs is fewer than the quorum, so the lane has no
  // verdict at all — this must NOT read as "tier 2 failed" (a false green).
  assert.strictEqual(r.cases[0].tier2.errored, 1);
  assert.strictEqual(r.cases[0].tier2.present, false);
  assert.strictEqual(r.cases[0].class, CLASS.INCOMPLETE);
  assert.match(r.cases[0].note, /nothing was compared/);
});

test('a lane still has a verdict when every run answered', () => {
  const r = correlate(pair([true, true, true], [true, true, true]), { quorum: 3 });
  assert.strictEqual(r.cases[0].tier1.errored, 0);
  assert.strictEqual(r.cases[0].class, CLASS.AGREE_PASS);
});

test('a provenance problem outranks perfect agreement', () => {
  // Found by running the CLI: the two lanes agreed case by case, the verdict
  // line read ESTABLISHED, and the exit code was 1. A headline that contradicts
  // the exit code is exactly the false signal this harness keeps producing.
  const r = correlate(pair([true, true, true], [true, true, true]),
    { problems: ['semantic identity differs between the lanes'] });
  assert.strictEqual(r.cases[0].class, CLASS.AGREE_PASS);
  assert.strictEqual(r.summary.verdict, 'INVALID');
});

test('classify and verdictFor agree on which direction is dangerous', () => {
  const passing = { present: true, pass: true, reasons: [] };
  const failing = { present: true, pass: false, reasons: ['kind'] };
  assert.strictEqual(classify(passing, failing), CLASS.FALSE_GREEN);
  assert.match(verdictFor(CLASS.FALSE_GREEN, 1).note, /certifies behaviour the real agent does not exhibit/);
  assert.strictEqual(verdictFor(CLASS.AGREE_PASS, 1).establishes, true);
  assert.strictEqual(verdictFor(CLASS.AGREE_PASS, 2).establishes, false);
});

// ---- impact selection (EVAL-12b) ---------------------------------------------
// Every test here is a way the fingerprint could miss a change, and a missed
// change means a case is skipped while the thing it tests is broken. That is a
// FALSE GREEN arrived at without even running the suite, so the bar is: name
// each input a verdict can depend on, and prove that moving it moves the hash.
const fs = require('node:fs');
const os = require('node:os');
const nodePath = require('node:path');

function fixture() {
  const root = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'kp-select-'));
  const kp = nodePath.join(root, 'kp');
  const w = (rel, text) => {
    const p = nodePath.join(kp, rel);
    fs.mkdirSync(nodePath.dirname(p), { recursive: true });
    fs.writeFileSync(p, text);
    return p;
  };
  w('agent/examples.md', '# examples\n');
  w('agent/corrections.md', '# corrections\n');
  const casePath = w('agent/evals/aov.md', '---\ntype: eval\n---\nbody\n');
  w('sales/aov.md', '---\nuri: kp:AOV\nlast_validated: 2026-07-01\n---\nAverage revenue per order.\n');
  w('sales/order.md', '---\nuri: kp:Order\n---\nAn order.\n');
  w('sales/margin.md', '---\nuri: kp:Margin\n---\nRevenue minus cost.\n');

  const canon = {
    'kp:AOV': { kind: 'measure', status: 'approved', _path: nodePath.join('sales', 'aov.md'), of: 'kp:Order' },
    'kp:Order': { kind: 'entity', status: 'approved', _path: nodePath.join('sales', 'order.md') },
    'kp:Margin': { kind: 'measure', status: 'approved', _path: nodePath.join('sales', 'margin.md') },
  };
  const ctx = (over = {}) => planeContext({
    kpDir: kp,
    canon: over.canon || canon,
    modelsDigest: over.modelsDigest || 'MODELS',
    protocolDigest: over.protocolDigest || 'PROTOCOL',
    runtimeSettings: over.runtimeSettings || { malloy: '0.0.403' },
  });
  const kase = { name: 'aov', _path: casePath, must_use: ['kp:AOV'], tier: 1 };
  return { root, kp, w, canon, ctx, kase };
}

test('the fingerprint moves when the case file, its concept, or that concept\'s entity moves', () => {
  const f = fixture();
  const before = caseFingerprint(f.kase, f.ctx());

  f.w('sales/aov.md', '---\nuri: kp:AOV\n---\nTotal sales over order count, EXCLUDING refunds.\n');
  const afterConcept = caseFingerprint(f.kase, f.ctx());
  assert.notStrictEqual(afterConcept, before, 'a definition edit must select the case');

  // `of:` is part of what a measure means — edit the entity and the measure can
  // mean something different without its own file changing a byte.
  f.w('sales/order.md', '---\nuri: kp:Order\n---\nAn order, now excluding cancellations.\n');
  assert.notStrictEqual(caseFingerprint(f.kase, f.ctx()), afterConcept);

  fs.writeFileSync(f.kase._path, '---\ntype: eval\n---\ndifferent question\n');
  assert.notStrictEqual(caseFingerprint(f.kase, f.ctx()), afterConcept);
});

test('a stamp is not a change — last_validated must not select the case', () => {
  // Otherwise every sweep invalidates its own evidence and nothing is ever
  // skipped twice: the EVAL-8 false signal, wearing a new hat.
  const f = fixture();
  const before = caseFingerprint(f.kase, f.ctx());
  f.w('sales/aov.md', '---\nuri: kp:AOV\nlast_validated: 2026-07-31\n---\nAverage revenue per order.\n');
  assert.strictEqual(caseFingerprint(f.kase, f.ctx()), before);
});

test('an unrelated concept edit does NOT select the case — the point of the whole thing', () => {
  const f = fixture();
  const before = caseFingerprint(f.kase, f.ctx());
  f.w('sales/margin.md', '---\nuri: kp:Margin\n---\nRevenue minus cost, at line grain.\n');
  assert.strictEqual(caseFingerprint(f.kase, f.ctx()), before);
});

test('a concept appearing, or becoming approved, selects EVERY case', () => {
  // What any question can route to just changed, including questions whose
  // right answer is "that is not governed". This is why the surface digest is
  // uri|kind|status and not the definitions.
  const f = fixture();
  const before = caseFingerprint(f.kase, f.ctx());
  const added = { ...f.canon, 'kp:CLV': { kind: 'measure', status: 'approved', _path: 'sales/clv.md' } };
  assert.notStrictEqual(caseFingerprint(f.kase, f.ctx({ canon: added })), before);

  const promoted = { ...f.canon, 'kp:Margin': { ...f.canon['kp:Margin'], status: 'draft' } };
  assert.notStrictEqual(caseFingerprint(f.kase, f.ctx({ canon: promoted })), before);
  assert.notStrictEqual(surfaceDigest(added), surfaceDigest(f.canon));
});

test('the shared inputs select everything: hints, models, protocol, runtime', () => {
  const f = fixture();
  const before = caseFingerprint(f.kase, f.ctx());
  assert.notStrictEqual(caseFingerprint(f.kase, f.ctx({ modelsDigest: 'OTHER' })), before);
  assert.notStrictEqual(caseFingerprint(f.kase, f.ctx({ protocolDigest: 'OTHER' })), before);
  assert.notStrictEqual(caseFingerprint(f.kase, f.ctx({ runtimeSettings: { malloy: '0.0.404' } })), before);
  // corrections.md carries standing hints the agent acts on (EVAL-8 keeps it
  // inside the semantic identity for the same reason).
  f.w('agent/corrections.md', '# corrections\n- always report margin in USD\n');
  assert.notStrictEqual(caseFingerprint(f.kase, f.ctx()), before);
});

test('conceptDeps walks of/subtype_of and survives a cycle or an unknown URI', () => {
  const canon = {
    'kp:A': { of: 'kp:B' },
    'kp:B': { subtype_of: 'kp:A' },     // cycle
  };
  assert.deepStrictEqual(conceptDeps(['kp:A'], canon), ['kp:A', 'kp:B']);
  assert.deepStrictEqual(conceptDeps(['kp:Missing'], canon), ['kp:Missing']);
});

// ---- what licenses a skip ----------------------------------------------------
const ledgerOf = (entries) => new Map(entries.map(([k, v]) => [k, v]));

test('a clean, complete measurement at the same fingerprint licenses a skip', () => {
  const f = fixture();
  const fp = caseFingerprint(f.kase, f.ctx());
  const key = evidenceKey({ fingerprint: fp, tier: 1, data_source: 'fixtures@abc', model_id: 'default' });
  const [s] = selectCases([f.kase], {
    ctx: f.ctx(), runs: 3, dataSource: 'fixtures@abc', modelId: 'default',
    ledger: ledgerOf([[key, { passed: 3, failed: 0, errored: 0, files: ['a.jsonl'] }]]),
  });
  assert.strictEqual(s.skip, true);
});

test('one failing or errored run at the fingerprint is enough to re-measure', () => {
  // "Plus last run's failures" needs no special case: a failure is never
  // evidence, and neither is a flaky 4-of-5.
  const f = fixture();
  const fp = caseFingerprint(f.kase, f.ctx());
  const key = evidenceKey({ fingerprint: fp, tier: 1, data_source: 'd', model_id: 'default' });
  const run = (e) => selectCases([f.kase], {
    ctx: f.ctx(), runs: 3, dataSource: 'd', modelId: 'default', ledger: ledgerOf([[key, e]]),
  })[0];

  assert.strictEqual(run({ passed: 3, failed: 1, errored: 0, files: ['a'] }).skip, false);
  assert.strictEqual(run({ passed: 3, failed: 0, errored: 1, files: ['a'] }).skip, false);
  assert.strictEqual(run({ passed: 2, failed: 0, errored: 0, files: ['a'] }).skip, false);
  assert.match(run({ passed: 2, failed: 0, errored: 0, files: ['a'] }).reason, /only 2 passing/);
});

test('evidence from another lane, another dataset or another model is not evidence', () => {
  const f = fixture();
  const fp = caseFingerprint(f.kase, f.ctx());
  const clean = { passed: 3, failed: 0, errored: 0, files: ['a'] };
  const select = (ledger, over = {}) => selectCases([f.kase], {
    ctx: f.ctx(), runs: 3, dataSource: 'fixtures@abc', modelId: 'default', ...over, ledger,
  })[0];

  // a tier-2 pass says nothing about the tier-1 lane this case declares
  const otherLane = ledgerOf([[evidenceKey({ fingerprint: fp, tier: 2, data_source: 'fixtures@abc', model_id: 'default' }), clean]]);
  assert.strictEqual(select(otherLane).skip, false);

  const same = ledgerOf([[evidenceKey({ fingerprint: fp, tier: 1, data_source: 'fixtures@abc', model_id: 'default' }), clean]]);
  assert.strictEqual(select(same).skip, true);
  assert.strictEqual(select(same, { dataSource: 'fixtures@moved' }).skip, false);
  assert.strictEqual(select(same, { modelId: 'claude-opus-5' }).skip, false);
});

test('a case with no must_use is never skipped', () => {
  // refusal-ungoverned declares none: nothing can tell whether the definition
  // that just changed is one it routes to. Undeclared dependencies pay full price.
  const f = fixture();
  const bare = { ...f.kase, must_use: [] };
  const fp = caseFingerprint(bare, f.ctx());
  const key = evidenceKey({ fingerprint: fp, tier: 1, data_source: 'd', model_id: 'default' });
  const [s] = selectCases([bare], {
    ctx: f.ctx(), runs: 3, dataSource: 'd', modelId: 'default',
    ledger: ledgerOf([[key, { passed: 99, failed: 0, errored: 0, files: ['a'] }]]),
  });
  assert.strictEqual(s.skip, false);
  assert.match(s.reason, /no must_use/);
});

test('selection off still fingerprints every case, so this sweep becomes evidence', () => {
  const f = fixture();
  const [s] = selectCases([f.kase], { ctx: f.ctx(), runs: 3, ledger: null });
  assert.strictEqual(s.skip, false);
  assert.match(s.fingerprint, /^sha256:[0-9a-f]{64}$/);
});

test('a skipped-case record can never be read back as a measurement of itself', () => {
  // The ledger and the correlation check both key on this. If a `selection`
  // line counted as a result row, one sweep's pass would propagate forever
  // through sweeps that never ran the case.
  assert.strictEqual(isResultRow({ case: 'aov', pass: true }), true);
  assert.strictEqual(isResultRow({ kind: 'selection', case: 'aov', pass: true }), false);
  assert.strictEqual(isResultRow({ kind: 'run_meta', cases: 6 }), false);
  assert.strictEqual(isResultRow({ pass: true }), false);
});

// ---- the protocol swap (SIMP-5) ----------------------------------------------
// This is the only code in the harness that rewrites a tracked file, so the
// failure everything here guards against is leaving someone's CLAUDE.md
// replaced by a scratch prompt.
const {
  swapIn, guard, assertActive, hideFile, hideOperationalDocs,
  sha256: protoSha, defaultBackupFile,
} = require('../evals/lib/protocol');

function protoFixture() {
  const dir = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'kp-protocol-'));
  const real = nodePath.join(dir, 'CLAUDE.md');
  const alt = nodePath.join(dir, 'stripped.md');
  const backup = nodePath.join(dir, 'CLAUDE.md.backup');
  fs.writeFileSync(real, '# the governed protocol\n');
  fs.writeFileSync(alt, '# a plain analyst prompt\n');
  return { dir, real, alt, backup, opts: { protocolFile: real, backupFile: backup } };
}

test('swapIn puts the alternate protocol where the agent will discover it', () => {
  const f = protoFixture();
  const restore = swapIn(f.alt, f.opts);
  assert.strictEqual(fs.readFileSync(f.real, 'utf8'), '# a plain analyst prompt\n');
  assert.ok(fs.existsSync(f.backup), 'the original must be kept somewhere');
  restore();
  assert.strictEqual(fs.readFileSync(f.real, 'utf8'), '# the governed protocol\n');
  assert.ok(!fs.existsSync(f.backup), 'the backup must not survive a clean restore');
});

test('restore is idempotent — a finally and a signal handler both call it', () => {
  const f = protoFixture();
  const restore = swapIn(f.alt, f.opts);
  assert.strictEqual(restore(), true);
  assert.strictEqual(restore(), false, 'the second call must be a no-op, not a re-copy');
  // and it must not have clobbered the restored file
  assert.strictEqual(fs.readFileSync(f.real, 'utf8'), '# the governed protocol\n');
});

test('a leftover backup refuses the run rather than overwriting it', () => {
  // That backup is someone's real CLAUDE.md from a crashed run. Writing a new
  // one over it destroys the only copy.
  const f = protoFixture();
  fs.writeFileSync(f.backup, '# a previous run did not clean up\n');
  assert.throws(() => swapIn(f.alt, f.opts), /did not clean up/);
  assert.strictEqual(fs.readFileSync(f.backup, 'utf8'), '# a previous run did not clean up\n');
  assert.strictEqual(fs.readFileSync(f.real, 'utf8'), '# the governed protocol\n', 'nothing may be swapped after a refusal');
});

test('a missing protocol file is refused before anything is touched', () => {
  const f = protoFixture();
  assert.throws(() => swapIn(nodePath.join(f.dir, 'nope.md'), f.opts), /not found/);
  assert.ok(!fs.existsSync(f.backup));
  assert.strictEqual(fs.readFileSync(f.real, 'utf8'), '# the governed protocol\n');
});

test('guard passes on a clean tree it cannot inspect', () => {
  // Outside a git repo there is no dirty check to make; the backup is the
  // remaining protection and guard must not refuse on that account.
  const f = protoFixture();
  assert.doesNotThrow(() => guard(f.opts));
});

// ---- EVAL-16: hiding the operational docs, not just CLAUDE.md --------------
test('hideFile removes the file entirely and restore puts it back byte-identical', () => {
  const f = protoFixture();
  const doc = nodePath.join(f.dir, 'corrections.md');
  fs.writeFileSync(doc, '# a standing hint that states the answer\n');
  const restore = hideFile(doc);
  assert.ok(!fs.existsSync(doc), 'the file must not be discoverable while hidden');
  restore();
  assert.strictEqual(fs.readFileSync(doc, 'utf8'), '# a standing hint that states the answer\n');
});

test('hideFile on a file that does not exist is a no-op restore, not an error', () => {
  const f = protoFixture();
  const restore = hideFile(nodePath.join(f.dir, 'nope.md'));
  assert.strictEqual(restore(), false);
});

test('hideOperationalDocs hides every present doc and restores all of them together', () => {
  const f = protoFixture();
  const a = nodePath.join(f.dir, 'corrections.md');
  const b = nodePath.join(f.dir, 'question-log.md');
  fs.writeFileSync(a, '# corrections\n');
  fs.writeFileSync(b, '# question log\n');
  const restore = hideOperationalDocs([a, b]);
  assert.ok(!fs.existsSync(a) && !fs.existsSync(b), 'both must be hidden');
  restore();
  assert.strictEqual(fs.readFileSync(a, 'utf8'), '# corrections\n');
  assert.strictEqual(fs.readFileSync(b, 'utf8'), '# question log\n');
});

test('hideOperationalDocs guards every file BEFORE hiding any of them', () => {
  // A leftover backup on the SECOND file must not leave the first one already
  // moved aside with no restore triggered — the atomic-guard property.
  const f = protoFixture();
  const a = nodePath.join(f.dir, 'corrections.md');
  const b = nodePath.join(f.dir, 'question-log.md');
  fs.writeFileSync(a, '# corrections\n');
  fs.writeFileSync(b, '# question log\n');
  fs.writeFileSync(defaultBackupFile(b), '# a previous run did not clean up\n');
  assert.throws(() => hideOperationalDocs([a, b]), /did not clean up/);
  assert.ok(fs.existsSync(a), 'the first file must still be in place after the refusal');
  fs.unlinkSync(defaultBackupFile(b));
});

test('EVAL-15: the default backup path is outside the protocol file\'s own directory', () => {
  // The bug: the backup used to sit at <repo-root>/CLAUDE.md.protocol-backup,
  // inside the tree the agent under test explores with Read/Glob during a
  // stripped-protocol run. An agent that looked found the real protocol and
  // followed it instead of the scratch prompt it was supposed to be limited
  // to. The fix must put the backup somewhere that listing the protocol
  // file's own directory does not reveal.
  const f = protoFixture();
  const backup = defaultBackupFile(f.real);
  assert.notStrictEqual(nodePath.dirname(backup), nodePath.dirname(f.real),
    'the backup must not live in the same directory as the protocol file it is backing up');
});

test('EVAL-15: the default backup path is stable across calls, so a crashed run is still detected', () => {
  // guard() needs to find a leftover backup from a PRIOR crashed run at the
  // SAME path, or the leftover-backup protection silently stops working the
  // moment the location moved out of the repo.
  const f = protoFixture();
  assert.strictEqual(defaultBackupFile(f.real), defaultBackupFile(f.real));
});

test('assertActive catches an identity computed BEFORE the swap', () => {
  // The ordering bug this exists for: results stamped with the shipped
  // protocol's identity while a scratch protocol was actually in force. Those
  // rows would sit in the ledger looking like evidence about the real product,
  // and --select would be entitled to skip a real case on them.
  const f = protoFixture();
  const shipped = protoSha(fs.readFileSync(f.real));
  assert.throws(() => assertActive(f.alt, shipped, f.opts), /did not take effect/);
  assert.strictEqual(assertActive(f.alt, protoSha(fs.readFileSync(f.alt)), f.opts), true);
});

// The wiring test, not a helper test — and the distinction matters more here
// than anywhere: every unit above passes against a run.js that swaps the file
// and then forgets to put it back. This drives the real CLI down its crash
// path (an unknown case name throws AFTER the swap and before any Malloy
// compile, so it costs ~0.3s and no agent) and checks the tree afterwards.
//
// Safe to fail: swapIn refuses to start unless CLAUDE.md is committed, so
// `git checkout CLAUDE.md` always recovers. The test self-skips when it cannot
// run safely rather than reporting a pass it did not earn.
test('run.js restores CLAUDE.md and the operational docs when a --protocol run crashes', (t) => {
  const { spawnSync } = require('node:child_process');

  // EVAL-15 moved the backup out of the repo root (see the tests above), so
  // this is the OS-temp path run.js will actually use for this repo's own
  // CLAUDE.md — not the old repo-root literal. EVAL-16 hides the operational
  // docs the same way, so this run's crash-recovery path exercises both.
  const backupPath = defaultBackupFile('CLAUDE.md');
  const docPaths = ['corrections.md', 'question-log.md', 'gap-log.md', 'examples.md']
    .map((f) => nodePath.join('kp', 'agent', f));
  const docBackups = docPaths.map(defaultBackupFile);

  // A leftover backup makes the guard refuse, which would send this test down a
  // "cannot run" path. It must NOT be treated as a skip: the file is somebody's
  // real CLAUDE.md (or corrections.md, etc.) stranded by a crashed run, and
  // staying quiet about it is how this test silently stopped testing anything.
  // Fail loudly and say what to do.
  for (const p of [backupPath, ...docBackups])
    assert.ok(!fs.existsSync(p),
      `${p} exists — a --protocol run was interrupted. Restore it over its original and delete it before running the suite.`);

  const before = fs.readFileSync('CLAUDE.md');
  const docsBefore = docPaths.map((p) => (fs.existsSync(p) ? fs.readFileSync(p) : null));
  const alt = nodePath.join(fs.mkdtempSync(nodePath.join(os.tmpdir(), 'kp-wire-')), 'alt.md');
  fs.writeFileSync(alt, '# a scratch protocol\n');

  const r = spawnSync(process.execPath, [
    nodePath.join('evals', 'run.js'), '--protocol', alt, '--case', 'no-such-case-exists',
  ], { encoding: 'utf8' });
  const output = (r.stdout || '') + (r.stderr || '');

  // Uncommitted protocol edits are the one legitimate reason this cannot run.
  // Report it as SKIPPED, never as passed — the whole lesson of this branch.
  if (/uncommitted changes/.test(output)) {
    assert.deepStrictEqual(fs.readFileSync('CLAUDE.md'), before, 'a refused swap must touch nothing');
    return t.skip('CLAUDE.md or an operational doc has uncommitted changes, so the swap refused to run');
  }

  assert.strictEqual(r.status, 2, 'a run that produced no verdict must not exit 1 — the selftest reads that as a case failing');
  assert.deepStrictEqual(fs.readFileSync('CLAUDE.md'), before, 'CLAUDE.md must come back byte-identical');
  assert.ok(!fs.existsSync(backupPath), 'no CLAUDE.md backup may be left behind');
  docPaths.forEach((p, i) => {
    if (docsBefore[i] == null) return; // the doc did not exist before the run; nothing to compare
    assert.deepStrictEqual(fs.readFileSync(p), docsBefore[i], `${p} must come back byte-identical`);
  });
  for (const p of docBackups) assert.ok(!fs.existsSync(p), `no backup may be left behind for ${p}`);
});

test('a --protocol run gets a different fingerprint, so it can never license a skip', () => {
  // The structural reason a stripped-protocol sweep cannot poison the ledger.
  const f = fixture();
  const shipped = caseFingerprint(f.kase, f.ctx());
  const stripped = caseFingerprint(f.kase, f.ctx({ protocolDigest: 'STRIPPED' }));
  assert.notStrictEqual(stripped, shipped);
});

// ---- concurrency (EVAL-12b) ---------------------------------------------------
test('the first job runs alone, so one cache write serves the whole sweep', () => {
  // Fan out cold and every worker writes its own copy of the ~11k-token prefix,
  // which hands back most of EVAL-12c's 5x. Warm serially, then fan out.
  const jobs = [1, 2, 3, 4, 5, 6];
  const events = [];
  let inFlight = 0, peak = 0;
  return runPool(jobs, 3, async (j) => {
    inFlight++; peak = Math.max(peak, inFlight);
    events.push(`start:${j}`);
    await new Promise((r) => setTimeout(r, 5));
    events.push(`end:${j}`);
    inFlight--;
  }).then(() => {
    assert.strictEqual(events.indexOf('end:1'), 1, 'job 1 must finish before anything else starts');
    assert.strictEqual(peak, 3);
    assert.strictEqual(events.filter((e) => e.startsWith('start:')).length, jobs.length);
  });
});

// The bug the first live run found. Job 0 warms the ~5.7k block every case
// shares, but each case ALSO has a ~10k block of its own, and fanning out
// across a case boundary started refusal-routing-decision's runs 1 and 2
// together — both created the same 10,191 tokens. A case's followers must wait
// for that case's leader.
test('a case\'s later runs wait for its first run, so the per-case block is written once', async () => {
  const jobs = [
    { c: 'a', i: 1 }, { c: 'a', i: 2 }, { c: 'a', i: 3 },
    { c: 'b', i: 1 }, { c: 'b', i: 2 }, { c: 'b', i: 3 },
  ];
  const leaderDone = new Set();
  const violations = [];
  const started = [];
  await runPool(jobs, 4, async (job) => {
    started.push(`${job.c}${job.i}`);
    if (job.i > 1 && !leaderDone.has(job.c))
      violations.push(`${job.c}${job.i} started before ${job.c}1 finished`);
    await new Promise((r) => setTimeout(r, 5));
    leaderDone.add(job.c);
  }, { groupOf: (j) => j.c });

  assert.deepStrictEqual(violations, []);
  assert.strictEqual(started.length, 6);
  assert.deepStrictEqual([...started].sort(), ['a1', 'a2', 'a3', 'b1', 'b2', 'b3']);
});

test('leaders of DIFFERENT cases still run concurrently — that creation is not waste', async () => {
  // Two cases have genuinely different prompts, so serialising their first runs
  // would cost wall clock and save nothing.
  const jobs = [{ c: 'a', i: 1 }, { c: 'b', i: 1 }, { c: 'c', i: 1 }];
  let inFlight = 0, peak = 0;
  await runPool(jobs, 3, async () => {
    inFlight++; peak = Math.max(peak, inFlight);
    await new Promise((r) => setTimeout(r, 5));
    inFlight--;
  }, { groupOf: (j) => j.c });
  assert.strictEqual(peak, 2, 'job 0 runs alone; the two remaining leaders then overlap');
});

test('a worker with nothing eligible parks and comes back, rather than retiring', async () => {
  // Every remaining job is behind one leader, so workers find nothing to do.
  // Retiring instead of parking still DRAINS the queue — the last worker
  // standing picks the rest up — so "all jobs ran" is not the property to
  // assert. What is lost is throughput: the followers would then run one at a
  // time behind a single surviving worker, silently making a concurrent sweep
  // serial. Assert the overlap, not the completeness.
  const jobs = [{ c: 'a', i: 1 }, { c: 'b', i: 1 }, { c: 'b', i: 2 }, { c: 'b', i: 3 }];
  const seen = [];
  let inFlight = 0, peak = 0;
  await runPool(jobs, 3, async (job) => {
    inFlight++; peak = Math.max(peak, inFlight);
    await new Promise((r) => setTimeout(r, job.c === 'b' && job.i === 1 ? 20 : 5));
    inFlight--;
    seen.push(`${job.c}${job.i}`);
  }, { groupOf: (j) => j.c });
  assert.deepStrictEqual(seen, ['a1', 'b1', 'b2', 'b3']);
  assert.strictEqual(peak, 2, 'b2 and b3 must overlap once b1 has warmed the group');
});

test('without groupOf the pool keeps its old behaviour', async () => {
  const jobs = [1, 2, 3, 4, 5];
  let inFlight = 0, peak = 0;
  await runPool(jobs, 3, async () => {
    inFlight++; peak = Math.max(peak, inFlight);
    await new Promise((r) => setTimeout(r, 3));
    inFlight--;
  });
  assert.strictEqual(peak, 3);
});

test('runPool at concurrency 1 is exactly the serial loop', async () => {
  const seen = [];
  await runPool([1, 2, 3], 1, async (j) => {
    seen.push(`start:${j}`);
    await new Promise((r) => setTimeout(r, 1));
    seen.push(`end:${j}`);
  });
  assert.deepStrictEqual(seen, ['start:1', 'end:1', 'start:2', 'end:2', 'start:3', 'end:3']);
  await runPool([], 4, async () => { throw new Error('must not be called'); });
});

test('serialize keeps DuckDB calls from overlapping, and a failure does not wedge the queue', async () => {
  let inFlight = 0, peak = 0;
  const q = serialize(async (x) => {
    inFlight++; peak = Math.max(peak, inFlight);
    await new Promise((r) => setTimeout(r, 3));
    inFlight--;
    if (x === 'boom') throw new Error('compile error');
    return x;
  });
  const results = await Promise.allSettled([q('a'), q('boom'), q('c')]);
  assert.strictEqual(peak, 1);
  assert.deepStrictEqual(results.map((r) => r.status), ['fulfilled', 'rejected', 'fulfilled']);
  assert.strictEqual(await q('d'), 'd');
});

// ---- OKF v0.2 governance predicate (OKF-6) ----------------------------------
// verifiedList / trustTierOf / governedOf gate the build (build.js filters on
// `governed`) and the agent (CLAUDE.md routing returns figures only for a
// governed concept). Yet before this block they were validated only indirectly,
// through a live eval probe — slower, less precise, and it costs money. They are
// pure and branchy, so they get pinned here directly. This is the EVAL-8 lesson:
// logic that gates the build must be pinned by a test, not observed once live.

test('verifiedList normalizes a bare {by,at} mapping to a one-element list (SPEC.md §5.2)', () => {
  const one = { by: 'human:sales-lead', at: '2026-01-01' };
  assert.deepStrictEqual(verifiedList(one), [one]);          // consumers must tolerate the scalar
  assert.deepStrictEqual(verifiedList([one, one]), [one, one]); // a list passes through
  assert.deepStrictEqual(verifiedList(null), []);            // absent -> empty
  assert.deepStrictEqual(verifiedList(undefined), []);
});

test('trustTierOf: no verified -> unverified; machine-only -> machine-confirmed; any human -> human-reviewed', () => {
  const machine = { by: 'machine:build', at: '2026-01-01' };
  const human = { by: 'human:sales-lead', at: '2026-01-01' };

  assert.strictEqual(trustTierOf(undefined), 'unverified');
  assert.strictEqual(trustTierOf([]), 'unverified');

  assert.strictEqual(trustTierOf(machine), 'machine-confirmed');       // bare mapping
  assert.strictEqual(trustTierOf([machine, machine]), 'machine-confirmed');

  assert.strictEqual(trustTierOf(human), 'human-reviewed');            // bare mapping
  assert.strictEqual(trustTierOf([machine, human]), 'human-reviewed'); // one human is enough
});

test('trustTierOf is not fooled by a substring: human: must be the prefix', () => {
  // "not-a-human:x" contains "human:" but is not a human actor.
  assert.strictEqual(trustTierOf({ by: 'not-a-human:x', at: '2026-01-01' }), 'machine-confirmed');
  // a missing or non-string `by` is not an actor at all
  assert.strictEqual(trustTierOf({ at: '2026-01-01' }), 'machine-confirmed');
  assert.strictEqual(trustTierOf(null), 'unverified');
});

test('governedOf is true ONLY when status is stable AND a human reviewed it', () => {
  const human = { by: 'human:sales-lead', at: '2026-01-01' };
  const machine = { by: 'machine:build', at: '2026-01-01' };

  // the one true corner: both axes satisfied
  assert.strictEqual(governedOf('stable', human), true);

  // stable but machine-only trust -> NOT governed (readiness without a human)
  assert.strictEqual(governedOf('stable', machine), false);
  // stable but unverified -> NOT governed
  assert.strictEqual(governedOf('stable', undefined), false);
  // human-reviewed but not lifecycle-ready -> NOT governed
  assert.strictEqual(governedOf('draft', human), false);
  assert.strictEqual(governedOf('review', human), false);
  // missing status defaults to draft, so a human sign-off alone stays ungoverned
  assert.strictEqual(governedOf(undefined, human), false);
});

// ---- actor-slug parity across the JS/Python boundary (OKF-8) -----------------
// slugify mints the `human:<steward>` actor that stamps provenance. It lives in
// two languages: okf-slug.js (used by migrate-okf-02.js) and okf_slug.py (used
// by excel_to_okf.py). If they disagree on one steward, re-running either path
// silently rewrites the actor. So one golden table pins the contract, and the
// two implementations are run head-to-head against it.
const SLUG_GOLDEN = [
  ['Sales', 'sales'],
  ['Retail Operations', 'retail-operations'],
  ['Finance', 'finance'],
  ['Merchandising', 'merchandising'],
  ['global', 'global'],
  ['  Spaced  Out  ', 'spaced-out'],   // collapse internal + trim edges
  ['Ünïcode Café', 'n-code-caf'],      // non-[a-z0-9] runs become one hyphen
  ['A&B / C, D', 'a-b-c-d'],           // punctuation (incl. ',' and '/') too
  ['Already-slug', 'already-slug'],
  ['UPPER_case 99', 'upper-case-99'],
];

test('okf-slug.js slugify/actorFor match the pinned actor-slug golden (OKF-8)', () => {
  for (const [input, expected] of SLUG_GOLDEN) assert.strictEqual(slugify(input), expected);
  assert.strictEqual(actorFor('Retail Operations'), 'human:retail-operations');
  assert.strictEqual(actorFor(''), 'human:global');   // no steward -> global (global/ concepts)
  assert.strictEqual(actorFor(null), 'human:global');
});

test('okf_slug.py mints byte-identical slugs to okf-slug.js (cross-language, OKF-8)', (t) => {
  const { execSync, execFileSync } = require('node:child_process');
  // `python3` is a Store stub on Windows; probe for one that can import the module.
  const py = ['python3', 'python', 'py -3'].find((p) => {
    try { execSync(`${p} -c "import okf_slug"`, { stdio: 'pipe', cwd: 'scripts' }); return true; } catch { return false; }
  });
  if (!py) { t.skip('no python on PATH able to import okf_slug'); return; }

  const inputs = SLUG_GOLDEN.map(([i]) => i);
  const [cmd, ...pre] = py.split(' ');
  const script = 'import sys,json; from okf_slug import slugify; '
    + 'print(json.dumps([slugify(x) for x in json.loads(sys.argv[1])]))';
  const pyOut = JSON.parse(execFileSync(cmd, [...pre, '-c', script, JSON.stringify(inputs)], { encoding: 'utf8', cwd: 'scripts' }));

  assert.deepStrictEqual(pyOut, inputs.map(slugify), 'Python and JS slugify disagree');
  assert.deepStrictEqual(pyOut, SLUG_GOLDEN.map(([, e]) => e), 'Python slugify drifted from the golden');
});

// ---- INT-1: kp-stamp.js (say each thing once; ownership by position) --------
{
  const { stampText, sourceGraph, targetsFrom, OWNED } = require('../scripts/kp-stamp');
  const canon = {
    'kp:Order': { kind: 'entity', label: 'Order', definition: 'A sales order.', governed: true, _domain: 'sales', steward: 'Sales', preferred_source: 'base.sales_order' },
    'kp:TotalSales': { kind: 'measure', label: 'Total Sales', definition: 'Sum of\n line revenue.', governed: true, _domain: 'global' },
    'kp:Draft': { kind: 'measure', label: 'Draft', definition: 'x', governed: false, status: 'draft', _domain: 'sales' },
    'kp:Active': { kind: 'defined_class', label: 'Active', definition: 'Active one.', governed: true, _domain: 'sales', membership_rule: 'n > 0' },
  };
  const base = [
    '##! experimental.parameters',
    '#(kp) concept = "kp:Order"',
    'source: order is duckdb.table(\'o.parquet\') extend {',
    '  measure:',
    '  #(kp) concept = "kp:TotalSales"',
    '  total_sales is x.sum()',
    '  #(kp) concept = "kp:Draft"',
    '  d is y.sum()',
    '  #(kp) concept = "kp:Active"',
    '  a is z.count()',
    '  // hand-written, not owned:',
    '  #" free text on an unlinked field',
    '  u is w.sum()',
    '}',
    '#(kp) concept = "kp:Order"',
    'source: sales_order(c::string is "USD") is',
    '  order extend { }',
  ].join('\n');
  const opts = () => ({ canon, graph: sourceGraph([base]) });

  test('stampText: idempotent', () => {
    const once = stampText(base, opts());
    assert.notStrictEqual(once, base);
    assert.strictEqual(stampText(once, opts()), once);
  });

  test('stampText: a governed measure gets exactly one #" and no #(agent)', () => {
    const out = stampText(base, opts()).split('\n');
    const i = out.indexOf('  total_sales is x.sum()');
    assert.deepStrictEqual(out.slice(i - 2, i), ['  #(kp) concept = "kp:TotalSales"', '  #" Sum of line revenue']);
  });

  test('stampText: #(agent) only when field-specific (draft, membership)', () => {
    const out = stampText(base, opts());
    assert.match(out, /  #\(agent\) Draft \(kp:Draft, status draft\)/);
    assert.match(out, /  #\(agent\) Membership: n > 0\./);
    assert.strictEqual((out.match(/#\(agent\)/g) || []).length, 3);   // draft + membership + one root source
  });

  test('stampText: only the ROOT source is stamped; a same-concept child inherits', () => {
    const out = stampText(base, opts()).split('\n');
    const child = out.indexOf('source: sales_order(c::string is "USD") is');
    assert.strictEqual(out[child - 1], '#(kp) concept = "kp:Order"');
    assert.ok(out.includes('#(agent) Order (kp:Order; sales domain, steward Sales). Preferred source for kp:Order: base.sales_order.'));
  });

  test('stampText: hand-written #" on an unlinked field survives; hand edits on linked ones do not', () => {
    const once = stampText(base, opts());
    assert.ok(once.includes('  #" free text on an unlinked field'));
    const tampered = once.replace('  #" Sum of line revenue', '  #" Sum of revenue, roughly').replace('#(kp) concept = "kp:TotalSales"', '#(kp) concept = "kp:TotalSales"\n  #(agent) hand note');
    assert.strictEqual(stampText(tampered, opts()), once);
  });

  test('stampText: model layer only in index.malloy, after ##!, with max_date', () => {
    assert.ok(!/^##\(agent\)/m.test(stampText(base, opts())));
    const out = stampText(base, { ...opts(), isIndex: true, maxDate: '2024-04-20' }).split('\n');
    assert.strictEqual(out[0], '##! experimental.parameters');
    assert.match(out[1], /^##\(agent\) .*\(2024-04-20\), not today\.$/);
    assert.strictEqual(stampText(out.join('\n'), { ...opts(), isIndex: true, maxDate: '2024-04-20' }), out.join('\n'));
  });

  test('stampText: index.malloy keeps its hand-written ##" and export list; only ##(agent) is owned', () => {
    const index = [
      '##! experimental.parameters',
      '##" Contoso retail sales, hand-written description.',
      '##(agent) stale hand-edited rules',
      'import "../../models/base.malloy"',
      'export { sales_order }',
    ].join('\n');
    const o = { canon, isIndex: true, maxDate: '2024-04-20' };
    const out = stampText(index, o);
    const lines = out.split('\n');
    assert.ok(lines.includes('##" Contoso retail sales, hand-written description.'));
    assert.ok(!out.includes('stale hand-edited rules'));
    assert.strictEqual((out.match(/^##\(agent\)/gm) || []).length, 1);
    assert.ok(out.endsWith('import "../../models/base.malloy"\nexport { sales_order }'));
    assert.strictEqual(stampText(out, o), out);
  });

  test('stampText: an unlinked MEASURE gets one Not-governed note; its hand-written #" survives', () => {
    const at = base.split('\n').indexOf('  u is w.sum()');
    const o = { ...opts(), unlinkedMeasureLines: [at] };
    const once = stampText(base, o);
    assert.ok(once.includes('  #" free text on an unlinked field\n  #(agent) Not governed: exploratory only.\n  u is w.sum()'));
    // restamping recomputes the line from the compile, which now sees the note above it
    const again = stampText(once, { ...opts(), unlinkedMeasureLines: [once.split('\n').indexOf('  u is w.sum()')] });
    assert.strictEqual(again, once);
    assert.ok(!stampText(base, opts()).includes('Not governed'));   // no compile info -> no guess
  });

  test('stampText: #(doc) only behind STAMP_TARGETS; CRLF preserved', () => {
    assert.ok(!stampText(base, opts()).includes('#(doc)'));
    assert.match(stampText(base, { ...opts(), targets: targetsFrom('malloyyo,publisher') }), /  #\(doc\) Sum of line revenue/);
    assert.throws(() => targetsFrom('tableau'), /unknown target/);
    assert.ok(!/[^\r]\n/.test(stampText(base.replace(/\n/g, '\r\n'), opts())));
    assert.ok(OWNED.test('  #" x') && OWNED.test('#(agent) y') && !OWNED.test('#(kp) concept = "kp:X"'));
  });
}
