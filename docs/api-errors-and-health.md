# API errors, health, and database operations

The API returns Problem Details fields (`type`, `title`, `status`, `detail`, and
`instance`) plus the stable `code` and `correlationId` compatibility fields.
Internal exceptions always return a generic safe detail; stack traces and
environment values are not sent to clients.

`GET /health/live` reports process liveness only and does not query dependencies.
`GET /health/ready` checks PostgreSQL, Soroban RPC, and the configured contract
with per-dependency two-second timeouts. Use liveness for restart probes and
readiness for traffic routing; a temporary dependency outage removes the API
from service without forcing a process restart.

Database transactions taking 500 ms or more emit a bounded warning containing
service role, route class, operation class, and duration. Query parameters,
SQL text, and customer data are never attached. Pool counts can be reported as
total, idle, and waiting values only.
