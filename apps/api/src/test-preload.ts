/**
 * Runs before every test file and before `bun run openapi:write`. A clean clone has no `.env`,
 * so both get a throwaway Better Auth secret, made fresh on each run and never written anywhere.
 * Bun loads a local `.env` on its own, so each stream's SES region and event queue and the alert
 * channels are cleared too: a test sends through the fake transports, polls no queue and posts no
 * alert a developer configured. The mail host lookup is the fake one, so a test asks no DNS
 * server. `bun test` sets `NODE_ENV` to `test`, and the script gets the same stage, which needs
 * no SES region.
 */
// oxlint-disable-next-line node/no-process-env
process.env.BETTER_AUTH_SECRET ??= crypto.randomUUID() + crypto.randomUUID()
// oxlint-disable-next-line node/no-process-env
delete process.env.TRANSACTIONAL_SES_REGION
// oxlint-disable-next-line node/no-process-env
delete process.env.TRANSACTIONAL_SQS_QUEUE_URL
// oxlint-disable-next-line node/no-process-env
delete process.env.MARKETING_SES_REGION
// oxlint-disable-next-line node/no-process-env
delete process.env.MARKETING_SQS_QUEUE_URL
// oxlint-disable-next-line node/no-process-env
delete process.env.ALERTS_SLACK_ENABLED
// oxlint-disable-next-line node/no-process-env
delete process.env.ALERTS_TELEGRAM_ENABLED
// oxlint-disable-next-line node/no-process-env
process.env.MAIL_HOST_LOOKUP = "fake"
// oxlint-disable-next-line node/no-process-env
process.env.NODE_ENV ??= "test"
