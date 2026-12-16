import { and, eq, sql, inArray } from "drizzle-orm"
import { db, requireRow, type Transaction, type WorkspaceRecordKey } from "./index"
import { contactProperties, contacts } from "./schema"

/** The queries for a workspace's contact property schema. */

type ContactProperty = typeof contactProperties.$inferSelect

type CreateContactPropertyOptions = Pick<
  ContactProperty,
  "workspaceId" | "name" | "type" | "label" | "options"
>

interface UpdateContactPropertyOptions extends WorkspaceRecordKey {
  label?: string
  options?: string[]
}

/**
 * The workspace's property schema, oldest first, so the order a person added them in holds.
 * Properties created in the same millisecond fall back to their names, so the order stays stable.
 */
export async function listContactProperties(workspaceId: string) {
  return await db
    .select()
    .from(contactProperties)
    .where(eq(contactProperties.workspaceId, workspaceId))
    .orderBy(contactProperties.createdAt, contactProperties.name)
}

function buildPropertyWhere({ workspaceId, id }: WorkspaceRecordKey) {
  return and(eq(contactProperties.workspaceId, workspaceId), eq(contactProperties.id, id))
}

/** A property of the workspace, or undefined. */
export async function findContactProperty(key: WorkspaceRecordKey) {
  const [property] = await db.select().from(contactProperties).where(buildPropertyWhere(key))
  return property
}

/**
 * Adds a property to the schema. Only an `enum` keeps its options. Throws a unique violation
 * when the workspace already has a property of that name.
 */
export async function createContactProperty({ options, ...data }: CreateContactPropertyOptions) {
  return requireRow(
    await db
      .insert(contactProperties)
      .values({ ...data, options: data.type === "enum" ? options : [] })
      .returning(),
  )
}

/** How many of the workspace's contacts hold one of these values in a property. */
async function countContactsWithValues(
  transaction: Transaction,
  workspaceId: string,
  name: string,
  values: string[],
) {
  if (values.length === 0) return 0

  return await transaction.$count(
    contacts,
    and(
      eq(contacts.workspaceId, workspaceId),
      inArray(sql`${contacts.properties} ->> ${name}`, values),
    ),
  )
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
  return await db.transaction(async transaction => {
    const where = buildPropertyWhere({ workspaceId, id })
    const [property] = await transaction.select().from(contactProperties).where(where).for("update")
    if (!property) return

    if (options !== undefined && property.type !== "enum") return { notEnum: true as const }

    const removed = property.options.filter(option => options && !options.includes(option))
    const inUse = await countContactsWithValues(transaction, workspaceId, property.name, removed)
    if (inUse > 0) return { inUse, removed }

    if (label === undefined && options === undefined) return { property }
    const updated = requireRow(
      await transaction.update(contactProperties).set({ label, options }).where(where).returning(),
    )

    return { property: updated }
  })
}

/**
 * Removes a property from the schema and its value from every contact of the workspace, in one
 * transaction, so no contact keeps a value the schema does not define. Undefined when the
 * property is gone.
 */
export async function deleteContactProperty({ workspaceId, id }: WorkspaceRecordKey) {
  return await db.transaction(async transaction => {
    const [property] = await transaction
      .delete(contactProperties)
      .where(buildPropertyWhere({ workspaceId, id }))
      .returning()
    if (!property) return

    await transaction
      .update(contacts)
      .set({ properties: sql`${contacts.properties} - ${property.name}::text` })
      .where(
        and(
          eq(contacts.workspaceId, workspaceId),
          sql`jsonb_exists(${contacts.properties}, ${property.name})`,
        ),
      )
    return property
  })
}
