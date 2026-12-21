# Plan: Opt-in local browser-LLM assistant (ad-hoc visualizations & basic explanations)

- **Owning GitHub Issue/PR:** [Issue #60](https://github.com/brain-atlas/brain-atlas.github.io/issues/60)
- **Status:** **Implemented** — [Issue #60](https://github.com/brain-atlas/brain-atlas.github.io/issues/60) (M2 and M3 implemented; verification, Round-2 audits, and release evidence tracked in Issue #60; paired with [`.pi/plans/2026-12-21-renderer-structural-refactor-plan.md`](2026-12-21-renderer-structural-refactor-plan.md))
- **Decision / approval record:** User approved on 2026-12-21 (`Issue #60`): install `@wllama/wllama@4.1.0` from `https://registry.npmjs.org/` and vendor minimal MIT runtime primitives from `browser-llm-wasm@25fd058` into `src/llm/`; skip `FU-013` and 3rd lesson; autonomous M1–M3 with cross-provider Critic + Challenger audits; push `main` to `origin/main` after Final Success Audit pass with **no `v*` tag**.
- **Date:** 2026-12-21
- **Branch:** `main`

## Goal and user focus

Add an optional, fully client-side local LLM assistant powered by `@browser-llm-wasm/sdk` + Wllama v4 (`Q4_K_M` sharded GGUF weights) focused narrowly on:

1. **Ad-hoc visualizations:** translate natural-language user requests (e.g., "highlight the left optic radiation and hide V1") into fail-closed, GBNF-constrained canonical Atlas commands executed through the existing renderer command boundary and single `mniGroup` transform.
2. **Basic grounded explanations:** answer short orientation questions about the currently visible structures and fidelity status, **always** paired with a prominent inline disclosure warning that LLM output may contain mistakes (`AI-generated · may contain mistakes · unreviewed`).

Zero weight download, WASM compilation, or worker creation may occur until the user explicitly opts in.

## Explicit non-goals

- No server-side inference, telemetry upload, user accounts, or external API keys.
- No live PyTorch/encoder-decoder inference (see `docs/FUTURE_FEATURES.md` §3 for the separate offline Virtual Perturbation Lab idea).
- No autonomous generation or mutation of curated lessons, `public/data/entities.json`, `public/data/fidelity.json`, `docs/SCIENTIFIC_TRACEABILITY.md`, or `docs/lessons/*-validation.md`.
- No live CSP modification in `index.html` or `internal/standalone/handler.go` prior to the implementation PR.
- No remote loading of executable `wllama.wasm` from S3/CloudFront (WASM remains same-origin `'self'`).
- No `coi-serviceworker` shim on GitHub Pages without a separate security review.
- No modification of the separate `agent-browser-llm-wasm-models` stack (`EWBHF0EU0W2NP`).

## Security, CSP, and scientific-honesty guardrails

See [`docs/SECURITY_REVIEW.md`](../../docs/SECURITY_REVIEW.md) (*Opt-in local browser-LLM assistant and sharded model mirror — 2026-12-21*) for the full threat table (`L-8`–`L-11`) and verification commands. Key requirements carried into implementation:

- **Target CSP delta (apply only in the integration PR):**
  - `script-src 'self' 'wasm-unsafe-eval'` (no JS `eval`/`new Function`, no `blob:` scripts; `src/lesson/schema-validator.js` stays CSP-safe).
  - `worker-src 'self' blob:` (Wllama inference and OPFS storage workers).
  - `connect-src 'self' https://d1cnhgeb5miioy.cloudfront.net` (single pinned read-only mirror origin; no Hugging Face fallback by default; optional `localModelBlobs` zero-network load path).
- **Cross-origin isolation (`COOP`/`COEP`):**
  - Standalone Go binary: use `Cross-Origin-Opener-Policy: same-origin` + `Cross-Origin-Embedder-Policy: credentialless` (do **not** use unconditional `require-corp`, which breaks external HTTPS lesson `<img>` hosts lacking `CORP`).
  - GitHub Pages: remains non-isolated (1-thread CPU WASM or `shared-gpu` WebGPU).
- **OPFS privacy & storage hygiene:**
  - Public, credential-free URLs only (Wllama 4.1.0 can persist full URLs and query strings including `hfToken` into OPFS metadata/filenames even when `useCache: false`).
  - Ship a one-click OPFS cache-clear control showing estimated storage used.
- **Client-side integrity:** verify downloaded shard lengths and SHA-256 digests against pinned manifest metadata before loading into Wllama.
- **WebGL coexistence:** `shared-gpu` or `cpu-only` mode, `n_parallel: 1`, bounded `idleUnloadMs`, and immediate session unload on `webglcontextlost`.
- **Scientific honesty & mistake disclosure:**
  - Every generated explanation renders the persistent inline label: **`AI-generated · may contain mistakes · unreviewed`**.
  - `CommandAgent` emits only allowlisted commands targeting validated entity IDs; invalid or hallucinated IDs fail closed without altering the rendered scene.
  - Explanations cite only grounded viewer metadata and never imply measured axonal direction, firing rates, or unlabelled schematic accuracy.
  - `Draft` lesson lifecycle status remains distinct from geometry/activity fidelity categories.

## Deployed sharded model mirror (`us-east-1`, 2026-12-21)

Provisioned via [`docs/deployment/s3-models-stack.yaml`](../../docs/deployment/s3-models-stack.yaml) under account `758968332207` with mandatory `aws-agent` tags (`ManagedBy=agent`, `Project=brain-atlas`, `Environment=prod`, `CreatedBy=t3-antigravity`, `Owner=hays`, `TTL=persistent`).

| Resource | Value |
|---|---|
| CloudFormation stack | `agent-brain-atlas-models` (`CREATE_COMPLETE`) |
| Resource Group | `agent-project-brain-atlas` (`us-east-1`) |
| Private S3 bucket | `agent-brain-atlas-models-758968332207` (BPA all true, `AES256`, `BucketOwnerEnforced`) |
| CloudFront distribution | `E2N2QBV5FZPOD5` (`d1cnhgeb5miioy.cloudfront.net`, OAC SigV4, `/models/*` only) |
| `ModelsBaseUrl` | `https://d1cnhgeb5miioy.cloudfront.net/models` |
| Response headers policy | `agent-brain-atlas-cors-corp` (`ACAO: *`, `CORP: cross-origin`, `nosniff`, `ExposeHeaders: ETag, Content-Length, Content-Range, Accept-Ranges`) |

### Uploaded model inventory

| Model ID | Tier / Role | Verified license & notice files | Shards | Total bytes | `firstShard` | `manifest.json` SHA-256 |
|---|---|---|---:|---:|---|---|
| `qwen3-1.7b` | Primary default (`balanced`, `unsloth/Qwen3-1.7B-GGUF`, source SHA-256 `b139949c5bd74937ad8ed8c8cf3d9ffb1e99c866c823204dc42c0d91fa181897`) | Apache License 2.0 (`LICENSE` `832dd9e00a68dd83b3c3fb9f5588dad7dcf337a0db50f7d9483f310cd292e92e`, `CHANGES.txt` `e006152a44e6f54f5a6699b0d2221f3695568c6e553ae5dc88e1f393d902a1bf`) | 16 | `1107411424` | `Qwen3-1.7B-Q4_K_M-00001-of-00016.gguf` | `57ab97232dbc671791adca36584ebc832544f39f051f0d31eb704eb8f339889f` |
| `lfm2.5-1.2b` | Fast CPU tier (`cpu-fast`, `LiquidAI/LFM2.5-1.2B-Instruct-GGUF`) | LFM Open License v1.0 (`$10M` commercial cap; `LICENSE` `5188f2b355da20647257a3156db5834c794e5fb5e6d8dc4d4cdbb3180e75b85b`, `CHANGES.txt` `33f6c6064ad976c9c7733b50ac6caf17007e79ec89f532df9474e31e36fa6516`) | 11 | `730896448` | `LFM2.5-1.2B-Instruct-Q4_K_M-00001-of-00011.gguf` | `57f92f3064f8f76c6f0ff78596ef797aeaa36e01d82cbb087fc7ece9ea6208d9` |

Cost monitoring (deployed 2026-12-21):
- CloudWatch daily-egress alarm `agent-brain-atlas-daily-egress-alarm` (`AWS/CloudFront`, `BytesDownloaded` `Sum` over `86400` s > `32212254720` bytes / `30 GiB/day` ≈ `900 GiB/mo`) → SNS topic `agent-brain-atlas-cdn-alerts` (`arn:aws:sns:us-east-1:758968332207:agent-brain-atlas-cdn-alerts`; email subscription **confirmed**).
- Dollar-denominated `$5/mo` AWS Budget `agent-brain-atlas-cloudfront-cost` (`Service: Amazon CloudFront`, `$5.00` USD monthly, `ACTUAL > 50%/80%/100%` and `FORECASTED > 100%`, `HEALTHY`, actual `$0.00`, all 6 mandatory tags) is **live and verified** as of 2026-12-21 (created from an admin session because `AgentWorkloadBoundary` denies `budgets:ModifyBudget`; keep `EnableCloudFrontBudget=false` on the CloudFormation stack to avoid name collision). Existing account-wide `$50/mo` `agent-monthly-cost-guardrail` remains active.
- `aws-agent activate-cost-tags` reported all six mandatory tags as `Pending ingestion`; re-run after ~24h once AWS Billing ingests them.
- Cloudflare R2 (`$0` egress, paired with a `$5/mo` Cloudflare Dashboard billing alert if migrated later) remains the fallback mirror if egress approaches `$5/mo`.

## Completed prep and remaining gates

- **Done (2026-12-21):**
  - Primary-source license verification for `qwen3-1.7b` (Apache 2.0), `lfm2.5-1.2b` (LFM Open License v1.0, `$10M` commercial cap, §1 separability, §4(a)–(b), §11 termination), `@wllama/wllama@4.1.0` & `llama.cpp` (MIT), and `@browser-llm-wasm/sdk@0.1.0` (MIT, root & `packages/sdk/LICENSE` present at `25fd058`).
  - Verbatim `LICENSE` and §4(b) `CHANGES.txt` uploaded to both S3 model prefixes and verified live via CloudFront (`HTTP 200`, matching SHA-256, `text/plain; charset=utf-8`, `nosniff`, `CORP: cross-origin`, `ACAO: *`).
  - CloudWatch daily-egress alarm (`agent-brain-atlas-daily-egress-alarm`), SNS topic (`agent-brain-atlas-cdn-alerts`, **confirmed**), and live `$5/mo` CloudFront AWS Budget (`agent-brain-atlas-cloudfront-cost`) deployed and verified.
  - Upstream `browser-llm-wasm@25fd058` completed `FU-001`–`FU-008`, `packages/sdk/LICENSE`, and strict-CSP E2E. Because it has no git remote / npm publish yet, Brain Atlas installs `@wllama/wllama@4.1.0` from `registry.npmjs.org` and vendors the minimal MIT runtime primitives into `src/llm/`.
  - Tracking issue opened: [Issue #60](https://github.com/brain-atlas/brain-atlas.github.io/issues/60).
- **Remaining operational follow-up (non-blocking for code):**
  1. Re-run `aws-agent activate-cost-tags` after ~24h once AWS Billing ingests the 6 tag keys.
- **Included in M3 integration:**
  1. Update `THIRD_PARTY_NOTICES.md` (verbatim MIT notices for `@wllama/wllama@4.1.0`, `llama.cpp`, and vendored `browser-llm-wasm@25fd058`) and `DATA_LICENSES.md` (`qwen3-1.7b` Apache 2.0 + `lfm2.5-1.2b` `$10M` commercial cap & §5(c) exemption), plus surface the `$10M` cap in the opt-in model selector.

## Phased implementation plan (after approval)

### Phase 1 — Opt-in loader, CSP update, integrity verifier, and cache control (M2)
- Install `@wllama/wllama@4.1.0` from `https://registry.npmjs.org/` (`npm install --save @wllama/wllama@4.1.0`) and vendor minimal MIT runtime primitives from `browser-llm-wasm@25fd058` into `src/llm/`; bundle `wllama.wasm` same-origin with `compatWasmUrl: null`.
- Apply the target CSP delta in `index.html` and `internal/standalone/handler.go` (plus standalone `COOP: same-origin`, `COEP: credentialless`, and `.wasm` → `application/wasm`).
- Implement pinned manifest SHA-256 verification before passing weights to Wllama, explicit opt-in download UI (showing download size and `models/*` origin), `shared-gpu`/`cpu-only` caps, `webglcontextlost` unload, and one-click OPFS cache clear.
- Verify no network requests, workers, or WASM downloads occur before opt-in.

### Phase 2 — Fail-closed ad-hoc visualization commands
- Wire `CommandAgent` with GBNF grammar constrained to the viewer's existing allowlisted command schema and stable entity IDs (never raw prose parsing or Three.js mutation).
- Route accepted commands through the existing Atlas snapshot/controller path with easy Undo / Reset to previous view.
- Unit-test invalid, hallucinated, or out-of-range outputs failing closed without modifying renderer state.

### Phase 3 — Basic grounded explanations and verification
- Feed compact read-only state summaries (active entities, hemisphere state, fidelity labels, and disclaimer context) into the explainer prompt.
- Render outputs via text nodes only, permanently headed by **`AI-generated · may contain mistakes · unreviewed`**, with zero persistence across reloads.
- Run `npm test`, `npm run check:lessons`, `npm run build:publish` (verifying zero `__view`/`__lesson`/lifecycle leaks and CSP headers), `CGO_ENABLED=0 go test ./...`, and Playwright E2E covering strict CSP, no-opt-in zero-traffic baseline, `localModelBlobs`, `CommandAgent` fail-closed behavior, WebGL coexistence, and external HTTPS lesson `<img>` rendering under standalone `COEP: credentialless`.
- Update `README.md`, `docs/ARCHITECTURE.md`, `THIRD_PARTY_NOTICES.md`, and `DATA_LICENSES.md` in the same PR.

## Documentation and provenance impact

- **Mirror prep record:** added `docs/deployment/s3-models-stack.yaml` and initial security framing.
- **M2/M3 integration (implemented):** updated `README.md`, `docs/ARCHITECTURE.md`, `docs/SECURITY_REVIEW.md`, `internal/standalone/SPEC.md`, `src/ui/SPEC.md`, `THIRD_PARTY_NOTICES.md`, `DATA_LICENSES.md`, and `AGENTS.md` to match the implemented runtime, CSP, standalone isolation, model notices, and honesty disclosures. Final verification and audit records live in [Issue #60](https://github.com/brain-atlas/brain-atlas.github.io/issues/60).
