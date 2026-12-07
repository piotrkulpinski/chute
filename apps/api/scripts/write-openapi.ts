import { writeFileSync } from "node:fs"
import { db } from "@chute/database"
import { formatOpenApiSnapshot, OPENAPI_SNAPSHOT_PATH } from "../src/orpc/openapi"

// Writes the API's contract to the file `openapi.test.ts` compares against. Run it after any
// change to a route and commit the result. The package script preloads the test fallbacks, so
// it runs in a clean clone without a `.env`: the document reads no configuration.

writeFileSync(OPENAPI_SNAPSHOT_PATH, await formatOpenApiSnapshot())
console.info(`Wrote ${OPENAPI_SNAPSHOT_PATH}`)

// The router imports the database client, whose pool would keep the process open.
await db.$disconnect()
