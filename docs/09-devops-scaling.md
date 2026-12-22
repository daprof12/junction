# DevOps, CI/CD and scaling

## 1. Environments

local, dev, staging (partner sandbox lives here), production. Infrastructure as code (Terraform). No manual production changes.

## 2. Pipeline

```mermaid
flowchart LR
  PR[Pull request] --> L[Lint and type check] --> T[Tests] --> S[SAST, secrets, dependencies] --> B[Build image, SBOM, sign]
  B --> ST[Deploy staging] --> E[E2E and contract tests] --> AP{Approve} --> CA[Canary 5%] --> M{SLOs ok?}
  M -- yes --> FULL[100%]
  M -- no --> RB[Roll back]
```

`.github/workflows/ci.yml` in this repository runs tests and builds the image. Later stages need a cloud account and are not set up.

Mobile: build and sign with EAS or Fastlane; internal track, closed beta, staged rollout; a server-enforced minimum app version; feature flags.

Database: expand, migrate, contract. Never a breaking change in one step.

## 3. Observability

OpenTelemetry traces, structured logs without personal data, metrics and alerts.

| SLI | SLO |
|---|---|
| Ride API success | 99.9% |
| Quote p95 | 300 ms |
| Dispatch: order to first offer p95 | 2 s |
| Webhook delivery within 60 s | 99% |

Business dashboards: fill rate, ETA, cancellations, offers per driver, partner errors.

## 4. Scaling stages

| Stage | Orders/day (indicative) | Shape |
|---|---|---|
| Pilot | under 2,000 | One app instance pair, managed Postgres and Redis |
| City | 20,000 | Autoscaled containers, read replica, event stream |
| Multi-city | 200,000 | Separate location and dispatch services, partition by city |
| Multi-country | above | Cell per region, local data rules |

Location is the heaviest load: 5,000 drivers pinging every 4 s is about 1,250 writes per second. Keep latest position in Redis, send history to the stream in batches.

## 5. Resilience

Two availability zones, point-in-time recovery, restore drills each quarter, circuit breakers per partner (a slow partner is dropped from quotes, not waited for; 1.5 s budget), graceful degradation: cash and last-known price when a provider is down.

**Prototype backups (implemented):** the server copies its database at start and once each day to `backups`, beside the database, and keeps 14. A copy can also be made under Settings, Setup and backups. To restore, stop the server, remove `junction.db-wal` and `junction.db-shm`, and put a copy in place of `junction.db`. Uploaded files are not in these copies, and copies on the same computer do not help if it is lost: production must also copy both somewhere else.

## 6. Cost control

Cache routes and geocodes, budget maps and SMS per trip, right-size weekly, alert on spend.
