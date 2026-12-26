# EVOLV V3: Engineering learnings

These are lessons from building V3, each tied to something that actually happened on this branch.

## Correctness

1. **Write the failing test first, even for "obvious" bugs.**
   - The 26 regression tests in `v3-regressions.test.ts` were run against the unmodified V2 code. 19 failed, each for the reason described in the audit, and 7 passed.
   - The 7 that passed showed that two suspected bugs were narrower than they looked. Without them, the fix would have been larger than the defect.
2. **Floating-point comparisons need one shared rule** (BUG-001).
   - `targetMet` and `progressState` each computed the same boundary in a different way, and disagreed exactly on the boundary.
   - The fix was one comparison function with a scaled epsilon. Every caller uses it.
3. **Historical data needs historical context** (BUG-002).
   - Judging past days against today's target is easy to write and wrong.
   - Effective-dated versions plus a lookup for each day fixed the insights, the reports and the exports together.
4. **Unknown is not zero** (BUG-003).
   - Carrying `null` through every sum made averages honest.
   - It also forced the UI to show coverage, which turned out to be useful information in its own right.
5. **Idempotency is a design property, not a retry flag** (BUG-008).
   - Random ids made "the same import twice" impossible to detect.
   - Deterministic v5 ids derived from the content and the starting state made the database itself reject the duplicate.

## Architecture

6. **Pure domain functions pay for themselves.** Every V3 engine is a pure function of records: nutrition, body, training, recovery, patterns, simulator, assistant and coach. As a result:
   - Unit tests need no mocks.
   - The iOS app gets the same logic through JavaScriptCore.
   - Performance tests run on synthetic data without a database.
7. **Store inputs, recompute outputs.**
   - Personal records, recovery scores, insights and simulation results are not stored, so a corrected set or a deleted meal is reflected everywhere immediately.
   - What *is* stored is what can't be recomputed: the user's choices (goals, plans, templates, recipe versions, insight feedback).
8. **Make history immutable in the database, not only in the UI.** Database triggers (append-only goal revisions, immutable recipe versions) mean a bug in a future client can't rewrite the past. They are bypassed only by the restore path, which sets an explicit transaction flag.
9. **Additive migrations keep old clients working.** No V2 column was renamed or dropped. New columns have defaults, and the write allowlist grew but kept its shape.

## Performance

10. **Measure on realistic sizes before optimising.**
    - The 10-year synthetic dataset showed the yearly review taking 8 seconds. The cause was a quadratic pattern: it called a 28-day window function 365 times, each time over the whole history.
    - Narrowing each call to its own window brought it to 121 ms, with identical results (the same tests pass).
    - The other hot spots (exercise matching, PR grouping) were found the same way. None was where it was assumed to be.
11. **Memoise at the boundary of an expensive pure function.**
    - `matchExercise` was called once per set, more than 40 k times over 10 years, with about 50 distinct names.
    - A bounded cache made it effectively free.

## Testing

12. **Flaky e2e tests are usually real races.**
    - The theme test failed because the page reloaded before the cloud save finished. The test was right to fail, and the fix was to wait for the saved state.
    - Account deletion on WebKit raced the navigation that followed.
    - Neither was solved by adding retries.
13. **Small viewports find real bugs.**
    - Adding a 320 px project found three screens that overflowed horizontally: a long environment variable name, a 3-column grid, and a non-wrapping row.
    - 375 px and the tablet project found none.
14. **Each browser engine finds something different.**
    - Firefox exposed that Zod's JIT probe uses `new Function`, which violates the CSP. It also showed that the service worker's cache-first branch needed a `.catch`.
    - Chromium showed neither.
    - Running three engines is cheap insurance.
15. **When a check can't be run, say so.** Physical iPhone verification was not possible here. The docs say so everywhere instead of implying it was done.

## Product and ethics

16. **Explainability makes deterministic code feel smart.** An insight that says "based on 21 days, 15 with complete logs, 90% range ±110 kcal" earns more trust than a confident number. Users can check it, so it has to be right.
17. **Refuse to invent.** Paneer and chapati aren't in USDA SR Legacy. The honest answer was recipes and labels, not made-up numbers.
18. **Never change targets automatically.** The maintenance estimate only *suggests* a change. The user confirms in a dialog that shows the evidence.
