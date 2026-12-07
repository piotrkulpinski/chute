import { PASSWORD_MIN_LENGTH } from "@chute/core/auth"
import { PRODUCT_NAME } from "@chute/core/product"
import { db } from "@chute/database"
import { betterAuth } from "better-auth"
import { prismaAdapter } from "better-auth/adapters/prisma"
import { APIError } from "better-auth/api"
import { twoFactor } from "better-auth/plugins/two-factor"
import { env, isLocalStage } from "../env"

/**
 * Sign-in for the web app: Better Auth sessions from an email and a password, then a code from an
 * authenticator app or a backup code (the two-factor plugin). The web app reaches `/api/auth/*`
 * and `/rpc` through its own origin (Vite's proxy in dev), so the session cookie is first-party
 * and needs no CORS.
 */

interface SignUpPolicy {
  allowedEmails?: string[]
  nodeEnv?: string
}

/**
 * Whether an address may get an account. The allowed list decides when it is set. Without one,
 * only development and the tests are open, so any other stage, a misspelt one included, is
 * closed until a deploy names its people.
 */
export function isSignUpAllowed(email: string, { allowedEmails, nodeEnv }: SignUpPolicy) {
  if (allowedEmails) return allowedEmails.includes(email.toLowerCase())
  return isLocalStage(nodeEnv)
}

export const auth = betterAuth({
  baseURL: env.BETTER_AUTH_URL,
  secret: env.BETTER_AUTH_SECRET,
  trustedOrigins: [env.BETTER_AUTH_URL],
  database: prismaAdapter(db, { provider: "postgresql" }),
  telemetry: { enabled: false },
  advanced: {
    // The `customId` Prisma extension gives every row a prefixed id (`user_…`, `sess_…`).
    // Left on, Better Auth would stamp its own plain id before Prisma sees the write.
    database: { generateId: false },
  },
  emailAndPassword: {
    enabled: true,
    minPasswordLength: PASSWORD_MIN_LENGTH,
  },
  plugins: [twoFactor({ issuer: PRODUCT_NAME })],
  databaseHooks: {
    user: {
      create: {
        // Every way to create a user passes here, so no endpoint can skip the list.
        before: async user => {
          const policy = { allowedEmails: env.AUTH_ALLOWED_EMAILS, nodeEnv: env.NODE_ENV }
          if (!isSignUpAllowed(user.email, policy)) {
            throw new APIError("FORBIDDEN", { message: "This address may not create an account." })
          }
        },
      },
      update: {
        // Two-factor sign-in turns on when the first code confirms the setup. Every session the
        // person held came from a password alone, so all of them end here. The plugin then gives
        // the browser that confirmed the setup a new session.
        before: async (user, context) => {
          const userId = context?.context.session?.user.id
          if (user.twoFactorEnabled === true && userId) {
            await db.session.deleteMany({ where: { userId } })
          }
        },
      },
    },
  },
})
