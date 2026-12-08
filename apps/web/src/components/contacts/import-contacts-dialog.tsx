import {
  findDuplicateHeader,
  getDefaultImportMapping,
  MAX_IMPORT_CSV_BYTES,
  PROPERTY_TARGET_PREFIX,
} from "@chute/core/contacts"
import type { CONTACT_IMPORT_FIELDS } from "@chute/core/contacts"
import { parseCsv } from "@chute/core/csv"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Button } from "@underpin/ui/button"
import { Callout, CalloutText } from "@underpin/ui/callout"
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
} from "@underpin/ui/dialog"
import { Form } from "@underpin/ui/form"
import { formatNumber, getErrorMessage } from "@underpin/utils"
import { type ChangeEvent, useRef, useState } from "react"
import { FormDialogBody } from "~/components/form-dialog-body"
import { orpc } from "~/lib/api"
import { type ContactProperty, contactPropertiesQuery } from "~/lib/contact-properties"
import { type ContactImportResult, invalidateContacts } from "~/lib/contacts"
import { submit, useAppForm } from "~/lib/forms"
import { UploadIcon } from "~/lib/icons"
import type { Workspace } from "~/lib/workspaces"

/** How many refused rows the result lists before it sums up the rest. */
const SHOWN_REJECTIONS = 50

const FIELD_LABELS: Record<(typeof CONTACT_IMPORT_FIELDS)[number], string> = {
  email: "Email",
  firstName: "First name",
  lastName: "Last name",
}

/** A file read for import: its text, and the columns its header names. */
interface CsvFile {
  name: string
  text: string
  headers: string[]
}

/** The targets a column may map to: skip, a contact field, or a property. */
function getTargetItems(properties: ContactProperty[]) {
  return {
    skip: "Skip this column",
    ...FIELD_LABELS,
    ...Object.fromEntries(
      properties.map(property => [`${PROPERTY_TARGET_PREFIX}${property.name}`, property.label]),
    ),
  }
}

/** A column's label in the mapping form. A column with an empty header gets its number. */
function formatColumnLabel(header: string, index: number) {
  return header === "" ? `Column ${index + 1}` : header
}

/** Reads a picked file, or says why it cannot be imported. */
async function readCsvFile(file: File): Promise<CsvFile | { error: string }> {
  if (file.size > MAX_IMPORT_CSV_BYTES) {
    return {
      error: `The file is over ${MAX_IMPORT_CSV_BYTES / 1024 / 1024} MB. Split it into smaller files.`,
    }
  }

  const text = await file.text()
  try {
    const [headers] = parseCsv(text)
    if (!headers) return { error: "The file is empty." }

    const duplicate = findDuplicateHeader(headers)
    if (duplicate !== undefined) {
      return { error: `The file has two columns named "${duplicate}". Rename one and try again.` }
    }

    return { name: file.name, text, headers }
  } catch (error) {
    return { error: getErrorMessage(error) }
  }
}

interface MappingFormProps {
  workspace: Workspace
  file: CsvFile
  properties: ContactProperty[]
  onImported: (result: ContactImportResult) => void
}

/** The second step: what each column of the file maps to, then the import. */
function MappingForm({ workspace, file, properties, onImported }: MappingFormProps) {
  const queryClient = useQueryClient()
  const targetItems = getTargetItems(properties)
  const defaults = getDefaultImportMapping(file.headers, properties)

  const importContacts = useMutation(
    orpc.contacts.import.mutationOptions({ onSuccess: () => invalidateContacts(queryClient) }),
  )

  const form = useAppForm({
    defaultValues: {
      columns: file.headers.map(header => ({ header, target: defaults[header] ?? "skip" })),
    },
    onSubmit: async ({ value, formApi }) => {
      const mapping = Object.fromEntries(
        value.columns.map(column => [column.header, column.target]),
      )
      const result = await submit(formApi, () =>
        importContacts.mutateAsync({ workspace: workspace.id, csv: file.text, mapping }),
      )
      if (result) onImported(result)
    },
  })

  return (
    <Form form={form} className="contents">
      <FormDialogBody
        title="Map the columns"
        description={`Pick what each column of ${file.name} holds. One must be the email. An empty cell leaves the stored value as it is.`}
        submit={<form.SubmitButton>Import contacts</form.SubmitButton>}
      >
        {file.headers.map((header, index) => (
          <form.AppField key={`${header}-${index}`} name={`columns[${index}].target`}>
            {field => (
              <field.SelectField label={formatColumnLabel(header, index)} items={targetItems} />
            )}
          </form.AppField>
        ))}
      </FormDialogBody>
    </Form>
  )
}

interface ImportResultProps {
  result: ContactImportResult
}

/** The last step: how many contacts were added and updated, and each row that was refused. */
function ImportResult({ result }: ImportResultProps) {
  const { created, updated, rejected } = result
  const hidden = rejected.length - SHOWN_REJECTIONS

  return (
    <>
      <DialogBody>
        <DialogHeader
          title="Import finished"
          description={`${formatNumber(created)} added, ${formatNumber(updated)} updated, ${formatNumber(rejected.length)} refused.`}
        />

        {rejected.length > 0 && (
          <>
            <Callout tone="warning">
              <CalloutText>
                Fix these rows and import the file again. The other rows are saved.
              </CalloutText>
            </Callout>

            <ul className="flex max-h-72 flex-col overflow-y-auto text-sm">
              {rejected.slice(0, SHOWN_REJECTIONS).map(rejection => (
                <li key={rejection.row} className="flex gap-3 border-t py-2 first:border-t-0">
                  <span className="w-14 shrink-0 text-ink-muted tabular-nums">
                    Row {rejection.row}
                  </span>
                  <span className="min-w-0 break-words">{rejection.errors.join(" ")}</span>
                </li>
              ))}
              {hidden > 0 && (
                <li className="border-t py-2 text-ink-muted">
                  And {formatNumber(hidden)} more rows.
                </li>
              )}
            </ul>
          </>
        )}
      </DialogBody>

      <DialogFooter>
        <DialogClose>Done</DialogClose>
      </DialogFooter>
    </>
  )
}

interface FilePickerProps {
  onPick: (file: CsvFile) => void
}

/** The first step: pick a CSV file with a header row. */
function FilePicker({ onPick }: FilePickerProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string>()

  async function handleChange(event: ChangeEvent<HTMLInputElement>) {
    const picked = event.target.files?.[0]
    // The same file picked again after an error should fire a change.
    event.target.value = ""
    if (!picked) return

    const file = await readCsvFile(picked)
    if ("error" in file) setError(file.error)
    else onPick(file)
  }

  return (
    <>
      <DialogBody>
        <DialogHeader
          title="Import contacts"
          description="Upload a CSV file with a header row. A contact that exists is updated, and a new address is added."
        />

        <input
          ref={inputRef}
          type="file"
          accept=".csv,text/csv"
          className="sr-only"
          aria-label="CSV file"
          onChange={event => void handleChange(event)}
        />

        {error && (
          <Callout tone="danger" live="assertive">
            <CalloutText>{error}</CalloutText>
          </Callout>
        )}
      </DialogBody>

      <DialogFooter>
        <DialogClose>Cancel</DialogClose>
        <Button prefix={<UploadIcon />} onClick={() => inputRef.current?.click()}>
          Choose CSV file…
        </Button>
      </DialogFooter>
    </>
  )
}

interface ImportContactsBodyProps {
  workspace: Workspace
}

/** The dialog's three steps, mounted fresh on every opening so each import starts clean. */
function ImportContactsBody({ workspace }: ImportContactsBodyProps) {
  const [file, setFile] = useState<CsvFile>()
  const [result, setResult] = useState<ContactImportResult>()
  const properties = useQuery(contactPropertiesQuery(workspace.id))

  if (result) return <ImportResult result={result} />
  if (!file || !properties.data) return <FilePicker onPick={setFile} />

  return (
    <MappingForm
      workspace={workspace}
      file={file}
      properties={properties.data}
      onImported={setResult}
    />
  )
}

interface ImportContactsButtonProps {
  workspace: Workspace
}

/** The page header's Import button and the dialog it opens. */
export function ImportContactsButton({ workspace }: ImportContactsButtonProps) {
  const [open, setOpen] = useState(false)

  return (
    <>
      <Button variant="secondary" prefix={<UploadIcon />} onClick={() => setOpen(true)}>
        Import…
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="lg">
          <ImportContactsBody workspace={workspace} />
        </DialogContent>
      </Dialog>
    </>
  )
}
