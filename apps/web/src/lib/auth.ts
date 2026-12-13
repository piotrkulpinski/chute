import { PASSWORD_MIN_LENGTH } from "@chute/core/auth"
import { redirect, useNavigate } from "@tanstack/react-router"
import { formatOtp } from "@underpin/ui/otp"
import { twoFactorClient } from "better-auth/client/plugins"
import { createAuthClient } from "better-auth/react"
import { z } from "zod"
import { queryClient } from "~/lib/query-client"
import { findSafeRedirect } from "~/lib/safe-redirect"
import { toastFailure } from "~/lib/toast"

/**
 * Sign-in for the web app: Better Auth sessions from an email and a password, then a code from an
 * authenticator app, on the app's own origin at `/api/auth`, so the session cookie is
 * first-party.
 */
const authClient = createAuthClient({ plugins: [twoFactorClient()] })

export const { useSession } = authClient

/** The sign-in form's values. */
export const signInSchema = z.object({
  email: z.email("Enter an email address."),
  password: z.string().min(1, "Enter your password."),
})

/** How many digits an authenticator app's code has. */
const TOTP_CODE_LENGTH = 6

/**
 * How a Better Auth backup code is grouped: `aB3xK-9mQ2z`, ten letters and digits around a dash.
 * The field takes the characters alone, and the dash goes back in before the API checks it.
 */
export const BACKUP_CODE_GROUPS = [5, 5]

export const BACKUP_CODE_LENGTH = 10

/** A code from the authenticator app. */
export const codeSchema = z.object({
  code: z.string().length(TOTP_CODE_LENGTH, `Enter all ${TOTP_CODE_LENGTH} digits.`),
})

/** A backup code, without its dash. */
export const backupCodeSchema = z.object({
  code: z.string().length(BACKUP_CODE_LENGTH, `Enter all ${BACKUP_CODE_LENGTH} characters.`),
})

/** The password that confirms setting up two-factor sign-in. */
export const passwordSchema = signInSchema.pick({ password: true })

/** The account form's values. */
export const signUpSchema = z.object({
  name: z.string().trim().min(1, "Enter your name."),
  email: z.email("Enter an email address."),
  password: z.string().min(PASSWORD_MIN_LENGTH, `Use at least ${PASSWORD_MIN_LENGTH} characters.`),
})

/** The page a sign-in returns to: a path on this origin, never another site. */
export const redirectSearchSchema = z.object({
  redirect: z
    .string()
    .optional()
    .catch(undefined)
    .transform(target =>
      target === undefined ? undefined : findSafeRedirect(target, location.origin),
    ),
})

type SessionState = ReturnType<typeof useSession>

interface SessionStore {
  get(): SessionState
  listen(listener: (state: SessionState) => void): () => void
}

// Better Auth types its stores loosely. This one is the store behind `useSession`.
const sessionStore = authClient.$store.atoms.session as SessionStore
let keepsStoreMounted = false

/**
 * The session as the route guard sees it, read from the store behind `useSession`. The first
 * call keeps that store mounted for the life of the page, so the sidebar reuses the guard's
 * answer and later navigations read it without a request. The guard only shapes the UI: every
 * RPC checks the cookie again on the server.
 */
export function readSession() {
  if (!keepsStoreMounted) {
    keepsStoreMounted = true
    sessionStore.listen(() => {})
  }

  return new Promise<SessionState>(resolve => {
    function settle(state: SessionState) {
      if (state.isPending || state.isRefetching) return false
      resolve(state)
      return true
    }

    if (settle(sessionStore.get())) return
    const unsubscribe = sessionStore.listen(state => {
      if (settle(state)) unsubscribe()
    })
  })
}

/**
 * Reloads the session into the store, so the guard sees a sign-in before the navigation that
 * follows it. Better Auth refreshes the store on its own a moment later, too late for that.
 */
async function refreshSession() {
  await sessionStore.get().refetch()
}

/** What the password step of a sign-in led to: a session, or the code step. */
type PasswordSignIn = "signedIn" | "codeRequired"

/**
 * The password step of a sign-in. For a person with two-factor sign-in set up, the API answers
 * `twoFactorRedirect` with no session, and the code step finishes the sign-in. Better Auth
 * answers a failure as `{ error }`, so it is thrown here for `submit` to place.
 */
export async function signInWithPassword(
  value: z.infer<typeof signInSchema>,
): Promise<PasswordSignIn> {
  const { data, error } = await authClient.signIn.email(value)
  if (error) throw new Error(error.message ?? "Couldn’t sign in. Try again.")
  if ("twoFactorRedirect" in data && data.twoFactorRedirect) return "codeRequired"

  await refreshSession()
  return "signedIn"
}

/**
 * Creates the account, which signs it in, and loads the session the guard reads. The API
 * refuses an address `AUTH_ALLOWED_EMAILS` leaves out.
 */
export async function signUp(value: z.output<typeof signUpSchema>) {
  const { error } = await authClient.signUp.email(value)
  if (error) throw new Error(error.message ?? "Couldn’t create the account. Try again.")

  await refreshSession()
  return true
}

/** The code step of a sign-in, with a code from the app or, when `backup` is set, a backup code. */
export async function signInWithCode(code: string, { backup = false } = {}) {
  const { error } = backup
    ? await authClient.twoFactor.verifyBackupCode({ code: formatOtp(code, BACKUP_CODE_GROUPS) })
    : await authClient.twoFactor.verifyTotp({ code })
  if (error) throw new Error(error.message ?? "Couldn’t check the code. Try again.")

  await refreshSession()
  return true
}

/**
 * Starts the setup with the person's password. Answers the `otpauth://` URI the app scans and
 * the backup codes, which the API shows this once.
 */
export async function startTwoFactorSetup(password: string) {
  const { data, error } = await authClient.twoFactor.enable({ password })
  if (error) throw new Error(error.message ?? "Couldn’t start the setup. Try again.")
  if (!("totpURI" in data) || !data.totpURI) throw new Error("Couldn’t start the setup. Try again.")

  return { totpUri: data.totpURI, backupCodes: data.backupCodes ?? [] }
}

/**
 * Finishes the setup with the app's first code. The API ends the person's other sessions, which
 * only a password made.
 */
export async function finishTwoFactorSetup(code: string) {
  const { error } = await authClient.twoFactor.verifyTotp({ code })
  if (error) throw new Error(error.message ?? "Couldn’t check the code. Try again.")

  await refreshSession()
  return true
}

/** Sends a signed-in reader from the sign-in or account page on to where they were headed. */
export async function skipIfSignedIn(target: string | undefined) {
  const { data: session } = await readSession()
  if (session) throw redirect({ href: target ?? "/", replace: true })
}

/**
 * Signs out and returns to the sign-in page. A failure shows in a toast and leaves the reader
 * where they are. The one handler behind every control that says "Sign out".
 */
export function useSignOut() {
  const navigate = useNavigate()

  return async function signOut() {
    const { error } = await authClient.signOut()
    if (error) {
      toastFailure(error.message ?? "Couldn’t sign out")
      return
    }

    await refreshSession()
    // Every cached answer belongs to the account that just left.
    queryClient.clear()
    void navigate({ to: "/login", search: {}, ignoreBlocker: true })
  }
}
