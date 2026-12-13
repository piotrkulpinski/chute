import { PRODUCT_NAME } from "@chute/core/product"
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router"
import { useAppForm } from "@underpin/ui/app-form"
import { AuthForm } from "@underpin/ui/auth-form"
import { TextLink } from "@underpin/ui/text-link"
import { useState } from "react"
import {
  BACKUP_CODE_GROUPS,
  BACKUP_CODE_LENGTH,
  backupCodeSchema,
  codeSchema,
  redirectSearchSchema,
  signInSchema,
  signInWithCode,
  signInWithPassword,
  skipIfSignedIn,
} from "~/lib/auth"
import { submit } from "~/lib/forms"
import { useDocumentTitle } from "~/lib/title"

export const Route = createFileRoute("/_public/login")({
  validateSearch: redirectSearchSchema,
  beforeLoad: ({ search }) => skipIfSignedIn(search.redirect),
  component: LoginPage,
})

interface PasswordStepProps {
  onSignedIn: () => void
  onCodeRequired: () => void
}

function PasswordStep({ onSignedIn, onCodeRequired }: PasswordStepProps) {
  const { redirect } = Route.useSearch()

  const form = useAppForm({
    defaultValues: { email: "", password: "" },
    validators: { onDynamic: signInSchema },
    onSubmit: async ({ value, formApi }) => {
      const result = await submit(formApi, () => signInWithPassword(value), { inline: true })
      if (result === "signedIn") onSignedIn()
      if (result === "codeRequired") onCodeRequired()
    },
  })

  return (
    <AuthForm
      form={form}
      title={`Sign in to ${PRODUCT_NAME}`}
      submitLabel="Sign in"
      footer={
        <>
          New here?{" "}
          <TextLink render={<Link to="/register" search={{ redirect }} />}>
            Create an account
          </TextLink>
        </>
      }
    >
      <form.AppField name="email">
        {field => (
          <field.TextField
            allowPasswordManager
            label="Email"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
          />
        )}
      </form.AppField>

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
  backup: boolean
  onBackupChange: (backup: boolean) => void
  onSignedIn: () => void
}

/**
 * The second step, after the password: a code from the authenticator app, or a backup code. The
 * code goes out as soon as its last character is in.
 */
function CodeStep({ backup, onBackupChange, onSignedIn }: CodeStepProps) {
  const { redirect } = Route.useSearch()

  const form = useAppForm({
    defaultValues: { code: "" },
    validators: { onDynamic: backup ? backupCodeSchema : codeSchema },
    onSubmit: async ({ value, formApi }) => {
      const signedIn = await submit(formApi, () => signInWithCode(value.code, { backup }), {
        inline: true,
      })
      if (signedIn) onSignedIn()
    },
  })

  return (
    <AuthForm
      form={form}
      title={backup ? "Enter a backup code" : "Enter your code"}
      description={
        backup
          ? "Use one of the backup codes you saved when you set up two-factor sign-in. Each works once."
          : "Open your authenticator app and enter the 6-digit code for this account."
      }
      submitLabel="Continue"
      footer={
        <>
          {backup ? "Have your app?" : "No access to your app?"}{" "}
          <TextLink
            render={
              <Link
                to="/login"
                search={{ redirect }}
                onClick={event => {
                  // Switches the step in place: the password step already passed.
                  event.preventDefault()
                  onBackupChange(!backup)
                }}
              />
            }
          >
            {backup ? "Use the app’s code" : "Use a backup code"}
          </TextLink>
        </>
      }
    >
      <form.AppField name="code">
        {field =>
          backup ? (
            <field.OtpField
              label="Backup code"
              length={BACKUP_CODE_LENGTH}
              groups={BACKUP_CODE_GROUPS}
              characters="alphanumeric"
              // oxlint-disable-next-line jsx-a11y/no-autofocus -- the step replaces the control that had focus, and the code is its one field
              autoFocus
              submitOnComplete
            />
          ) : (
            <field.OtpField
              label="Code"
              size="lg"
              // oxlint-disable-next-line jsx-a11y/no-autofocus -- the step replaces the control that had focus, and the code is its one field
              autoFocus
              submitOnComplete
            />
          )
        }
      </form.AppField>
    </AuthForm>
  )
}

function LoginPage() {
  const { redirect } = Route.useSearch()
  const navigate = useNavigate()
  const [step, setStep] = useState<"password" | "code" | "backup">("password")
  useDocumentTitle("Sign in")

  function goOn() {
    void navigate({ href: redirect ?? "/", replace: true })
  }

  if (step !== "password") {
    // Keyed by the kind of code, so switching starts a fresh form with its own rules.
    return (
      <CodeStep
        key={step}
        backup={step === "backup"}
        onBackupChange={backup => setStep(backup ? "backup" : "code")}
        onSignedIn={goOn}
      />
    )
  }

  return <PasswordStep onSignedIn={goOn} onCodeRequired={() => setStep("code")} />
}
