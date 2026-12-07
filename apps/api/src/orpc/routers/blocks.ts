import { BLOCK_VALUE_RULE, parseBlockValue } from "@chute/core/address-checks"
import { createBlock, listBlocks, removeBlock } from "@chute/database/blocks"
import { ORPCError } from "@orpc/server"
import { z } from "zod"
import { adminProcedure, personProcedure } from "../procedures"
import { blockAction, blockKind, blockOutput } from "../schemas"

/**
 * The account's blocks and allows. A block is an address or a domain no workspace sends to or
 * stores as a new contact. An allow lets one pass the disposable domain check, and a block still
 * wins. Neither belongs to a workspace, so these routes name none. An `admin` key of any
 * workspace may list them and add a block. Only a person may add an allow or remove either,
 * since both open mail to an address.
 */

const MAX_PER_PAGE = 100

export const blocksRouter = {
  list: adminProcedure
    .meta({ readOnly: true })
    .route({
      method: "GET",
      path: "/blocks",
      operationId: "listBlocks",
      summary: "List blocked and allowed addresses and domains",
      description: [
        "The account's blocks and allows, which hold in every workspace, newest first, one page at",
        "a time, with how many match across every page. Search by part of the value and filter by",
        "action and kind. Needs the `admin` scope.",
      ].join(" "),
    })
    .input(
      z.object({
        query: z.string().trim().max(320).optional().describe("Part of the address or domain."),
        action: blockAction.optional().describe("Only blocks, or only allows."),
        // One kind arrives as a plain query value, several as `kind[]=a&kind[]=b`.
        kind: z
          .union([
            z.array(blockKind).max(blockKind.options.length),
            blockKind.transform(kind => [kind]),
          ])
          .optional()
          .describe("Only blocks of these kinds."),
        page: z.coerce.number().int().min(1).default(1),
        perPage: z.coerce.number().int().min(1).max(MAX_PER_PAGE).default(50),
      }),
    )
    .output(z.object({ data: z.array(blockOutput), total: z.number().int() }))
    .handler(async ({ input }) => {
      return await listBlocks({
        query: input.query,
        action: input.action,
        kinds: input.kind,
        page: input.page,
        perPage: input.perPage,
      })
    }),

  create: adminProcedure
    .meta({ idempotent: true })
    .route({
      method: "POST",
      path: "/blocks",
      operationId: "createBlock",
      summary: "Block or allow an address or a domain",
      outputStructure: "detailed",
      description: [
        "A block stops every workspace from sending to the address, or to every address on the",
        "domain and its subdomains, and from storing one as a new contact. A send to it is stored",
        "`failed` and answers 422 with the reason `blocked`. Contacts already stored stay as they",
        "are. An allow lets the address or domain pass the disposable domain check, and a block",
        "still wins over it, and only a signed-in person may add one. Answers 201 with a new row",
        "and 200 with the one the value already has. Needs the `admin` scope.",
      ].join(" "),
    })
    .input(
      z
        .object({
          action: blockAction.default("block"),
          kind: blockKind.describe("`address` for one address, `domain` for a whole domain."),
          value: z
            .string()
            .trim()
            .min(1)
            .max(320)
            .describe("The address, or the domain without `@`, such as `example.com`."),
          note: z.string().trim().min(1).max(500).optional().describe("Why it is added."),
        })
        // The value in its stored form, so the handler never sees one that misses its kind.
        .transform((input, context) => {
          const value = parseBlockValue(input.kind, input.value)
          if (value !== undefined) return { ...input, value }

          context.addIssue({
            code: "custom",
            message: BLOCK_VALUE_RULE[input.kind],
            path: ["value"],
          })
          return z.NEVER
        }),
    )
    .output(
      z.union([
        z.object({ status: z.literal(201), body: blockOutput }),
        z.object({ status: z.literal(200), body: blockOutput }),
      ]),
    )
    .handler(async ({ input, context }) => {
      // An allow weakens a check for every workspace, so only a person adds one, as only a person
      // removes a block.
      if (input.action === "allow" && context.caller.kind !== "person") {
        throw new ORPCError("FORBIDDEN", { message: "Only a signed-in person may add an allow." })
      }

      const { block, created } = await createBlock({
        action: input.action,
        kind: input.kind,
        value: input.value,
        note: input.note,
        userId: context.caller.kind === "person" ? context.caller.userId : undefined,
      })

      return created ? { status: 201 as const, body: block } : { status: 200 as const, body: block }
    }),

  // Person-only, so off every API key and the MCP server: a removed block lets every workspace
  // send to the address again, and a removed allow refuses mail an app relies on.
  remove: personProcedure
    .route({
      method: "DELETE",
      path: "/blocks/{id}",
      operationId: "removeBlock",
      summary: "Remove a block or an allow",
      description:
        "A removed block lets every workspace send to the address or domain again. A removed allow puts it back under the disposable domain check. Only a signed-in person may do this.",
    })
    .input(z.object({ id: z.string().min(1).describe("The block's id.") }))
    .output(blockOutput)
    .handler(async ({ input }) => {
      const block = await removeBlock(input.id)
      if (!block) throw new ORPCError("NOT_FOUND", { message: `No block or allow "${input.id}".` })

      return block
    }),
}
