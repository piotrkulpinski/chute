import { createOTP } from "@better-auth/utils/otp"
import { PRODUCT_NAME } from "@chute/core/product"
import { db, pool, requireRow } from "@chute/database"
import { accounts, twoFactors, users } from "@chute/database/schema"
import { hashPassword, symmetricEncrypt } from "better-auth/crypto"
import { eq } from "drizzle-orm"
import { env, isLocalStage } from "../src/env"

// Creates the local demo account with two-factor sign-in already set up, so a person or an agent
// signs in without scanning a code. The password and the authenticator secret are fixed and
// public, so the script refuses to run outside development and the tests. Each run recreates the
// account and prints a fresh code. The rows are written directly, since the demo password is
// shorter than sign-up accepts.

const DEMO_EMAIL = "demo@example.com"
const DEMO_PASSWORD = "demo1234"

// Better Auth reads a stored secret as the key's UTF-8 bytes, as it does the ones it generates.
const DEMO_TOTP_SECRET = "local-demo-authenticator-secret0"

if (!isLocalStage(env.NODE_ENV)) {
  throw new Error("The demo account holds a public password. Seed it only in development.")
}

const password = await hashPassword(DEMO_PASSWORD)
const secret = await symmetricEncrypt({ key: env.BETTER_AUTH_SECRET, data: DEMO_TOTP_SECRET })
const backupCodes = await symmetricEncrypt({ key: env.BETTER_AUTH_SECRET, data: "[]" })

await db.transaction(async transaction => {
  await transaction.delete(users).where(eq(users.email, DEMO_EMAIL))

  const user = requireRow(
    await transaction
      .insert(users)
      .values({ name: "Demo", email: DEMO_EMAIL, emailVerified: true, twoFactorEnabled: true })
      .returning({ id: users.id }),
  )

  await transaction.insert(twoFactors).values({ userId: user.id, secret, backupCodes })

  // Better Auth looks up the credential account by the user's id.
  await transaction.insert(accounts).values({
    userId: user.id,
    accountId: user.id,
    providerId: "credential",
    password,
  })
})

const otp = createOTP(DEMO_TOTP_SECRET)

console.info(`Demo account: ${DEMO_EMAIL}, password ${DEMO_PASSWORD}`)
console.info(`Authenticator setup: ${otp.url(PRODUCT_NAME, DEMO_EMAIL)}`)
console.info(`Code now, valid up to 30 seconds: ${await otp.totp()}`)

await pool.end()
