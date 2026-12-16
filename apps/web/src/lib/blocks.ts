import { BLOCK_VALUE_RULE, parseBlockValue } from "@chute/core/address-checks"
import { keepPreviousData, type QueryClient } from "@tanstack/react-query"
import { z } from "zod"
import { orpc } from "~/lib/api"
import type { AppInputs, AppOutputs } from "~/lib/api-contract"
import { createPagedTableSearch, getEnumListParam, getPageInput } from "~/lib/data-tables"
import { getEnumValues, isOneOf } from "~/lib/enums"

export type Block = AppOutputs["blocks"]["list"]["data"][number]

type BlockKind = Block["kind"]

type BlockAction = Block["action"]

export const BLOCK_ACTIONS = {
  block: "Block",
  allow: "Allow",
} as const satisfies Record<BlockAction, string>

export const BLOCK_KINDS = {
  address: "Address",
  domain: "Domain",
} as const satisfies Record<BlockKind, string>

const KIND_VALUES = getEnumValues(BLOCK_KINDS)

export const KIND_OPTIONS = KIND_VALUES.map(value => ({ value, label: BLOCK_KINDS[value] }))

export const BLOCKS_TABLE = createPagedTableSearch({
  readFilters: ({ kind }: { kind?: BlockKind[] }) => ({ kind: kind ?? [] }),
  writeFilters: filters => {
    const kinds = filters.kind?.filter(kind => isOneOf(KIND_VALUES, kind)) ?? []
    return { kind: kinds.length > 0 ? kinds : undefined }
  },
})

export const blocksSearchSchema = BLOCKS_TABLE.schema.extend({
  kind: getEnumListParam(KIND_VALUES),
})

type BlocksSearch = z.infer<typeof blocksSearchSchema>

export function blocksQuery(search: BlocksSearch) {
  const state = BLOCKS_TABLE.read(search)
  const input: AppInputs["blocks"]["list"] = {
    ...getPageInput(state),
    query: state.search,
    kind: search.kind,
  }

  return orpc.blocks.list.queryOptions({
    input,
    placeholderData: keepPreviousData,
    select: ({ data, total }) => ({ items: data, total }),
  })
}

export async function invalidateBlocks(queryClient: QueryClient) {
  await queryClient.invalidateQueries({ queryKey: orpc.blocks.key() })
}

export const newBlockSchema = z
  .object({
    action: z.enum(getEnumValues(BLOCK_ACTIONS)),
    kind: z.enum(KIND_VALUES),
    value: z.string().trim().min(1, "Enter the address or the domain."),
    note: z.string().trim().max(500, "Use at most 500 characters."),
  })
  .superRefine((input, context) => {
    if (input.value === "" || parseBlockValue(input.kind, input.value) !== undefined) return

    context.addIssue({ code: "custom", message: BLOCK_VALUE_RULE[input.kind], path: ["value"] })
  })
