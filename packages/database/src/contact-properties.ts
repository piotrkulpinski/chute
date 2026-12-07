import type { ContactProperty } from "./generated/client/client"
import type { ContactPropertyType } from "./generated/client/enums"
import { db, type Transaction } from "./index"

/** The queries for a workspace's contact property schema. */

interface PropertyKey {
  workspaceId: string
  id: string
}

interface CreateContactPropertyOptions {
  workspaceId: string
  name: string
  type: ContactPropertyType
  label: string
  options: string[]
}

interface UpdateContactPropertyOptions extends PropertyKey {
  label?: string
  options?: string[]
}

/**
 * The workspace's property schema, oldest first, so the order a person added them in holds.
 * Properties created in the same millisecond fall back to their names, so the order stays stable.
 */
export async function listContactProperties(workspaceId: string) {
  return await db.contactProperty.findMany({
    where: { workspaceId },
    orderBy: [{ createdAt: "asc" }, { name: "asc" }],
  })
}

/** A property of the workspace, or undefined. */
export async function findContactProperty({ workspaceId, id }: PropertyKey) {
  const property = await db.contactProperty.findFirst({ where: { id, workspaceId } })
  return property ?? undefined
}

/**
 * Adds a property to the schema. Only an `enum` keeps its options. Throws a unique violation
 * when the workspace already has a property of that name.
 */
export async function createContactProperty({ options, ...data }: CreateContactPropertyOptions) {
  return await db.contactProperty.create({
    data: { ...data, options: data.type === "enum" ? options : [] },
  })
}

/** How many of the workspace's contacts hold one of these values in a property. */
async function countContactsWithValues(
  transaction: Transaction,
  workspaceId: string,
  name: string,
  values: string[],
) {
  if (values.length === 0) return 0

  const [row] = await transaction.$queryRaw<{ count: bigint }[]>`
    SELECT count(*) AS count FROM "Contact"
    WHERE "workspaceId" = ${workspaceId} AND "properties" ->> ${name} = ANY(${values})`

  return Number(row?.count ?? 0)
}

/**
 * Renames a property's label or changes an `enum`'s options. An option that contacts still hold
 * cannot be removed, since their stored value would fail the schema: the answer then says how
 * many hold it. A property of another type answers `notEnum` to any options. Undefined when the
 * property is gone. The check and the change run in one transaction that holds the property's
 * row, so two edits of one property apply one after the other.
 */
export async function updateContactProperty({
  workspaceId,
  id,
  label,
  options,
}: UpdateContactPropertyOptions): Promise<
  | { property: ContactProperty }
  | { inUse: number; removed: string[] }
  | { notEnum: true }
  | undefined
> {
  return await db.$transaction(async transaction => {
    await transaction.$queryRaw`
      SELECT 1 FROM "ContactProperty" WHERE "id" = ${id} AND "workspaceId" = ${workspaceId} FOR UPDATE`
    const property = await transaction.contactProperty.findFirst({ where: { id, workspaceId } })
    if (!property) return

    if (options !== undefined && property.type !== "enum") return { notEnum: true as const }

    const removed = property.options.filter(option => options && !options.includes(option))
    const inUse = await countContactsWithValues(transaction, workspaceId, property.name, removed)
    if (inUse > 0) return { inUse, removed }

    const updated = await transaction.contactProperty.update({
      where: { id },
      data: { label, options },
    })

    return { property: updated }
  })
}

/**
 * Removes a property from the schema and its value from every contact of the workspace, in one
 * transaction, so no contact keeps a value the schema does not define. Undefined when the
 * property is gone.
 */
export async function deleteContactProperty({ workspaceId, id }: PropertyKey) {
  const property = await findContactProperty({ workspaceId, id })
  if (!property) return

  await db.$transaction([
    db.contactProperty.delete({ where: { id } }),
    db.$executeRaw`
      UPDATE "Contact" SET "properties" = "properties" - ${property.name}, "updatedAt" = now()
      WHERE "workspaceId" = ${workspaceId} AND jsonb_exists("properties", ${property.name})`,
  ])

  return property
}
