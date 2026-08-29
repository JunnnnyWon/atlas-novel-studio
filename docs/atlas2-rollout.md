# ATLAS2 롤아웃 런북

원고 본문은 로그·리포트에 넣지 않습니다.

## Stage 0 — 데이터 감사

```bash
DATABASE_URL=... node scripts/atlas2-stage0-audit.mjs
# 또는 파일 저장소
ATLAS2_DATA_DIR=.atlas-data node scripts/atlas2-stage0-audit.mjs
```

확인: `projectCount`, `activeViolations`(회차당 active source 1개 위반), `staleApprovedCanon`, `oldRevisionCount`.

## Stage 1 — Shadow / dry-run

```bash
node scripts/apply-managed-migrations.mjs --dry-run
node scripts/atlas2-lifecycle-migrate.mjs
```

데이터 변경 없이 리포트만 남깁니다.

## Stage 2 — Internal

`compose.oracle.yml` / `.env.oracle`:

```
ATLAS2_ROLLOUT_STAGE=internal
ATLAS2_INTERNAL_ACTORS=내부계정subject
ATLAS2_SOURCE_LIFECYCLE_V2=1
ATLAS2_RECOVERY_DRAFT=1
```

대상은 `ATLAS2_INTERNAL_ACTORS`에 있는 subject만입니다.

## Stage 3 — Beta 10%

```
ATLAS2_ROLLOUT_STAGE=beta10
```

actor id 해시가 0–9인 세션만 신규 경로를 씁니다.

메트릭: 감사 로그 `assist.apply` 대비 충돌(409) 비율, recovery draft 성공, `needs_revalidation` 수, ask `grounded`, review `partial`.

## Stage 4 — Beta 100%

```
ATLAS2_ROLLOUT_STAGE=beta100
```

R1 Playwright / visual / Postgres CI가 `main`에서 통과한 뒤에만 올립니다.

## Rollback

```bash
node scripts/apply-managed-migrations.mjs --rollback --dry-run
node scripts/apply-managed-migrations.mjs --rollback
```

최신 `db/rollbacks/` 파일 하나만 실행합니다. recovery draft는 롤백 후에도 다운로드할 수 있어야 합니다.

```
ATLAS2_SOURCE_LIFECYCLE_V2=0
```

는 이전 retrieval 경로입니다. 한 릴리스 동안 유지합니다.
