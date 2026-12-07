import { AuthCard, type AuthCardProps } from "@underpin/ui/auth-card"
import { Form, type formComponents, type SubmittableForm } from "@underpin/ui/form"
import type { ReactNode } from "react"

interface AuthFormProps extends Omit<AuthCardProps, "children" | "error"> {
  form: SubmittableForm & typeof formComponents
  submitLabel: string
  /** The fields, above the submit. */
  children: ReactNode
}

/** An `AuthCard` holding a form: its error above the fields, its submit under them. */
export function AuthForm({ form, submitLabel, children, ...card }: AuthFormProps) {
  return (
    <form.AppForm>
      <AuthCard {...card} error={<form.FormError />}>
        <Form form={form} className="flex flex-col gap-4">
          {children}
          <form.SubmitButton size="lg">{submitLabel}</form.SubmitButton>
        </Form>
      </AuthCard>
    </form.AppForm>
  )
}
