# EVOLV V3: Cost analysis

## Summary

V3 adds **no paid service, AI API, model or key**. Every intelligence feature is deterministic code running on the user's device:

- the food parser, optimizer and search
- adaptive maintenance, plateau detection and forecasts
- recovery, patterns and the simulator
- the assistant, the coach and the reviews

The app works fully with no AI key, because it never had one. The V2 Gemini flow is a copy-and-paste the user does in their own Gemini account. EVOLV calls nothing.

This is **not** a claim of unlimited free use. The free tiers below have limits, and the providers can change them.

## Infrastructure

| Component | Plan | V3 impact | Limits to know about |
|---|---|---|---|
| GitHub Pages | Free (public repository) | The site grew from 2.9 MB to about 3.8 MB of static assets (`out/_next/static`) | 1 GB site size, a soft limit of 100 GB/month bandwidth, 10 builds/hour. Pages from private repositories need a paid GitHub plan. |
| GitHub Actions | Free minutes | The cloud-test job (Docker Supabase) is the slowest job; V3 added a few cloud tests | Unlimited minutes for public repositories; 2,000 min/month for private ones on the Free plan |
| Supabase | Free plan | 10 new tables and a few columns; no new functions run on a schedule | 500 MB database, 1 GB file storage (unused), 5 GB egress, 50k MAU, Realtime connection caps, **a project paused after about 7 days without activity**, no point-in-time recovery, rate-limited auth email |
| USDA food data | Public domain | Bundled once (87 KB) | None |
| Apple developer | Free account (on-device builds expire after 7 days) or Apple Developer Program, US$99/year | None | TestFlight and App Store distribution need the paid programme |

### Database growth (estimate)

Per-row sizes were measured on the local stack: for example, `food_entries` takes about 560 bytes per row including indexes. Using the PERFORMANCE.md synthetic rates (4 food entries a day, 4 sessions a week, daily health summaries, a weigh-in every other day):

- About 2–4 MB per user per year.
- Even 10 years for one user stays in the tens of megabytes, well under the 500 MB limit.

Apple Health samples are the largest variable, because how many there are depends on the user's devices. Settings → Cloud database shows the real size.

Idempotency records (`applied_requests`) are pruned after 2 days, so they don't build up.

### Egress

Screens load the account's records through RLS-protected queries. With years of history, the first load of a session transfers that history; roughly 1–3 MB per year of data is a reasonable estimate, not a measurement. Light daily use stays far below 5 GB/month. Pagination of the oldest history is listed as future work in FINAL_AUDIT.

## Optional local AI: evaluated, not adopted

| Option | Licence | Download | Memory | Verdict |
|---|---|---|---|---|
| WebLLM (for example Llama 3.2 1B or Qwen2.5 1.5B, q4) | Model-specific; Llama has the Llama Community License | About 0.8–1.2 GB | 1.5–2.5 GB of GPU memory; needs WebGPU | **Not adopted.** Too large for phones, uses a lot of battery, and the deterministic assistant already answers the spec's questions exactly |
| Transformers.js (small embedding or intent model) | Apache-2.0 runtime, model-specific weights | 20–100 MB | 100–300 MB | **Not adopted.** Fuzzy matching and synonym tables already parse intents; a model would add weight without improving accuracy on a closed set of 14 intents |
| Ollama or llama.cpp on the user's computer | MIT runtimes | GBs | GBs | **Not adopted.** Needs a local server, which the static site's CSP (`connect-src`) deliberately blocks |
| Apple Natural Language and Vision (on iPhone) | Part of iOS | 0 | Small | **Candidate for label OCR** (deferred; see FINAL_AUDIT) |

The figures are approximate, from published model sizes. None was measured in this project.

If a local model is added later, it must:

- be optional and opt-in, behind an explicit download
- only rephrase answers: every number must still come from the domain layer
- keep the CSP intact (WebLLM runs in the page, so it can)
