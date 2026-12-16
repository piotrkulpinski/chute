import { eq } from "drizzle-orm"
import { db } from "./index"
import { users } from "./schema"
import { insertTestRow } from "./test-rows"

export async function createTestUser() {
  const { id } = await insertTestRow(users, {
    name: "Test person",
    email: `test-${crypto.randomUUID()}@example.com`,
  })

  return {
    id,
    [Symbol.asyncDispose]: async () => {
      await db.delete(users).where(eq(users.id, id))
    },
  }
}
