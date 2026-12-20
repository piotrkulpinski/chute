import { fileURLToPath } from "node:url"
import { PRODUCT_NAME } from "@chute/core/product"
import { OpenAPIGenerator } from "@orpc/openapi"
import { traverseContractProcedures } from "@orpc/server"
import { ZodToJsonSchemaConverter } from "@orpc/zod/zod4"
import { listOperations } from "@underpin/mcp/openapi"
import { appRouter } from "./router"

export const OPENAPI_PREFIX = "/v1"

/** The committed copy of the API's contract, so a change to it shows in a pull request's diff. */
export const OPENAPI_SNAPSHOT_PATH = fileURLToPath(new URL("../../openapi.json", import.meta.url))

const generator = new OpenAPIGenerator({ schemaConverters: [new ZodToJsonSchemaConverter()] })

const DESCRIPTION = [
  `The ${PRODUCT_NAME} API. Every call sends an API key as \`Authorization: Bearer <key>\`.`,
  "A key belongs to one workspace and holds scopes: a call outside them answers 403.",
].join(" ")

/**
 * The OpenAPI document of the API. Its server is the relative `/v1`, so the document reads the
 * same on every deployment and every machine.
 */
export async function getOpenApiSpec() {
  const spec = await generator.generate(appRouter, {
    info: { title: `${PRODUCT_NAME} API`, version: "1.0.0", description: DESCRIPTION },
    servers: [{ url: OPENAPI_PREFIX }],
    security: [{ apiKey: [] }],
    components: {
      securitySchemes: {
        apiKey: { type: "http", scheme: "bearer", description: "An API key, `chute_…`." },
      },
    },
  })
  // MCP groups operations into tools by their router namespace (the tag) and leaf (`x-action`).
  // Copied from Slype until `@underpin/mcp` tags them itself.
  const operations = new Map(
    listOperations(spec).map(({ operation }) => [operation.operationId, operation]),
  )
  traverseContractProcedures({ router: appRouter, path: [] }, ({ contract, path }) => {
    const operation = operations.get(contract["~orpc"].route.operationId)
    if (operation) Object.assign(operation, { tags: path.slice(0, -1), "x-action": path.at(-1) })
  })
  return spec
}

export async function formatOpenApiSnapshot() {
  return `${JSON.stringify(await getOpenApiSpec(), null, 2)}\n`
}
