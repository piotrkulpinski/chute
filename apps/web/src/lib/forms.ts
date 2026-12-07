import { type AnyFormApi, createFormHook, revalidateLogic } from "@tanstack/react-form"
import { fieldComponents, fieldContext, formComponents, formContext } from "@underpin/ui/form"
import { sortErrors } from "~/lib/form-errors"
import { toastFailure } from "~/lib/toast"

const formHook = createFormHook({
  fieldContext,
  formContext,
  fieldComponents,
  formComponents,
})

/**
 * The app's form hook, with every `@underpin/ui` field and form component registered:
 * `<form.AppField name="x">{field => <field.TextField />}</form.AppField>` and
 * `<form.SubmitButton />` inside a `<Form form={form}>`. A form passes its schema under
 * `validators.onDynamic`: validation is quiet until the first submit and live on every change
 * after it.
 */
// oxlint-disable-next-line func-style -- the type carries the hook's inferred generics, which a declaration would restate
export const useAppForm: typeof formHook.useAppForm = options =>
  formHook.useAppForm({ validationLogic: revalidateLogic(), ...options })

interface SubmitOptions {
  /**
   * Show an error that names no field in the form's own `FormError` rather than a toast: for a
   * form that is the whole page (sign-in), where a toast would float over nothing.
   */
  inline?: boolean
  /** The field a `CONFLICT` refusal belongs to, such as `slug`. */
  conflictField?: string
}

/**
 * Runs the request a form submits and puts a failure where the form can show it. Resolves with
 * the result, or with nothing when it failed, so `onSubmit` can act on success and
 * `handleSubmit` never rejects.
 */
export async function submit<T>(
  form: AnyFormApi,
  run: () => Promise<T>,
  options: SubmitOptions = {},
): Promise<T | undefined> {
  try {
    return await run()
  } catch (error) {
    const { message, fields } = sortErrors(
      error,
      Object.keys(form.fieldInfo),
      options.conflictField,
    )
    form.setErrorMap({ onSubmit: { form: options.inline ? message : undefined, fields } })
    if (!options.inline && message) toastFailure(message)
    return
  }
}
