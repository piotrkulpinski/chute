import { PRODUCT_NAME } from "@chute/core/product"
import { createFileRoute, Link, redirect as redirectTo, useNavigate } from "@tanstack/react-router"
import { useAppForm } from "@underpin/ui/app-form"
import { AuthCard } from "@underpin/ui/auth-card"
import { AuthForm } from "@underpin/ui/auth-form"
import { Button } from "@underpin/ui/button"
import { Collapse } from "@underpin/ui/collapse"
import { CopyButton } from "@underpin/ui/copy-button"
import { DetailRow } from "@underpin/ui/detail-row"
import { KeyIcon } from "@underpin/ui/icons"
import { InlineAction } from "@underpin/ui/inline-action"
import { TextLink } from "@underpin/ui/text-link"
import { QRCodeSVG } from "qrcode.react"
import { useState } from "react"
import {
  codeSchema,
  finishTwoFactorSetup,
  passwordSchema,
  readSession,
  redirectSearchSchema,
  startTwoFactorSetup,
  useSignOut,
} from "~/lib/auth"
import { downloadText } from "~/lib/download"
import { submit } from "~/lib/forms"
import { DownloadIcon } from "~/lib/icons"
import { useDocumentTitle } from "~/lib/title"
import { toastError } from "~/lib/toast"

/**
 * Where a session from a password alone sets up two-factor sign-in. The API refuses every other
 * call from it, and every later sign-in asks for a code after the password. Signing out stays
 * open here, since the guard sends every other page back to this one.
 */
export const Route = createFileRoute("/_public/two-factor")({
  validateSearch: redirectSearchSchema,
  beforeLoad: async ({ search }) => {
    const { data: session } = await readSession()
    if (!session) throw redirectTo({ to: "/login", search: { redirect: search.redirect } })
    if (session.user.twoFactorEnabled) {
      throw redirectTo({ href: search.redirect ?? "/", replace: true })
    }
  },
  component: TwoFactorPage,
})

type Setup = Awaited<ReturnType<typeof startTwoFactorSetup>>

/** The key an app takes typed in, for a reader who cannot scan the code. */
function getSetupKey(totpUri: string) {
  return new URL(totpUri).searchParams.get("secret") ?? ""
}

/** The setup key in groups of four, as an app shows one, so it reads back without losing place. */
function formatSetupKey(key: string) {
  return key.match(/.{1,4}/g)?.join(" ") ?? key
}

function SignOutFooter() {
  const signOut = useSignOut()

  return (
    <>
      Not now?{" "}
      <TextLink
        render={
          <Link
            to="/login"
            onClick={event => {
              // The session must end before the sign-in page loads, or it sends the reader back.
              event.preventDefault()
              void signOut().catch(toastError)
            }}
          />
        }
      >
        Sign out
      </TextLink>
    </>
  )
}

interface PasswordStepProps {
  onStarted: (setup: Setup) => void
}

function PasswordStep({ onStarted }: PasswordStepProps) {
  const form = useAppForm({
    defaultValues: { password: "" },
    validators: { onDynamic: passwordSchema },
    onSubmit: async ({ value, formApi }) => {
      const setup = await submit(formApi, () => startTwoFactorSetup(value.password), {
        inline: true,
      })
      if (setup) onStarted(setup)
    },
  })

  return (
    <AuthForm
      form={form}
      icon={<KeyIcon />}
      title="Set up two-factor sign-in"
      description="Every sign-in asks for a code from an authenticator app after your password. Confirm your password to start."
      submitLabel="Continue"
      footer={<SignOutFooter />}
    >
      <form.AppField name="password">
        {field => (
          <field.TextField
            allowPasswordManager
            label="Password"
            type="password"
            autoComplete="current-password"
          />
        )}
      </form.AppField>
    </AuthForm>
  )
}

interface CodeStepProps {
  setup: Setup
  onFinished: () => void
}

/** Pairs the app: its QR code, the key behind it for typing in, and the app's first code. */
function CodeStep({ setup, onFinished }: CodeStepProps) {
  const [showKey, setShowKey] = useState(false)
  const setupKey = getSetupKey(setup.totpUri)

  const form = useAppForm({
    defaultValues: { code: "" },
    validators: { onDynamic: codeSchema },
    onSubmit: async ({ value, formApi }) => {
      const finished = await submit(formApi, () => finishTwoFactorSetup(value.code), {
        inline: true,
      })
      if (finished) onFinished()
    },
  })

  return (
    <AuthForm
      form={form}
      icon={<KeyIcon />}
      title="Scan the code"
      description="Scan it with an authenticator app, such as 1Password or Google Authenticator, then enter the 6-digit code the app shows."
      submitLabel="Verify"
      footer={<SignOutFooter />}
    >
      <div className="flex flex-col items-center">
        <div className="rounded-lg bg-white p-3 ring-1 ring-edge">
          <QRCodeSVG value={setup.totpUri} size={160} title="Setup code for an authenticator app" />
        </div>

        <InlineAction
          aria-expanded={showKey}
          className="mt-3 text-sm"
          onClick={() => setShowKey(!showKey)}
        >
          {showKey ? "Hide the setup key" : "Can’t scan it? Enter a setup key"}
        </InlineAction>

        <Collapse open={showKey} className="w-full">
          <DetailRow
            density="form"
            label="Setup key"
            description="Add it in the app as a time-based key."
            className="pt-4"
          >
            {/* Wrapped rather than in a field: a key runs to 52 characters, and a field would cut it. */}
            <div className="flex items-start gap-3 rounded-lg bg-fill-subtle p-3">
              <code className="flex-1 font-mono text-sm text-ink wrap-anywhere">
                {formatSetupKey(setupKey)}
              </code>
              <CopyButton value={setupKey} />
            </div>
          </DetailRow>
        </Collapse>
      </div>

      <form.AppField name="code">
        {field => <field.OtpField label="Code from the app" size="lg" submitOnComplete />}
      </form.AppField>
    </AuthForm>
  )
}

interface BackupCodesStepProps {
  backupCodes: string[]
  onDone: () => void
}

/**
 * The backup codes, once the app is paired. The API shows them this once, so the step offers a
 * copy and a file before it lets the reader go.
 */
function BackupCodesStep({ backupCodes, onDone }: BackupCodesStepProps) {
  const text = backupCodes.join("\n")

  return (
    <AuthCard
      icon={<KeyIcon />}
      title="Save your backup codes"
      description="If you lose your phone, each code signs you in once. They show only now, so keep them in a password manager or print them."
    >
      <div className="flex flex-col gap-4">
        <div className="rounded-lg bg-fill-subtle p-4">
          <ol
            aria-label="Backup codes"
            className="grid grid-cols-2 gap-x-6 gap-y-2 text-center font-mono text-sm text-ink tabular-nums"
          >
            {backupCodes.map(code => (
              <li key={code}>{code}</li>
            ))}
          </ol>

          <div className="mt-4 grid grid-cols-2 gap-2">
            <CopyButton value={text} label="Copy" size="md" />
            <Button
              variant="secondary"
              prefix={<DownloadIcon />}
              onClick={() =>
                downloadText(
                  `${text}\n`,
                  `${PRODUCT_NAME.toLowerCase()}-backup-codes.txt`,
                  "text/plain",
                )
              }
            >
              Download
            </Button>
          </div>
        </div>

        <Button size="lg" onClick={onDone}>
          I’ve saved my codes
        </Button>
      </div>
    </AuthCard>
  )
}

function TwoFactorPage() {
  const { redirect } = Route.useSearch()
  const navigate = useNavigate()
  const [setup, setSetup] = useState<Setup>()
  const [paired, setPaired] = useState(false)
  useDocumentTitle("Set up two-factor sign-in")

  if (!setup) return <PasswordStep onStarted={setSetup} />
  if (!paired) return <CodeStep setup={setup} onFinished={() => setPaired(true)} />

  return (
    <BackupCodesStep
      backupCodes={setup.backupCodes}
      onDone={() => void navigate({ href: redirect ?? "/", replace: true })}
    />
  )
}
