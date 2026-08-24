# Oracle Cloud VM Demo Deployment

This runbook deploys Atlas as a single-VM demo stack:

- Caddy on public ports 80 and 443
- Atlas Next.js application on the private Docker network
- PostgreSQL 16 with pgvector
- MinIO source asset storage
- persistent Atlas 2 workspace volume used by the main browser screen
- OCR scheduler and Korean/English OCR binaries

The database, MinIO API, MinIO console, and Next.js port are not published to the VM network.

When ports 80 and 443 are already owned by another reverse proxy, leave the `caddy` profile disabled, connect that proxy to the `atlas-proxy` Docker network, and route the Atlas hostname to `atlas-app:3000`. The checked-in `atlas-nginx-server.conf` is the host-specific example used by the current Oracle VM.

For a new certificate, load `atlas-nginx-bootstrap.conf` first, issue the certificate with the `/var/www/certbot` webroot, then replace it with `atlas-nginx-server.conf` and reload Nginx.

## 1. Create the OCI instance

Recommended starting shape as of 2026-07-27:

- Ubuntu 24.04 LTS ARM64
- `VM.Standard.A1.Flex`
- 2 OCPU and 12 GB memory
- 80-100 GB boot volume
- Reserved public IPv4 address

Configure the OCI Network Security Group:

| Source | Protocol | Port | Purpose |
| --- | --- | --- | --- |
| operator public IP/32 | TCP | 22 | SSH |
| 0.0.0.0/0 | TCP | 80 | ACME and HTTP redirect |
| 0.0.0.0/0 | TCP | 443 | Atlas HTTPS |

Do not add ingress rules for 3000, 5432, 9000, or 9001.

Create an `A` DNS record for the demo hostname and point it to the reserved public IP before starting Caddy.

## 2. Prepare Ubuntu

Upload this repository to the VM, then run:

```bash
cd atlas-service
sudo bash deploy/oracle/bootstrap-ubuntu.sh
```

Log out and back in so the Docker group membership takes effect.

## 3. Configure secrets

Revoke any model key that has previously been stored in a local plaintext file or shared archive. Generate new values on the VM:

```bash
cp .env.oracle.example .env.oracle
openssl rand -hex 24
openssl rand -hex 32
chmod 600 .env.oracle
```

Edit `.env.oracle` and replace:

- domain and deployment URL
- ACME email
- PostgreSQL password
- MinIO access and secret keys
- beta access token
- DeepSeek API key for all external LLM tasks
- optional OpenAI API key only when semantic embedding search is desired

Use alphanumeric or hexadecimal values for the PostgreSQL password because it is embedded in a URL.

## 4. Deploy

```bash
npm run oracle:config
npm run oracle:up
```

The deploy command:

1. rejects missing or placeholder secrets
2. validates the Compose model
3. pulls infrastructure images
4. builds the multi-architecture Atlas image
5. applies database migrations
6. imports the legacy Atlas2 JSON volume into PostgreSQL idempotently
7. starts the app, OCR scheduler, and HTTPS proxy
8. verifies `/api/health` and `/api/ready`

Open the configured `ATLAS_DEPLOYMENT_URL`. Enter `ATLAS_BETA_ACCESS_TOKEN` in the beta access field.

## 5. Verify the demo

```bash
curl -fsS https://your-domain.example/api/health
curl -fsS https://your-domain.example/api/ready
ATLAS_E2E_BASE_URL=https://your-domain.example \
ATLAS_E2E_BETA_TOKEN=your-beta-token \
npm run e2e:smoke
```

Also verify:

- requests without the beta token are rejected
- a new project persists after browser refresh
- text and document imports persist
- a scanned Korean PDF completes through the OCR queue
- `docker compose ... restart` preserves PostgreSQL and MinIO data

## 6. Operations

```bash
npm run oracle:logs
npm run oracle:backup
npm run oracle:down
```

Backups are written under `backups/<UTC timestamp>/` and include:

- PostgreSQL custom-format dump
- MinIO volume archive
- Atlas 2 project and vector-cache archive
- SHA-256 checksums

Copy backups to storage outside the VM. A backup retained only on the same boot volume does not protect against VM or volume loss.

To restore:

```bash
ATLAS_RESTORE_CONFIRM=restore npm run oracle:restore -- /absolute/path/to/backup
npm run oracle:up
```

Schedule a nightly backup with the VM user's crontab after the first manual backup and restore drill pass.

The current Oracle VM uses `atlas-backup.service` and `atlas-backup.timer` instead. The timer runs daily at 03:15 Asia/Seoul with a small randomized delay.

## 7. Updating

After uploading a new source revision:

```bash
npm test
npm run lint
npm run build
npm run oracle:backup
npm run oracle:up
```

The deployment remains a constrained demo. Before using it as a production service, move PostgreSQL and object assets to managed services, enable OIDC session access, add a separate restore environment, and run the production and beta QA gates.
