import { apiKeysRouter } from "./routers/api-keys"
import { blocksRouter } from "./routers/blocks"
import { broadcastsRouter } from "./routers/broadcasts"
import { contactPropertiesRouter } from "./routers/contact-properties"
import { contactSourcesRouter, contactsRouter } from "./routers/contacts"
import { emailsRouter } from "./routers/emails"
import { messagesRouter } from "./routers/messages"
import { overviewRouter } from "./routers/overview"
import { segmentsRouter } from "./routers/segments"
import { subscriptionsRouter } from "./routers/subscriptions"
import { suppressionsRouter } from "./routers/suppressions"
import { topicsRouter } from "./routers/topics"
import { workspacesRouter } from "./routers/workspaces"

/** Every procedure, served on `/rpc` for the web app and on `/v1` as the OpenAPI API. */
export const appRouter = {
  workspaces: workspacesRouter,
  apiKeys: apiKeysRouter,
  emails: emailsRouter,
  messages: messagesRouter,
  contacts: contactsRouter,
  contactSources: contactSourcesRouter,
  contactProperties: contactPropertiesRouter,
  topics: topicsRouter,
  subscriptions: subscriptionsRouter,
  segments: segmentsRouter,
  suppressions: suppressionsRouter,
  broadcasts: broadcastsRouter,
  blocks: blocksRouter,
  overview: overviewRouter,
}
