# Chute

Chute is a self-hosted email platform. It sends transactional email through Amazon SES, keeps contacts and suppressions, records delivery, bounce and complaint events, and shows deliverability data per workspace. A workspace is one sending app with its own API keys and sender domains. Every operation is reachable through an HTTP API and an MCP server, and the web app covers the rest.

## Local setup

You need [Bun](https://bun.sh) 1.4.5 and Docker.

```sh
bun install
cp .env.example .env
docker compose up -d
bun run db:deploy
bun run db:seed
bun run dev
```

Before `bun run db:seed`, set `BETTER_AUTH_SECRET` in `.env` to the output of `openssl rand -base64 32`.

- `docker compose up -d` starts Postgres 18.7 on `localhost:6970`.
- `bun run db:seed` creates a local workspace and an API key, and prints the key once. It also creates the demo account (`demo@example.com`, password `demo1234`) with two-factor sign-in already set up, and prints its authenticator link and a current code.
- `bun run db:seed:demo` recreates only the demo account and prints a fresh code.
- `bun run db:seed:messages` adds 90 days of made-up mail, so the overview and the messages log have something to show.
- `bun run dev` starts the API on <http://localhost:6971> and the web app on <http://localhost:6973>. The web app proxies the API's paths, so open the web app and sign in with the demo account.

Locally no email leaves the machine: without `TRANSACTIONAL_SES_REGION` and `MARKETING_SES_REGION`, a fake transport per stream records every send and logs one line. Without `TRANSACTIONAL_SQS_QUEUE_URL` and `MARKETING_SQS_QUEUE_URL`, nothing polls for SES events. `.env.example` documents every variable.

Send a test email with the seeded key:

```sh
curl -X POST http://localhost:6971/v1/workspaces/<workspace slug>/emails/send \
  -H "Authorization: Bearer <key>" \
  -H "Content-Type: application/json" \
  -d '{"from":"hello@<workspace domain>","to":"someone@example.com","subject":"Hi","html":"<p>Hi</p>","text":"Hi"}'
```

The API answers `202` with the stored message. The OpenAPI document is [`apps/api/openapi.json`](apps/api/openapi.json).

### Checks

```sh
bun run check-types
bun test
bun run lint
bun run format
bun run lint:checks
bun run lint:knip
```

The tests need the local Postgres. CI runs the same set against a Postgres service.

## Database migrations

Run `bun run db:deploy` to initialize an empty database or apply pending Drizzle migrations. The container runs the same command at startup.

For a schema change, edit `packages/database/src/schema.ts`, run `bun run db:generate` and review the SQL before applying it. Commit the migration and its snapshot together.

### Upgrading from PostgreSQL 17

Stop Chute and all other writers. Back up the entire database with `pg_dump -Fc`, including the job queue. Keep the old volume intact. PostgreSQL 18 cannot use PostgreSQL 17 data files.

Set `POSTGRES_VOLUME` to a new volume name and start only the `postgres` service. Restore the dump into the empty database with `pg_restore --exit-on-error --no-owner`. For a database created before Drizzle, run the separate conversion script outside this repository. Check the message counts and queued jobs before starting Chute. Keep the volume setting for future deployments.

Before Chute resumes writes, you can roll back by starting the old images with the old volume. After writes resume, reconcile new messages and jobs before rolling back.

## Deployment

Chute runs as one Dokploy compose, [`docker-compose.prod.yml`](docker-compose.prod.yml), with two services:

- `chute` is built from [`apps/api/Dockerfile`](apps/api/Dockerfile). One Bun process serves the API, the MCP server, the job workers, the SES event consumer and the built web app. At boot it applies the committed migrations, then starts listening on port 3000.
- `postgres` is Postgres 18.7 with its own volume. Only `chute` can reach it, and no port is published.

A person does every step below, in order, by hand. An agent never does them: each one changes the production host, Dokploy, DNS or Cloudflare.

1. Create the network the sending apps use to reach Chute, once per host: `docker network create --driver overlay --attachable chute-internal`.
2. Create a compose app in Dokploy from this repository with `docker-compose.prod.yml`.
3. Set the variables in its environment. Required: `POSTGRES_PASSWORD`, `BETTER_AUTH_URL`, `BETTER_AUTH_SECRET`, `AUTH_ALLOWED_EMAILS` and `TRANSACTIONAL_SES_REGION`. `BETTER_AUTH_URL` is the app's public URL, and the API answers only on its host and on loopback. An app that calls Chute by another name, such as the container's name on a shared Docker network, needs that name in `PRIVATE_HOSTS`. The compose refuses to start without them. Add the SES keys, the SQS queue URL and the alert channels as needed. `.env.example` explains each one.
4. Point the domain of the web app (for example `chute.example.com`) at the `chute` service, port 3000, and put it behind Cloudflare Access. Nothing public needs that domain: SES events arrive by polling SQS, not by webhook.
5. Add a Dokploy compose backup on the `postgres` service, to the R2 destination. Dokploy dumps the database with `pg_dump -Fc` on the schedule you set and keeps the number of dumps you choose. Then run the restore drill below once.
6. Deploy, then check that the container turns healthy. Its healthcheck calls `/healthz`.

A sending app joins `chute-internal` and calls `http://chute:3000/v1/workspaces/<workspace>/emails/send` with a key from its workspace. `@underpin/email` has a Chute transport for this.

### Backups and the restore drill

The Postgres dumps are in the custom format, so restore them with `pg_restore`. `psql` reads one as garbage, restores nothing and still exits 0. Check a dump by restoring it into a scratch database next to the live one:

```sh
# Download the newest dump from the R2 bucket first, for example with rclone.
docker exec -i <postgres container> psql -U chute -c 'CREATE DATABASE chute_drill'
gunzip -c <dump>.sql.gz | docker exec -i <postgres container> \
  pg_restore -U chute -d chute_drill --no-owner --no-privileges
# Compare row counts with the live database, then drop chute_drill.
```

### SES events

SES publishes delivery, bounce and complaint events to an SNS topic. The topic delivers them to an SQS queue, with or without raw message delivery, and Chute long-polls that queue. Give the queue a redrive policy to a dead-letter queue with a `maxReceiveCount` of 5 or lower. The keys in `TRANSACTIONAL_AWS_ACCESS_KEY_ID` and `TRANSACTIONAL_AWS_SECRET_ACCESS_KEY` need permission to read the account (`ses:GetAccount`) and its reputation metrics (`cloudwatch:GetMetricStatistics`), and to receive and delete messages on the queue.

Sending can use its own keys, `TRANSACTIONAL_SEND_AWS_ACCESS_KEY_ID` and `TRANSACTIONAL_SEND_AWS_SECRET_ACCESS_KEY`, which need only `ses:SendEmail` and `ses:SendRawEmail` on the identities the workspaces send from and the configuration sets those sends use. Without them, Chute sends with the reader keys, and those then need the send permission too. Set the send keys first, then take the send permission off the reader: in that order no send fails.

### The marketing stream

Marketing email goes through a second AWS account, so a bad broadcast cannot pause password resets. The `MARKETING_*` variables mirror the transactional ones: `MARKETING_SES_REGION` turns the stream on, `MARKETING_AWS_ACCESS_KEY_ID` and `MARKETING_AWS_SECRET_ACCESS_KEY` read its queue (`MARKETING_SQS_QUEUE_URL`), its account and its reputation metrics, and `MARKETING_SEND_AWS_ACCESS_KEY_ID` and `MARKETING_SEND_AWS_SECRET_ACCESS_KEY` send. With the region set, Chute refuses to start without the reader keys and, in production, without the queue, and refuses a key or a queue the transactional stream uses. Without the region, the marketing stream is off: nothing polls its queue, and a marketing send fails with the reason. A marketing send never goes through the transactional account, and a transactional send never goes through the marketing one. Each event records the stream of the queue it arrived on, and the overview shows both accounts.

### Public domains

Each workspace's public domain, such as `email.example.com`, serves the confirm, unsubscribe and preferences pages that its emails link to. Route the domain to the same container as the app, and keep the request's `Host` header, since Chute picks the workspace by it. Set the domain in the workspace's settings before a send names a topic: Chute refuses a topic send until it is set. On that domain only those pages answer, and on the app's own host they answer 404. A domain that reaches Chute but is no workspace's public domain gets 404 for everything but `/healthz`. `/metrics` answers only on loopback and on the names in `PRIVATE_HOSTS`, so a Prometheus scraper reaches it by the container's name. Chute refuses an IP address as a public domain, and outside local development a name under `localhost` too.

A workspace can also have a marketing domain, such as `news.example.com` beside `email.example.com`, for the pages and links of its marketing email. Route it the same way: it answers the same public routes as the public domain. A domain belongs to one workspace only, as its public domain, its marketing domain or both.

### Building the image

```sh
docker build -f apps/api/Dockerfile -t chute .
```

The build installs the dependencies, builds the web app and checks that every module the API imports resolves against the production install. On a machine that cannot pull `oven/bun:1.4.5-slim`, pass a local image with Bun 1.4.5 on glibc as `--build-arg BUN_IMAGE=<tag>`, or set `BUN_IMAGE` for the compose build.

Each deploy recreates the `chute` container. The old one stops before the new one applies migrations and starts, so requests can fail during the upgrade. Sending apps retry those requests.
