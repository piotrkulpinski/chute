import { PASSWORD_MIN_LENGTH } from "@chute/core/auth"
import { PRODUCT_NAME } from "@chute/core/product"
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router"
import { TextLink } from "@underpin/ui/text-link"
import { AuthForm } from "~/components/auth/auth-form"
import {
  authClient,
  redirectSearchSchema,
  refreshSession,
  signUpSchema,
  skipIfSignedIn,
} from "~/lib/auth"
import { submit, useAppForm } from "~/lib/forms"
import { useDocumentTitle } from "~/lib/title"

export const Route = createFileRoute("/_public/register")({
  validateSearch: redirectSearchSchema,
  beforeLoad: ({ search }) => skipIfSignedIn(search.redirect),
  component: RegisterPage,
})

/**
 * Creates the account, which signs it in, and loads the session the guard reads. The API
 * refuses an address `AUTH_ALLOWED_EMAILS` leaves out.
 */
async function signUp(value: { name: string; email: string; password: string }) {
  const { error } = await authClient.signUp.email(value)
  if (error) throw new Error(error.message ?? "Couldn’t create the account. Try again.")
  await refreshSession()
  return true
}

function RegisterPage() {
  const { redirect } = Route.useSearch()
  const navigate = useNavigate()
  useDocumentTitle("Create an account")

  const form = useAppForm({
    defaultValues: { name: "", email: "", password: "" },
    validators: { onDynamic: signUpSchema },
    onSubmit: async ({ value, formApi }) => {
      const signedUp = await submit(formApi, () => signUp(signUpSchema.parse(value)), {
        inline: true,
      })
      if (signedUp) void navigate({ href: redirect ?? "/", replace: true })
    },
  })

  return (
    <AuthForm
      form={form}
      title={`Create a ${PRODUCT_NAME} account`}
      submitLabel="Create account"
      footer={
        <>
          Have an account?{" "}
          <TextLink render={<Link to="/login" search={{ redirect }} />}>Sign in</TextLink>
        </>
      }
    >
      <form.AppField name="name">
        {field => <field.TextField allowPasswordManager label="Name" autoComplete="name" />}
      </form.AppField>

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
            autoComplete="new-password"
            description={`At least ${PASSWORD_MIN_LENGTH} characters.`}
          />
        )}
      </form.AppField>
    </AuthForm>
  )
}
