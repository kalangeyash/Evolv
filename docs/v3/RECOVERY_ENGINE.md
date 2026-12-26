# EVOLV V3: Recovery and sleep engine

The code is in `src/lib/recovery/`, built on the V2 Apple Health summaries in `src/lib/health/`. The screens are **Recovery** (`/recovery/`) and **Sleep & Wellness** (`/sleep/`).

> The recovery indicator summarises the user's own data compared with their own recent baseline. It is **not a medical or physiological measurement**, it has not been validated against any clinical outcome, and it diagnoses nothing. The screen says this.

```mermaid
flowchart LR
  HK[(health_samples<br/>sleep · resting HR · HRV)] --> SN[sleep.ts<br/>sessions, one source, no overlap]
  SE[(sleep_entries<br/>manual)] --> SN2[sleep-insights.ts<br/>manual overrides Health]
  SN --> SN2
  W[(wellness check-ins<br/>energy · soreness)] --> RI
  WS[(workout sessions<br/>daily minutes)] --> RI
  SN2 --> RI[recovery.ts<br/>robust z vs own 28-day baseline]
  RI --> UI[Recovery screen<br/>components · missing inputs · confidence]
```

## Inputs

| Component | Source | Baseline | Direction | Weight |
|---|---|---|---|---|
| Sleep duration | Manual entry, or Apple Health main session | Previous 28 days, at least 7 nights | More = better | 1 |
| Resting heart rate | Apple Health | Previous 28 days | Lower = better | 1 |
| HRV (SDNN) | Apple Health | Previous 28 days | Higher = better | 1 |
| Training load | Workout minutes per day (0 on rest days; unknown before the first logged workout) | Acute (7-day) ÷ chronic (28-day) mean | A ratio near 1 is usual; much higher means more strain | 0.75 |
| Energy (1–5) | Wellness check-in | Scale midpoint 3 | Higher = better | 0.75 |
| Soreness (1–5) | Wellness check-in | Scale midpoint 3 | Lower = better | 0.75 |

## How it works

1. **Personal baseline.** The median and 1.4826 × MAD of the previous 28 days. The value for the day itself is excluded, so a bad day doesn't move its own baseline.
2. **Component z-score.** The deviation from that baseline, signed so that positive means more recovered than usual, and clipped to ±3.
3. **Overall.** The weighted mean of whichever components are available, banded as below usual, usual or above usual.
4. **Missing inputs.** Each missing input is listed with its reason, for example "HRV: no readings in the last 28 days" or "Needs workout logs covering most of the last 4 weeks".
5. **Confidence.** Comes from how many physiological inputs are present. With none, only the self-ratings are shown and confidence is low.
6. **Window.** History is narrowed to the 28-day baseline window. On 10 years of data, the cost did not grow with history (PERFORMANCE.md).

## Sleep intelligence

**Avoiding double counting** (`health/sleep.ts`, from V2 and unchanged):

- Samples are grouped into sessions, with a gap of more than 90 minutes starting a new one. Each session uses one source: the one with stages, otherwise the one with the most sleep.
- Within that source, time is sliced at every sample boundary, and each slice counts once as its most specific stage.
- A day with no samples has no sleep record. It is never zero hours.

**V3 additions** (`sleep-insights.ts`):

- Per-night records. A manual entry overrides the Health figure; Health naps are kept separately.
- Average duration and its SD.
- Bedtime and wake-time consistency: the SD of clock minutes re-centred on noon, so times either side of midnight compare correctly.
- Short nights (under 6 h).
- Stage percentages that add up to exactly 100 (largest-remainder rounding).
- Nap days and average nap length.
- Comparisons of sleep with next-day training and activity go through the pattern engine (`patterns/hypotheses.ts`). They are reported as associations, with the statistical safeguards described there.

## Apple Health

There is no new HealthKit type in V3. The indicator uses the data V2 already syncs (sleep analysis, resting heart rate, HRV, steps and active energy). See [APPLE_HEALTH.md](APPLE_HEALTH.md) for what was audited and what was deferred.

## Tests

- `src/lib/recovery/recovery.test.ts`:
  - baseline math checked against a hand-computed median and MAD
  - direction of each component
  - ACWR thresholds
  - missing inputs and the minimum baseline size
  - the window does not depend on older history
  - sleep night precedence and clock consistency across midnight
- `src/lib/health/health.test.ts` (V2): overlapping sources and stage slicing.
- `e2e/app.spec.ts`: the Recovery screen renders without errors or horizontal overflow on all 8 browser projects.
