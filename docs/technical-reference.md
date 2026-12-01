# 기술 참고서 (Atlas Service MVP)

Atlas Service is a runnable web MVP for the `아틀라스` research project. It demonstrates a genre-general, writer-centered web novel creation workspace for planning, Story Bible canon memory, draft review, scene simulation, reader signal triage, context inspection, and submission package export.

## Run

```bash
npm install
npm run dev
```

Open `http://localhost:3000`.

For a Docker-first local full-stack run:

```bash
npm run docker:local:up
npm run qa:local:docker
```

This starts the app, PostgreSQL + pgvector, a migration job, and MinIO as the local S3/R2-compatible source asset store. It intentionally does not require production Neon, R2, HTTPS deployment, OIDC, or restore-drill URLs.

If port `3000` is already occupied, use:

```bash
ATLAS_LOCAL_APP_PORT=3001 ATLAS_E2E_BASE_URL=http://localhost:3001 npm run docker:local:up
ATLAS_LOCAL_APP_PORT=3001 ATLAS_E2E_BASE_URL=http://localhost:3001 npm run qa:local:docker
```

## Oracle Cloud Demo

The repository includes a single-VM Oracle Cloud deployment with Caddy HTTPS, PostgreSQL + pgvector, MinIO, persistent Atlas 2 projects, OCR scheduling, backup, and restore scripts.

Start with:

```bash
cp .env.oracle.example .env.oracle
npm run oracle:config
npm run oracle:up
```

Read [`deploy/oracle/README.md`](../deploy/oracle/README.md) before provisioning the VM. It contains the OCI shape, ingress rules, Ubuntu bootstrap, DNS, secret generation, deployment, verification, backup, restore, and update procedure.

For a shared beta demo, set a server-side access token:

```bash
ATLAS_BETA_ACCESS_TOKEN="replace-with-random-token" npm run dev
```

When the web UI is opened against a beta-protected server, enter the same token in `작품 홈 -> 베타 접근`. The browser stores it under `atlas-service-beta-token-v1` and sends it as `Authorization: Bearer ...` for workspace, upload, and canon persistence calls.

Set `작품 홈 -> 서버 workspace -> 작가/팀 ID` and `작품 ID` before loading or saving. The browser stores them under `atlas-service-tenant-v1` and `atlas-service-workspace-id-v1`, then sends `X-Atlas-Tenant` and `X-Atlas-Workspace` on server workspace calls.

## Verify

```bash
npm test
npm run build
npm run lint
npm run e2e:smoke
npm run ocr:worker:run
npm run ocr:scheduler:run -- --max-ticks=1 --json
npm run ops:runbook:report
npm run ops:restore-drill:report
npm run ops:env-handoff:report
npm run ops:remaining-work:audit
npm run ops:payment-ledger:export
npm run qa:local:docker:report
npm run qa:local:docker
npm run model:calibration:report
npm run qa:deepseek:report
npm run qa:deepseek:evidence
npm run qa:production:report
npm run qa:production:evidence
npm run qa:beta:report
npm run qa:beta:preflight:evidence
npm run qa:beta:evidence
```

`npm run ops:payment-ledger:export` requires `ATLAS_PAYMENT_LEDGER_WEBHOOK_URL`; without it, the command intentionally returns `not-ready` and exits non-zero without fetching `/api/ops`.

## Current Scope

- Works without external LLM keys.
- Starts a new writer workspace from one natural-language topic through `작품 홈 -> 주제 한 줄로 시작` and `POST /api/project/start`.
- Infers a genre preset from the topic so fantasy, romance, mystery, BL, martial arts, and other genres share the same general workflow without forcing the BL demo conventions.
- Preserves generated/imported source provenance with deterministic evidence spans (`sourceSpanIds`, offsets, hashes, summaries, and rights status) for grounded context packets.
- Imports `.txt`, `.md`, `.docx`, `.pdf`, and `.hwpx` uploads into extracted source text for MVP canon candidate extraction. DOCX/HWPX use zipped XML extraction; extractable PDFs use literal text, while scanned PDFs and image uploads can be queued for the durable OCR worker.
- Marks canon facts as `needs_revalidation` when a stored source with the same ID is rewritten with changed text or span hashes.
- Uses deterministic local analysis in `src/lib/atlas-engine.ts`, including canon candidate extraction for clue links, knowledge-state limits, alibi gaps, relationship/emotion state, and foreshadowing payoff notes.
- Lets writers edit or merge extracted canon candidates before approval while preserving evidence span provenance, confidence, and tags.
- Carries candidate edit/merge audit trails and records them as redacted `canon.candidate.edited` / `canon.candidate.merged` events when a writer persists the final decision.
- Uses a local hybrid memory layer in `src/lib/atlas-memory.ts` that combines exact/tag search, vector-style similarity, and canon graph expansion.
- Classifies canon graph edges into narrative roles such as relationship, event, location, object, secret, knowledge state, foreshadowing, or generic.
- Adds query-aware `ContextPacket.retrievalPlan` and `ContextPacket.contextBudget` metadata so each answer path records planned retrieval methods, uncertainty policy, priority rules, included source IDs, and clipped source IDs.
- Expands `ContextPacket` with `timeline:*` and `summary:*` synthetic sources when relationship, planning, or synopsis queries require timeline/summary context in addition to exact/vector/graph evidence.
- Uses a DeepSeek-only model router in `src/lib/atlas-model-router.ts`: V4 Flash for lightweight exploration and V4 Pro for hard planning/review tasks, plus local fallback.
- Records model-run telemetry with latency, estimated cost, attempts, failed attempts, fallback use, and token usage when a provider returns it.
- Persists redacted model usage events to a durable ledger in file or PostgreSQL mode and uses that ledger for workspace cost-cap checks.
- Uses a role-separated agent harness in `src/lib/atlas-agent-harness.ts`; agents cannot mutate canon outside writer approval and every run is checked by `src/lib/atlas-evaluator.ts` for schema, evidence grounding, and canon contradiction risk.
- Detects unsupported freeform factual claims in submission-package output, review evidence, scene dialogue candidates, and reader comment surfaces by comparing generated sentences against the active `ContextPacket`.
- Ships a deterministic quality regression set in `src/lib/atlas-quality-regression.ts` for grounded claims, unsupported claims, and fallback cost budget checks.
- Rate-limits and cost-caps `/api/agent` by tenant/workspace to protect beta model costs and audited AI execution.
- Accepts redacted beta feedback and error reports through `/api/feedback` without storing manuscript text or contact email in audit payloads.
- Supports tenant/workspace-scoped persistence via `X-Atlas-Tenant` and `X-Atlas-Workspace` headers.
- Selects local JSON storage by default and PostgreSQL storage when `DATABASE_URL` is configured.
- Stores raw imported/uploaded source assets to local files by default and S3/R2-compatible object storage when `ATLAS_OBJECT_STORAGE_BUCKET` is configured.
- Supports an optional beta access guard through `ATLAS_BETA_ACCESS_TOKEN` for all manuscript/workspace/AI APIs.
- Supports optional signed project access tokens through `ATLAS_PROJECT_ACCESS_MODE=signed-token`.
- Supports optional revocable session access through `ATLAS_PROJECT_ACCESS_MODE=session`, HMAC key rotation, local file revocation, and PostgreSQL-backed session revocation.
- Supports provider-neutral OIDC login routes that exchange authorization codes for Atlas session cookies.
- Supports logout through `/api/auth/logout`, which revokes the current Atlas session and clears the HttpOnly session cookie.
- Supports owner-only project membership administration through `/api/memberships` and the browser `접근 관리` panel.
- Exposes a redacted deployment readiness report through `/api/ready`.
- Exposes a redacted operator summary through `/api/ops` and the browser `접근 관리` panel with usage, provider cost lines, fallback rate, monthly cap utilization, and audit event counts.
- Supports confirmed workspace deletion through `DELETE /api/workspace` with tenant/workspace confirmation.
- Records redacted append-only audit events for workspace saves, canon decisions, and agent runs.
- Starts from a genre-general blank project by default; specific works, including BL/women-oriented examples, are created only when the writer enters that topic or imports that source material.
- Persists imported source evidence and approved writer canon through a storage port for MVP continuity.
- Rejects empty source imports/uploads and caps source text size before extraction to protect beta memory and storage paths.
- Provides a context retriever port with local default retrieval, PostgreSQL retrieval over indexed sources/canon graph edges, and optional pgvector semantic source retrieval.
- Provides a Story Bible view that organizes characters, approved canon, knowledge-state rules, relationship/emotion state, foreshadowing, and source evidence without mutating canon.
- Lets writers filter the Story Bible source ledger by source kind so evidence review stays usable as a project grows.
- Shows an advanced genre planning rubric in the Story Bible so each preset has writer-facing criteria, strong signals, risk signals, and revision prompts without making Atlas genre-specific.
- Shows a genre expectation and taboo-turn review inside the Story Bible from the inferred preset, while keeping the core workflow genre-general.
- Builds a genre-neutral relationship/emotion timeline using internal axes such as trust, suspicion, conflict, debt, secret, and power balance, surfaced as evidence-backed notes rather than game-like meters.
- Highlights different relationship/emotion axes by inferred or selected genre preset inside the Story Bible.
- Builds a foreshadowing ledger with setup, callback, payoff, risk, related characters, and warning notes for delayed or under-specified payoff.
- Applies genre-specific foreshadowing density and setup-to-payoff timing policies from `GenrePreset.foreshadowing`, and shows those criteria in the Story Bible.
- Connects foreshadowing ledger risk to the planning board as writer-facing callback/payoff action suggestions.
- Exposes the same Story Bible over `GET /api/bible` for external clients and deployment smoke tests.
- Generates a submission package with logline, planning intent, synopsis, world/settings, genre-adaptive emphasis, character sheet, episode plan, approved canon, writer-selected sample manuscript text, and an IP expansion brief.
- Returns a document-conversion-friendly `atlas.export.markdown.v1` markdown contract with a genre-specific `submissionTemplate` and a platform-specific `platformPreset` for generic web novel submission, CP review, serial launch, public proposal, or open serial workflow checklists.
- Provides a writer-readable Context Packet Inspector that separates retrieval plan, source evidence, canon facts, risk notes, budget/clipped sources, and raw JSON for debugging.
- Lets writers filter Context Packet Inspector evidence by retrieval method (`exact`, `vector`, `graph`, `timeline`, or `summary`).
- Provides source span drill-down in Context Packet Inspector, including span text, offsets, rights status, summary, and hash.
- Provides Character Card V2, legacy community character card, SillyTavern-style, and RisuAI-style lorebook interop helpers plus a browser import panel that imports external card/lorebook data as non-canon candidates with IP/approval warnings, and export Atlas characters as `atlas_writer_character_profile`.
- Compares non-canon scene candidates by writer-facing strengths, genre fit, canon risk, and selection guidance rather than swipe/regenerate UX; Scene Lab supports `의심`, `후회`, `보호`, `갈등`, `단서`, and `화해` tone presets.
- Lets writers send only the selected scene candidate to the draft or to the canon candidate queue; canon still requires explicit writer approval.
- Adds market/reference signals in the Reader panel: genre preset tags, copy candidates, opening-hook notes, and a policy that reader/market signals do not automatically decide creative direction.
- Supports writer opt-in reader data import through `POST /api/reader`; Atlas accepts writer-provided comment JSON/CSV, stores it in the workspace, classifies signals, and writes only redacted import metadata to audit logs.
- Generates a redacted operations runbook through `npm run ops:runbook:report`, covering monthly restore drill checklist, OCR scheduler wiring, and `atlas.payment_ledger.v1` handoff without storing secrets, raw manuscript, prompts, or contact email.
- Generates a redacted beta environment handoff through `npm run ops:env-handoff:report`, listing the remaining GLM/Z.ai, Neon pgvector, R2/S3, deployment, restore, OCR, and optional billing inputs without secret values.
- Generates a redacted remaining-work audit through `npm run ops:remaining-work:audit`, separating completed local gates and remaining external beta blockers for the genre-general Atlas service without storing raw database URLs, prompts, manuscript text, or secret values.
- Sends the redacted `atlas.payment_ledger.v1` ledger to an optional external billing webhook through `npm run ops:payment-ledger:export`; the command posts only the ledger payload, never prompt text, manuscript text, contact email, beta token, or webhook token.
- Generates a redacted model calibration artifact through `npm run model:calibration:report`, covering continuity knowledge leak, character voice drift, unsupported export claims, and clean review false-positive checks without storing provider raw output or prompts.

## Product Modules

- Project Home
- Story Bible
- Serial Beat Compiler
- Draft Room Review
- Non-Canon Scene Lab
- Reader Signal Inbox
- Market Reference Signals
- Submission Package
- Context Packet Inspector
- Project Access Management
- Deployment Readiness
- Hybrid Memory Fabric diagnostics
- Agent Harness and Model Router diagnostics
- Character Card / Lorebook Interop
- OIDC Login and Session Guard

## API

- `GET /api/health`
- `GET /api/ready`
- `GET /api/ops`
- `GET /api/auth/oidc/start`
- `GET /api/auth/oidc/callback`
- `POST /api/auth/logout`
- `GET /api/memberships`
- `PUT /api/memberships` with `{ "userId": "provider-user", "email": "writer@example.com", "role": "writer" }`
- `DELETE /api/memberships?userId=provider-user`
- `POST /api/import` with `{ "label": "작가 메모", "text": "인물 아린은 기억을 잃은 마법사다.", "persist": true }`
- `POST /api/upload` as `multipart/form-data` with `file`, optional `label`, and optional `persist=true`
- `GET /api/ingestion/jobs`
- `POST /api/ingestion/worker`
- `POST /api/project/start` with `{ "topic": "탑을 오르는 마법사가 사라진 스승의 일지를 발견하며 왕국의 금기를 추적하는 판타지", "persist": true }`
- `GET /api/workspace`
- `PUT /api/workspace` with `{ "sources": [], "canonFacts": [] }`
- `DELETE /api/workspace` with `{ "confirm": "tenant-id/workspace-id" }`
- `POST /api/canon` with `{ "source": {}, "candidate": {}, "decision": "approve", "persist": true }`
- `GET /api/canon/review`
- `POST /api/canon/review` with `{ "candidateId": "candidate-1", "decision": "needs_changes", "reviewerRole": "writer", "comment": "요약 코멘트" }`
- `GET /api/bible`
- `POST /api/context` with `{ "query": "회귀 사실을 누가 알고 있는가?" }`
- `POST /api/agent` with `{ "task": "continuity_review", "writerInput": "원고 초안" }`
- `POST /api/agent` for export with `{ "task": "export_package", "writerInput": "제출 패키지 생성", "selectedDraft": "작가가 선택한 샘플 원고", "platformPresetId": "cp-review" }`
- `GET /api/audit`
- `POST /api/review` with `{ "draft": "원고 초안" }`
- `POST /api/review` batch mode with `{ "drafts": [{ "episode": 1, "title": "1화", "text": "회차 원고" }] }`
- `POST /api/scene` with `{ "tone": "의심" }`
- `GET /api/reader`
- `POST /api/reader` with `{ "provider": "naver-series", "importMode": "writer-opt-in", "comments": [{ "externalId": "comment-1", "episode": 3, "text": "설정 오류 같아요." }] }`
- `GET /api/export`
- `GET /api/export?format=pdf`
- `GET /api/export?format=docx`
- `POST /api/export` with `{ "selectedDraft": "작가가 선택한 샘플 원고", "platformPresetId": "serial-launch" }`
- `POST /api/export` also accepts `"platformPresetId": "naver-proposal"` or `"munpia-serial"` for public proposal and open serial workflow specs.
- `POST /api/feedback` with `{ "category": "bug", "area": "context", "severity": "high", "message": "문제 설명", "contactEmail": "optional@example.com" }`

Workspace-aware APIs accept `X-Atlas-Tenant` and `X-Atlas-Workspace`. `bible`, `context`, `agent`, `review`, `scene`, `reader`, and `export` merge the selected workspace patch with the demo project before producing results.

`/api/project/start` is the recommended open-mode owner flow for a fresh local demo. It accepts a one-line topic, routes the low-cost project genesis task to DeepSeek when `DEEPSEEK_API_KEY` is available, falls back locally when the provider is unavailable, and returns a full `WorkspacePatch` with generated project metadata, source evidence, planned canon, episode beats, foreshadowing, and reader-seed comments. When `persist=true`, the patch is saved to the selected workspace and audit logs store only redacted metadata.

Project genesis is genre-general. The service infers a preset such as `fantasy`, `mystery`, `romance`, `bl`, or `game-fantasy` from the submitted topic and stores it as `project.genrePresetId`. BL/women-oriented conventions are used only when the topic or preset explicitly calls for them.

Every generated topic source and imported writer source can include `spans` with deterministic IDs, source offsets, a hash, a short summary, and a `rightsStatus`. Canon candidates and approved canon can carry `sourceSpanIds`, allowing context answers and future review UI to point back to specific evidence ranges instead of only a whole source file.

`/api/canon` requires a valid candidate with non-empty `id`, `subject`, `predicate`, `object`, `sourceId`, `evidence`, and a `tags` array. `decision` must be either `approve` or `reject`; unsupported values return HTTP `400` before storage or audit writes.

`/api/context` rejects queries over `ATLAS_MAX_CONTEXT_QUERY_BYTES`, which defaults to `20000` UTF-8 bytes. `/api/review` rejects drafts over `ATLAS_MAX_REVIEW_DRAFT_BYTES`, which defaults to `200000` UTF-8 bytes. Batch review applies the same per-draft limit before reading workspace storage. Both checks run before workspace storage reads and retrieval or review work.

`/api/scene` accepts only `의심`, `후회`, `보호`, `갈등`, `단서`, or `화해` as `tone`. Unsupported tone values return HTTP `400` before workspace storage reads.

When `persist=true` is used on `import` or `upload`, the source evidence is stored in the selected workspace and the raw source text is copied to the source asset store even if no canon candidates are extracted. Canon facts still require explicit writer approval through `/api/canon`.

`/api/import` and `/api/upload` reject empty text before extraction. They also reject source text over `ATLAS_MAX_SOURCE_TEXT_BYTES`, which defaults to `1000000` UTF-8 bytes when unset or invalid.

Scanned PDF and image uploads return HTTP `202` as OCR ingestion jobs. With `persist=true`, Atlas stores the raw upload bytes outside the monitor JSON, records a durable job under the selected tenant/workspace, and returns a redacted job object with `monitor: "/api/ingestion/jobs"` and `worker: "/api/ingestion/worker"`. `GET /api/ingestion/jobs` lists status, attempts, retry policy, result counts, scheduler hints, concurrency slots, throughput tuning guidance, and dead/stale-job alerts without exposing raw asset paths or manuscript bytes. `POST /api/ingestion/worker` runs one queued/failed OCR job, renders scanned PDFs with `pdftoppm`, extracts text with `tesseract`, persists the extracted source through the active workspace storage adapter, and moves exhausted failures to `dead`.

For cron or queue-based operation, `npm run ocr:worker:run -- --max-cycles=3 --json` polls `/api/ingestion/jobs`, follows its scheduler hints, calls `/api/ingestion/worker` while slots are available, and stops when the queue is drained or busy. The non-JSON report prints estimated drain cycles, recommended concurrency, and the current throughput recommendation. Set `ATLAS_OCR_ALERT_WEBHOOK_URL` to send redacted dead/stale-job alerts to an external alert receiver.

For Docker/local worker operation without a managed cron scheduler, `npm run ocr:scheduler:run -- --interval-ms=300000 --json` runs the OCR worker runner repeatedly. Use `--max-ticks=N` for bounded smoke tests or one-shot supervision. The daemon report uses `atlas.ocr_scheduler_daemon.v1`, records tick status and worker-run counts, and redacts token-like or manuscript-like error text.

The local import extractor recognizes genre-general explicit planning sentences and common demo-planning sentences such as:

- `인물 아린은 기억을 잃은 마법사다.`
- `장소 은빛 도서관은 마법 계약이 보관되는 곳이다.`
- `사건 붉은 달 사건은 왕국의 금기를 공개한 참사다.`
- `장르는 정통 판타지 미스터리다.`
- `인물 아린은 기억을 잃은 마법사다.`
- `장소 은빛 도서관은 마법 계약이 보관되는 곳이다.`
- `사건 붉은 달 사건은 왕국의 금기를 공개한 참사다.`
- `4화 기준 아린과 카엘의 관계는 신뢰와 의심이 동시에 상승한다.`
- `은빛 열쇠는 8화에서 도서관 금고 출입 권한으로 회수된다.`

In the browser import queue, writers can review evidence span IDs and confidence per candidate, filter by candidate state, edit or merge candidates before approval, inspect edit/merge diff history without raw manuscript text, and bulk-approve all current candidates when the imported source is already clean enough.

## Workspace Persistence

The MVP writes server-side workspace state to `data/workspaces/default.json` by default. Override this path with `ATLAS_WORKSPACE_PATH` when running tests, demos, or separate local workspaces.

For tenant/workspace-scoped beta demos, set `ATLAS_WORKSPACE_ROOT` and pass headers on workspace-aware APIs. If `ATLAS_BETA_ACCESS_TOKEN` is configured, also pass `Authorization: Bearer ...` or `X-Atlas-Beta-Key`.

```bash
curl -H "X-Atlas-Tenant: writer-a" \
  -H "X-Atlas-Workspace: new-project" \
  -H "Authorization: Bearer replace-with-random-token" \
  http://localhost:3000/api/workspace
```

Scoped workspace files are stored at:

- `ATLAS_WORKSPACE_ROOT/tenants/{tenant}/workspaces/{workspace}.json`
- `ATLAS_WORKSPACE_ROOT/tenants/{tenant}/audit/{workspace}.jsonl`

If no tenant headers are present, `ATLAS_WORKSPACE_PATH` remains the legacy override for tests and single-workspace demos.

The browser MVP defaults to `writer-local/new-project`; multiple beta writers should still choose a unique writer/project scope before saving shared work.

`review`, `scene`, and `reader` responses include a `workspace` metadata block so beta operators can verify which project scope was used without exposing manuscript text.

The browser Draft Room includes both single-draft review and an episode-sized batch review panel. Writers can paste multiple chapter blocks separated by blank lines, run 회차별 검수, and inspect per-episode issue counts, severity totals, and batch recommendations without switching to a game-like quest view. Speaker-labeled dialogue is also checked against character `voiceAnchors` so the review can flag likely character voice drift before export.

The browser Submission Package tab includes a 제출 양식 preset selector. `generic-webnovel`, `cp-review`, and `serial-launch` presets add writer-facing platform checklists and ordering while still using only confirmed canon and the selected draft.

The local workspace store is intentionally narrow: it persists imported source evidence and writer-approved canon facts. Raw source text is also copied into the source asset store so production deployments can keep manuscript assets outside the workspace patch contract.

## Storage Modes

Without `DATABASE_URL`, Atlas uses the local JSON workspace store:

- workspace patches: `ATLAS_WORKSPACE_ROOT/tenants/{tenant}/workspaces/{workspace}.json`
- audit events: `ATLAS_WORKSPACE_ROOT/tenants/{tenant}/audit/{workspace}.jsonl`

With `DATABASE_URL`, Atlas selects the PostgreSQL storage adapter in `src/lib/atlas-storage.ts`. The adapter stores workspace patches in `atlas_workspaces` and audit streams in `atlas_audit_events`, scoped by `tenant_id` and `workspace_id`.

For localhost QA, Atlas ships a Docker PostgreSQL + pgvector service:

```bash
npm run db:up
npm run db:migrate
npm run dev:docker
```

This starts `pgvector/pgvector:pg16` on `localhost:54329`, applies every SQL file in `db/migrations`, loads local secrets from `env` without printing them, and runs the app with:

- `DATABASE_URL=postgresql://atlas:atlas@localhost:54329/atlas`
- `ATLAS_RETRIEVAL_MODE=postgres`
- `ATLAS_VECTOR_RETRIEVAL_MODE=pgvector`

If `env` includes `DEEPSEEK_API_KEY`, project genesis and fast extraction/classification routes use `deepseek-flash` by default. Flash routes run in non-thinking mode to keep local QA calls low-cost and avoid empty final content when token caps are tight. `ATLAS_MODEL_MAX_TOKENS` caps routed model requests and defaults to `900`.

Reset the local QA database with:

```bash
npm run db:reset
```

Initialize a managed PostgreSQL database before starting the app:

```bash
DATABASE_URL="$DATABASE_URL" npm run db:migrate:managed:plan
DATABASE_URL="$DATABASE_URL" npm run db:migrate:managed
DATABASE_URL="$DATABASE_URL" npm run dev
```

`db:migrate:managed` applies every `db/migrations/*.sql` file in filename order through the `pg` client and redacts the database password from its report. Use `db:migrate:managed:plan` first when checking a new Neon branch.

The PostgreSQL adapter stores the same `WorkspacePatch` JSON contract used by the file store and also syncs imported sources into `atlas_source_index` and approved/planned canon facts into `atlas_canon_edges`. This keeps API behavior stable while giving `/api/context` and `/api/agent` a production retrieval boundary.

For semantic retrieval inside PostgreSQL, enable pgvector after applying `0005_atlas_pgvector.sql`:

```bash
ATLAS_RETRIEVAL_MODE="postgres"
ATLAS_VECTOR_RETRIEVAL_MODE="pgvector"
DATABASE_URL="$DATABASE_URL" npm run dev
```

When enabled, workspace writes sync source embeddings into `atlas_source_vectors`, and context retrieval merges exact, graph, and pgvector semantic matches. The default embedding provider is the deterministic `atlas-hash-embedding-v1` fallback. `src/lib/atlas-embeddings.ts` now exposes an `AtlasEmbeddingProvider` port, and PostgreSQL storage/retrieval both accept an injected provider so production can replace the embedding writer while preserving the table and `ContextPacket` contract.

## Source Asset Storage

`/api/import` and `/api/upload` store raw source text in a separate source asset store when `persist=true`.

Without `ATLAS_OBJECT_STORAGE_BUCKET`, Atlas writes source assets locally:

- default root: `data/source-assets`
- override: `ATLAS_OBJECT_STORAGE_ROOT=/path/to/source-assets`
- key pattern: `tenants/{tenant}/workspaces/{workspace}/sources/{sourceId}.txt`

With `ATLAS_OBJECT_STORAGE_BUCKET`, Atlas uses the S3-compatible adapter in `src/lib/atlas-source-assets.ts`:

```bash
ATLAS_OBJECT_STORAGE_BUCKET="atlas-sources"
ATLAS_OBJECT_STORAGE_ENDPOINT="https://<account>.r2.cloudflarestorage.com"
ATLAS_OBJECT_STORAGE_REGION="auto"
ATLAS_OBJECT_STORAGE_FORCE_PATH_STYLE="true"
```

The import/upload response includes an `asset` block with `key`, `uri`, `bytes`, `sha256`, `contentType`, and `storageKind`. Audit logs store only this metadata and never duplicate the raw manuscript text.

## Deployment Readiness

Managed beta infrastructure is documented in `docs/superpowers/specs/2026-07-06-atlas-managed-infra-and-qa-policy.md`. The current recommendation is Neon PostgreSQL + pgvector for primary/vector storage and Cloudflare R2 for source assets. That document also defines backup, restore, retention, delete, and provider QA gates.

`GET /api/ready` returns a redacted readiness report. It reports `ready`, `degraded`, or `not-ready`, and lists missing environment variable names without exposing secret values. The route returns HTTP `503` when the deployment is `not-ready`, so it can be used as an infrastructure readiness probe.

Production mode is enabled when `NODE_ENV=production` or `ATLAS_DEPLOYMENT_MODE=production`.

Production `DATABASE_URL` must be a valid `postgres://` or `postgresql://` URL. Production OIDC endpoints and redirect URI must be valid `https://` URLs. Production S3/R2-compatible source storage requires `ATLAS_OBJECT_STORAGE_ENDPOINT`, and it must be a valid `https://` URL. If `ATLAS_MAX_SOURCE_TEXT_BYTES`, `ATLAS_MAX_AGENT_INPUT_BYTES`, `ATLAS_MAX_CONTEXT_QUERY_BYTES`, `ATLAS_MAX_REVIEW_DRAFT_BYTES`, `ATLAS_AGENT_RATE_LIMIT_MAX`, or `ATLAS_AGENT_RATE_LIMIT_WINDOW_MS` is set, it must be a positive integer. `/api/ready` reports invalid variable names through `invalidEnv` and still avoids returning secret values.

`npm run qa:deepseek:report` prints a redacted direct DeepSeek provider preflight report without failing the shell. `npm run qa:deepseek` requires `DEEPSEEK_API_KEY` and verifies all seven model tasks against DeepSeek V4 Flash/Pro without fallback. `npm run qa:deepseek:evidence` writes the same live probe result as a redacted `atlas.deepseek_live_qa.v1` artifact. `npm run qa:production` requires DeepSeek, PostgreSQL + pgvector, S3-compatible storage, deployment, and restore-drill configuration; deployed scene and export checks must return provider `deepseek` with fallback disabled.

`npm run ops:runbook:report` writes `docs/superpowers/specs/assets/qa/ops-runbook-latest.json` as a redacted `atlas.ops_runbook.v1` artifact. It fixes the monthly restore-drill checklist, OCR scheduler command, target drain/concurrency settings, alert webhook expectation, and `atlas.payment_ledger.v1` handoff policy. If deployment or restore URLs are missing, it reports `needs-operator-input` instead of leaking env values.

For local or self-hosted OCR scheduling, `npm run ops:ocr-scheduler:docker` starts the Docker Compose `atlas-ocr-scheduler` service under the `ops` profile. It calls `npm run ocr:scheduler:run -- --json` against `ATLAS_OCR_WORKER_BASE_URL`, defaulting to `http://host.docker.internal:3000` for local Mac workflows.

`npm run ops:restore-drill:report` writes `docs/superpowers/specs/assets/qa/restore-drill-latest.json` as a redacted `atlas.restore_drill.v1` preflight artifact. `npm run ops:restore-drill` runs the live monthly restore drill: it verifies the restore deployment `/api/ready`, runs `npm run e2e:smoke` with `ATLAS_E2E_BASE_URL` set to `ATLAS_RESTORE_DRILL_BASE_URL`, and requires the restore URL to be HTTPS and distinct from production.

`npm run ops:env-handoff:report` writes `docs/superpowers/specs/assets/qa/beta-env-handoff-latest.json` as a redacted `atlas.beta_env_handoff.v1` artifact. It is the owner handoff checklist for final live beta inputs: the DeepSeek key, managed PostgreSQL + pgvector, S3/R2 source asset storage, deployment URLs, OCR scheduler settings, and optional billing webhook configuration.

`npm run ops:remaining-work:audit` writes `docs/superpowers/specs/assets/qa/remaining-work-audit-latest.json` as a redacted `atlas.remaining_work_audit.v1` artifact. It summarizes completed local/service gates, the latest beta readiness and environment handoff evidence, and the remaining external live blockers for the genre-general Atlas service. The audit intentionally stores only blocker names, command names, and artifact status, not secret values, raw database URLs, prompts, or manuscript text.

The runbook includes both `command` for one scheduled OCR worker invocation and `daemonCommand` for a long-running Docker/local OCR scheduler process.

`npm run ops:payment-ledger:export` reads `/api/ops`, validates the redacted `atlas.payment_ledger.v1` contract, and posts `{ eventType: "atlas.payment_ledger.exported", ledger }` to `ATLAS_PAYMENT_LEDGER_WEBHOOK_URL`. Set `ATLAS_PAYMENT_LEDGER_WEBHOOK_TOKEN` only when the external receiver requires bearer auth. Without a webhook URL, the command reports `not-ready` and does not fetch `/api/ops`.

`npm run model:calibration:report` writes `docs/superpowers/specs/assets/qa/model-calibration-latest.json` as a redacted `atlas.model_calibration.v1` artifact. It records false positive and false negative counts for continuity knowledge leaks, character voice drift, unsupported export claims, and clean continuity review cases. If the DeepSeek key is missing, deterministic calibration still runs while provider readiness remains `needs-provider-input`.

`npm run qa:beta:report` runs local unit tests, lint, build, DeepSeek preflight, production preflight, and the beta environment handoff into one redacted readiness report. Live beta approval runs DeepSeek and production gates only; its component manifest contains the environment handoff, DeepSeek QA, and production evidence.

The QA scripts load `../env` first and then `./env` when those files exist. Local unit-test gates run with provider and infrastructure variables stripped, while DeepSeek and production gates use the loaded external configuration.

For a production-ready deployment, Atlas expects:

- `ATLAS_PROJECT_ACCESS_MODE=session`
- `DATABASE_URL`
- `ATLAS_RETRIEVAL_MODE=postgres`
- `ATLAS_VECTOR_RETRIEVAL_MODE=pgvector` for production-grade semantic source recall
- `ATLAS_SESSION_SECRETS`
- `ATLAS_OIDC_AUTHORIZATION_ENDPOINT`, `ATLAS_OIDC_TOKEN_ENDPOINT`, `ATLAS_OIDC_USERINFO_ENDPOINT`
- `ATLAS_OIDC_CLIENT_ID`, `ATLAS_OIDC_CLIENT_SECRET`, `ATLAS_OIDC_REDIRECT_URI`
- `ATLAS_OIDC_DEFAULT_TENANT`, `ATLAS_OIDC_DEFAULT_WORKSPACE`
- `DEEPSEEK_API_KEY`
- `ATLAS_OBJECT_STORAGE_BUCKET`

Example:

```bash
curl https://atlas.example.com/api/ready
```

## Access Control Boundary

`GET /api/health` remains public and reports only `authMode` (`open`, `beta-token`, `signed-token`, or `session`), never secret values. All other manuscript, workspace, context, agent, audit, membership, export, upload, review, scene, and reader APIs enforce the beta token when `ATLAS_BETA_ACCESS_TOKEN` is configured.

Beta access is a shared entry guard. Project access is a separate per-workspace guard. Set both variables below to require an HMAC-signed user token on every workspace-aware API:

```bash
ATLAS_PROJECT_ACCESS_MODE="signed-token"
ATLAS_USER_TOKEN_SECRET="replace-with-random-secret"
```

Clients then send:

```http
X-Atlas-User-Token: <base64url-json-payload>.<hmac-sha256-signature>
```

Token payload shape:

```json
{
  "sub": "user-1",
  "exp": 1790000000,
  "memberships": [
    { "tenantId": "writer-a", "workspaceId": "new-project", "role": "writer" }
  ]
}
```

Roles:

- `viewer` can read workspace context, audit, review, scene, reader, and export APIs.
- `writer` can read and write workspace state, import/upload sources, approve canon, and run agents.
- `owner` has writer-level API access and can administer project memberships.

This project-token mode is suitable for a trusted beta backend or auth proxy that signs tokens after login. For browser-managed membership administration, use session mode with an owner session.

For production-style session access, use session mode:

```bash
ATLAS_PROJECT_ACCESS_MODE="session"
ATLAS_SESSION_SECRETS="current-kid:replace-with-current-secret,old-kid:previous-secret"
DATABASE_URL="$DATABASE_URL"
```

Atlas can initiate and complete a generic OIDC authorization-code login:

```bash
ATLAS_OIDC_AUTHORIZATION_ENDPOINT="https://idp.example.com/oauth2/v1/authorize"
ATLAS_OIDC_TOKEN_ENDPOINT="https://idp.example.com/oauth2/v1/token"
ATLAS_OIDC_USERINFO_ENDPOINT="https://idp.example.com/oauth2/v1/userinfo"
ATLAS_OIDC_CLIENT_ID="atlas-client"
ATLAS_OIDC_CLIENT_SECRET="replace-with-provider-secret"
ATLAS_OIDC_REDIRECT_URI="https://atlas.example.com/api/auth/oidc/callback"
ATLAS_OIDC_DEFAULT_TENANT="writer-a"
ATLAS_OIDC_DEFAULT_WORKSPACE="new-project"
ATLAS_OIDC_DEFAULT_ROLE="writer"
ATLAS_OIDC_BOOTSTRAP_OWNER_EMAILS="owner@example.com"
ATLAS_OIDC_ALLOWED_EMAIL_DOMAIN="example.com"
```

`GET /api/auth/oidc/start` redirects to the configured provider and sets short-lived state/nonce cookies. `GET /api/auth/oidc/callback` verifies state, exchanges the authorization code at the token endpoint, fetches userinfo, applies the optional email-domain allowlist, and issues an `atlas_session` HttpOnly cookie signed with `ATLAS_SESSION_SECRETS`. OIDC state, nonce, and session cookies include `Secure` when `NODE_ENV=production` or `ATLAS_DEPLOYMENT_MODE=production`.

OIDC token and userinfo calls time out after 10 seconds by default. Set `ATLAS_OIDC_REQUEST_TIMEOUT_MS` to tune this per deployment; timeout failures return `oidc provider timeout` without exposing provider secrets.

Clients or an upstream OAuth/OIDC login service then send either:

```http
X-Atlas-Session: <kid>.<base64url-json-payload>.<hmac-sha256-signature>
```

or an `atlas_session` cookie with the same value. The first key in `ATLAS_SESSION_SECRETS` is used for signing new sessions; all listed keys remain valid for verification, which allows key rotation without logging out active users immediately.

Session payload shape:

```json
{
  "sid": "session-1",
  "sub": "user-1",
  "exp": 1790000000,
  "memberships": [
    { "tenantId": "writer-a", "workspaceId": "new-project", "role": "writer" }
  ]
}
```

When `DATABASE_URL` is configured, session revocation is checked through `atlas_session_revocations`. For local demos without PostgreSQL, logout writes revocations to `data/session-revocations.json`; override it with `ATLAS_SESSION_REVOCATION_PATH`. `ATLAS_REVOKED_SESSION_IDS="session-1,session-2"` remains available as a static denylist.

`POST /api/auth/logout` reads the current `atlas_session` cookie or `X-Atlas-Session` header, writes its `sid` to the revocation store with reason `logout`, and returns a clearing `Set-Cookie` header for `atlas_session`.

OIDC session claims are resolved from the membership store first. If no stored membership matches the provider `sub` or normalized email, Atlas falls back to `ATLAS_OIDC_DEFAULT_TENANT`, `ATLAS_OIDC_DEFAULT_WORKSPACE`, and `ATLAS_OIDC_DEFAULT_ROLE`.

For first-owner setup, set `ATLAS_OIDC_BOOTSTRAP_OWNER_EMAILS` to a comma-separated allowlist. A matching OIDC email receives `owner` for the default tenant/workspace only when no stored membership exists. Remove this env after the owner has added durable project memberships.

Without `DATABASE_URL`, project memberships are stored in `data/memberships.json`; override this path with `ATLAS_MEMBERSHIP_PATH`. With `DATABASE_URL`, memberships are stored in `atlas_project_memberships`.

Atlas now implements the OIDC callback, session minting, verification, role check, logout revocation, key-rotation boundary, membership lookup, and owner-only membership administration. A production deployment still needs provider registration and redirect URI configuration.

The current browser MVP stores the beta key in localStorage for demo continuity. Do not treat this as production session security.

## Audit Boundary

The local audit log is append-only JSONL. It records metadata for:

- `workspace.saved`
- `source.imported`
- `canon.approved`
- `canon.rejected`
- `agent.run`

Audit payloads intentionally avoid storing manuscript text, writer prompts, full source spans, model output, or API keys. Agent run events keep only redacted operational metadata: task, agent, provider, model, fallback status, selected model route, output kind, evidence count, context confidence, retrieval methods, evaluator status, risk count, latency, estimated cost, attempt counts, failed attempt counts, and token usage when a provider returns it. This lets a beta operator trace AI activity without duplicating private creative text in logs.

## Memory Fabric Boundary

The MVP context builder produces evidence packets through a retriever port in `src/lib/atlas-retrieval.ts`.

Default mode uses the local `retrieveHybridContext` function. It records retrieval methods per source (`exact`, `vector`, `graph`) and a `retrievalTrace` for debugging.

For whole-work or planning questions on long manuscripts, the context builder also produces a compact summary hierarchy. It groups project metadata, source kinds, and episode windows into `summaryHierarchy`, pins `summary:manuscript-hierarchy` into the evidence packet, and clips raw manuscript source text so the model sees structure and provenance without copying the full manuscript into every prompt.

PostgreSQL mode is enabled with:

```bash
ATLAS_RETRIEVAL_MODE="postgres"
DATABASE_URL="$DATABASE_URL"
```

In PostgreSQL mode, `/api/context` and `/api/agent` read from `atlas_source_index` and `atlas_canon_edges`. Workspace writes, source imports, and canon approvals keep those retrieval tables synchronized through `src/lib/atlas-storage.ts`.

Optional pgvector mode is enabled with:

```bash
ATLAS_RETRIEVAL_MODE="postgres"
ATLAS_VECTOR_RETRIEVAL_MODE="pgvector"
DATABASE_URL="$DATABASE_URL"
```

With pgvector mode, `/api/context` and `/api/agent` also query `atlas_source_vectors` and merge semantic source matches into the same evidence packet. The adapter is intentionally provider-neutral. The default embedding provider is deterministic for local QA, but PostgreSQL storage and retrieval accept an injected production `AtlasEmbeddingProvider` for both source indexing and query vectors. Later production deployments can replace or augment the PostgreSQL retrieval queries with OpenSearch, Qdrant Cloud, Neo4j, or Kuzu while preserving the same `ContextPacket` contract.

`npm run qa:production` verifies managed infrastructure, deployment, DeepSeek agent routes, and restore smoke checks. It also verifies imported source assets, redacted audit/billing output, and production-gate workspace cleanup.

## Agent And Model Routing

`/api/agent` runs role-separated Atlas agents over the current workspace. Supported task values are `context_qa`, `continuity_review`, `intake_canonize`, `scene_simulation`, `reader_signal`, and `export_package`.

The model router only calls DeepSeek. V4 Pro handles global planning, continuity audits, and export packages; V4 Flash handles project genesis, extraction, reader signals, and exploratory scene generation. A failed Pro request retries with Flash, a failed Flash request retries with Pro, and only then uses the local deterministic fallback. Provider calls time out after 30 seconds by default.

Each agent run builds a `ContextPacket` before model invocation, then records a redacted `agent.run` audit event through the configured workspace storage backend. The `/api/agent` response is also sanitized: it returns the agent result, evaluator, context packet, model/provider summary, and an optional short `modelNote` for writer-visible provider output, but does not expose assembled prompt messages, provider raw content, provider endpoints, or API-key environment names. The browser displays this `modelNote` beside the evidence panel when a real provider returns usable text; local deterministic fallback output is hidden to avoid presenting implementation details as model insight. Agents are non-mutating by policy: canon extraction returns candidates, writers can edit or merge those candidates in the approval queue, and only explicit writer approval through `/api/canon` persists canon facts.

The evaluator harness validates supported agent output schemas, checks context evidence/citation coverage, detects conflicting confirmed canon facts, flags unsupported freeform claims in submission packages, review evidence, scene dialogue candidates, and reader comment surfaces, and records policy risks such as non-mutating mode or writer approval requirements. It is intentionally deterministic so local QA can run without spending model credits. `src/lib/atlas-quality-regression.ts` keeps a small repeatable quality/cost benchmark for grounding and budget regression checks.

The browser workspace routes core AI actions through `/api/agent`: context questions use `context_qa`, draft review uses `continuity_review`, non-canon scene experiments use `scene_simulation`, reader feedback triage uses `reader_signal`, and submission material generation uses `export_package`. If the server call fails, the UI falls back to the local deterministic engine so classroom demos remain usable, but successful beta operation goes through the audited server agent path.

`/api/agent` applies an in-memory tenant/workspace rate limit before body parsing, retrieval, model routing, or audit writes. The default is 60 agent runs per 60000ms window. When exceeded, the route returns HTTP `429` with `Retry-After` and does not append an `agent.run` audit event for the rejected request. The route also checks `ATLAS_AGENT_COST_CAP_USD` before retrieval/model work and returns HTTP `402` when the current workspace has reached its configured cost cap. Successful runs add model telemetry cost to the in-memory workspace budget. This is a per-process MVP guard; horizontally scaled production should back the same boundary with shared infrastructure such as Redis, database counters, or an API gateway.

`/api/feedback` records beta feedback as a redacted `feedback.submitted` audit event. It stores category, area, severity, message length, and whether contact info was provided; it does not store the feedback message body or email address. Valid categories are `bug`, `feature`, `quality`, `billing`, and `other`.

Environment variables:

- `DEEPSEEK_API_KEY` for all external LLM tasks.
- `OPENAI_API_KEY` optionally for Atlas2 semantic embeddings only; it is not used for text generation.
- `ATLAS_MODEL_REQUEST_TIMEOUT_MS` to override the default 30000ms provider call timeout.
- `ATLAS_MAX_AGENT_INPUT_BYTES` to override the default 200000-byte `/api/agent` writer input limit.
- `ATLAS_MAX_CONTEXT_QUERY_BYTES` to override the default 20000-byte `/api/context` query limit.
- `ATLAS_MAX_REVIEW_DRAFT_BYTES` to override the default 200000-byte `/api/review` draft limit.
- `ATLAS_AGENT_RATE_LIMIT_MAX` to override the default 60 `/api/agent` requests per tenant/workspace window.
- `ATLAS_AGENT_RATE_LIMIT_WINDOW_MS` to override the default 60000ms `/api/agent` rate limit window.
- `ATLAS_AGENT_COST_CAP_USD` to set an in-memory tenant/workspace model cost cap.
- `ATLAS_AGENT_COST_CAP_WINDOW_MS` to override the default 30-day cost cap window.
- `ATLAS_TESSERACT_BIN` to override the `tesseract` binary used by OCR worker.
- `ATLAS_PDFTOPPM_BIN` to override the `pdftoppm` binary used to render scanned PDF pages.
- `ATLAS_OCR_LANG` to override OCR language, defaulting to `kor+eng`.
- `ATLAS_OCR_TIMEOUT_MS` to override the default 120000ms OCR command timeout.
- `ATLAS_OCR_WORKER_CONCURRENCY` to cap concurrent OCR worker slots reported by `/api/ingestion/jobs` and enforced by `/api/ingestion/worker`, defaulting to `1`.
- `ATLAS_OCR_STALE_RUNNING_MS` to mark long-running OCR jobs as stale in ingestion ops alerts, defaulting to `900000`.
- `ATLAS_OCR_TARGET_DRAIN_CYCLES` to define the desired number of worker cycles for draining the current runnable OCR backlog, defaulting to `5`.
- `ATLAS_OCR_WORKER_BASE_URL` to point the OCR runner at a local or deployed Atlas service when `ATLAS_E2E_BASE_URL` and `ATLAS_DEPLOYMENT_URL` are unset; `ops:runbook:report` also uses it to mark OCR scheduler wiring as ready for hosting.
- `ATLAS_OCR_WORKER_MAX_CYCLES` to cap how many worker calls `ocr:worker:run` performs per invocation.
- `ATLAS_OCR_SCHEDULER_INTERVAL_MS` to set the interval for the long-running `ocr:scheduler:run` daemon, defaulting to `300000`.
- `ATLAS_OCR_SCHEDULER_MAX_TICKS` to bound daemon ticks for smoke tests or supervised one-shot execution.
- `ATLAS_OCR_ALERT_WEBHOOK_URL` to receive redacted dead/stale OCR job alerts from `ocr:worker:run`.
- `ATLAS_MAX_SOURCE_TEXT_BYTES` to override the default 1000000-byte import/upload source text limit.
- `ATLAS_DEPLOYMENT_MODE=production` to force production readiness checks outside `NODE_ENV=production`.
- `ATLAS_BETA_ACCESS_TOKEN` for shared beta API access control.
- `ATLAS_PROJECT_ACCESS_MODE=signed-token` for signed project membership enforcement.
- `ATLAS_USER_TOKEN_SECRET` for HMAC verification of `X-Atlas-User-Token`.
- `ATLAS_PROJECT_ACCESS_MODE=session` for revocable session membership enforcement.
- `ATLAS_SESSION_SECRETS` for comma-separated session keyring entries in `kid:secret` format.
- `ATLAS_SESSION_REVOCATION_PATH` for local file-backed logout revocations when PostgreSQL is not configured.
- `ATLAS_REVOKED_SESSION_IDS` for local static session revocation when PostgreSQL is not configured.
- `ATLAS_MEMBERSHIP_PATH` for local file-backed project memberships when PostgreSQL is not configured.
- `ATLAS_OIDC_AUTHORIZATION_ENDPOINT`, `ATLAS_OIDC_TOKEN_ENDPOINT`, and `ATLAS_OIDC_USERINFO_ENDPOINT` for generic OIDC login.
- `ATLAS_OIDC_CLIENT_ID`, `ATLAS_OIDC_CLIENT_SECRET`, and `ATLAS_OIDC_REDIRECT_URI` for provider code exchange.
- `ATLAS_OIDC_DEFAULT_TENANT`, `ATLAS_OIDC_DEFAULT_WORKSPACE`, and `ATLAS_OIDC_DEFAULT_ROLE` for session membership mapping.
- `ATLAS_OIDC_BOOTSTRAP_OWNER_EMAILS` for explicit first-owner bootstrap before durable memberships exist.
- `ATLAS_OIDC_ALLOWED_EMAIL_DOMAIN`, `ATLAS_OIDC_SCOPE`, `ATLAS_OIDC_POST_LOGIN_REDIRECT`, `ATLAS_SESSION_TTL_SECONDS`, and `ATLAS_OIDC_REQUEST_TIMEOUT_MS` for optional login policy tuning.
- `DATABASE_URL` for PostgreSQL storage mode.
- `ATLAS_RETRIEVAL_MODE=postgres` for PostgreSQL source/canon-edge retrieval mode.
- `ATLAS_VECTOR_RETRIEVAL_MODE=pgvector` for optional PostgreSQL semantic vector retrieval through `atlas_source_vectors`.
- `ATLAS_OBJECT_STORAGE_ROOT` for local source asset storage.
- `ATLAS_OBJECT_STORAGE_BUCKET`, `ATLAS_OBJECT_STORAGE_ENDPOINT`, `ATLAS_OBJECT_STORAGE_REGION`, and `ATLAS_OBJECT_STORAGE_FORCE_PATH_STYLE` for S3/R2-compatible source asset storage.
- `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`, or `CLOUDFLARE_R2_ACCESS_KEY_ID` and `CLOUDFLARE_R2_SECRET_ACCESS_KEY`, for production S3/R2 writes checked by `qa:production`.
- `ATLAS_E2E_BASE_URL` or `ATLAS_DEPLOYMENT_URL` for production smoke checks.
- `ATLAS_RESTORE_DRILL_BASE_URL` for a distinct non-production restore branch `/api/ready` and E2E smoke checks.
- `ATLAS_PAYMENT_LEDGER_WEBHOOK_URL` for optional external billing webhook delivery.
- `ATLAS_PAYMENT_LEDGER_WEBHOOK_TOKEN` for optional bearer auth on that billing webhook.

## Limitations

- External model routing is implemented but only calls providers when API keys are configured.
- Model latency/cost telemetry, deterministic budget tests, durable usage ledger, per-workspace cost cap, billing dashboard, `/api/ops` summary, redacted `atlas.payment_ledger.v1` export, and optional billing webhook exporter are implemented. A real third-party payment processor endpoint and credentials are still optional business inputs.
- PostgreSQL workspace/audit storage, source asset storage, PostgreSQL-backed context retrieval, optional pgvector semantic source retrieval, injectable embedding provider port, direct GLM provider QA, and live production-gate verification are implemented. Local Docker PostgreSQL + pgvector migrations and owner E2E smoke have been verified; dedicated external vector DB and standalone graph DB adapters are still future infrastructure swaps.
- Tenant isolation, beta token auth, signed project membership checks, OIDC callback login, session verification, session revocation, key rotation, membership lookup, and owner membership administration are implemented; production still needs provider registration/deployment configuration.
- Scanned PDF/image uploads are queued as durable OCR ingestion jobs and can be processed by `/api/ingestion/worker`; `/api/ingestion/jobs` exposes polling scheduler hints, concurrency slots, throughput tuning guidance, and dead/stale-job alerts, `/api/ingestion/worker` enforces the configured concurrency cap, `npm run ocr:worker:run` provides the cron/queue runner with recommended concurrency output and optional alert webhook delivery, `npm run ocr:scheduler:run` provides a Docker/local long-running scheduler daemon, and `npm run ops:ocr-scheduler:docker` runs the Docker Compose ops-profile scheduler service. Production deployment still needs the actual managed hosting scheduler or queue service configured with the deployment platform.
- This MVP proves the service flow and product logic before production infrastructure is added.
