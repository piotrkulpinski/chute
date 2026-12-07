import { fileURLToPath } from "node:url"
import { PRODUCT_NAME } from "@chute/core/product"
import { OpenAPIGenerator } from "@orpc/openapi"
import { ZodToJsonSchemaConverter } from "@orpc/zod/zod4"
import { appRouter } from "./router"

/** The path the OpenAPI handler serves the router under. */
export const OPENAPI_PREFIX = "/v1"

/** The committed copy of the API's contract, so a change to it shows in a pull request's diff. */
export const OPENAPI_SNAPSHOT_PATH = fileURLToPath(new URL("../../openapi.json", import.meta.url))

/** Reads a Zod schema as JSON Schema: for the document, and for the MCP tools' inputs. */
export const SCHEMA_CONVERTER = new ZodToJsonSchemaConverter()

const generator = new OpenAPIGenerator({ schemaConverters: [SCHEMA_CONVERTER] })

const DESCRIPTION = [
  `The ${PRODUCT_NAME} API. Every call sends an API key as \`Authorization: Bearer <key>\`.`,
  "A key belongs to one workspace and holds scopes: a call outside them answers 403.",
].join(" ")

/**
 * The OpenAPI document of the API. Its server is the relative `/v1`, so the document reads the
 * same on every deployment and every machine.
 */
export async function getOpenApiSpec() {
  return await generator.generate(appRouter, {
    info: { title: `${PRODUCT_NAME} API`, version: "1.0.0", description: DESCRIPTION },
    servers: [{ url: OPENAPI_PREFIX }],
    security: [{ apiKey: [] }],
    components: {
      securitySchemes: {
        apiKey: { type: "http", scheme: "bearer", description: "An API key, `chute_…`." },
      },
    },
  })
}

/** The OpenAPI document as the snapshot file holds it. */
export async function formatOpenApiSnapshot() {
  return `${JSON.stringify(await getOpenApiSpec(), null, 2)}\n`
}
