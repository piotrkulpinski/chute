import { useMutation, useQuery } from "@tanstack/react-query"
import { createFileRoute, redirect, useRouter } from "@tanstack/react-router"
import { Button } from "@underpin/ui/button"
import { DataTableRowLink } from "@underpin/ui/data-table"
import { createDataTableColumnHelper } from "@underpin/ui/data-table-state"
import { useDataTableCountLabel } from "@underpin/ui/paged-data-table"
import { RouterPagedDataTable } from "@underpin/ui/router"
import { TableBadgeCell, TableCell, TableIdentityCell } from "@underpin/ui/table"
import { formatNumber } from "@underpin/utils"
import { toast } from "sonner"
import { ContactStatusBadge } from "~/components/contacts/contact-status-badge"
import { ContactsToolbar } from "~/components/contacts/contacts-toolbar"
import { ImportContactsButton } from "~/components/contacts/import-contacts-dialog"
import { WorkspacePage } from "~/components/layout/workspace-page"
import { TableTimeCell } from "~/components/table-time-cell"
import { orpc } from "~/lib/api"
import { contactPropertiesQuery } from "~/lib/contact-properties"
import {
  type Contact,
  CONTACTS_TABLE,
  contactSourcesQuery,
  contactsQuery,
  contactsSearchSchema,
  formatContactName,
  getExportInput,
} from "~/lib/contacts"
import { downloadText } from "~/lib/download"
import { ContactsIcon, DownloadIcon } from "~/lib/icons"
import { TABLE_TIME_WIDTH } from "~/lib/table-time"
import { toastError } from "~/lib/toast"
import { type Workspace, useWorkspace, useWorkspaceTitle } from "~/lib/workspaces"

const COLUMN = createDataTableColumnHelper<Contact>()

const COLUMNS = COLUMN.columns([
  COLUMN.accessor("email", {
    header: "Contact",
    cell: ({ row: { original: contact } }) => (
      <TableIdentityCell
        title={<DataTableRowLink>{contact.email}</DataTableRowLink>}
        detail={formatContactName(contact)}
      />
    ),
  }),
  COLUMN.accessor("status", {
    header: "Status",
    meta: { width: "9rem" },
    cell: ({ row }) => (
      <TableBadgeCell>
        <ContactStatusBadge status={row.original.status} />
      </TableBadgeCell>
    ),
  }),
  COLUMN.accessor("source", {
    header: "Source",
    meta: { width: "10rem", priority: "low" },
    cell: ({ row }) => <TableCell>{row.original.source ?? "–"}</TableCell>,
  }),
  COLUMN.accessor("createdAt", {
    header: "Added",
    meta: { width: TABLE_TIME_WIDTH, priority: "medium" },
    cell: ({ row }) => <TableTimeCell linked date={row.original.createdAt} />,
  }),
])

export const Route = createFileRoute("/_authed/$workspace/contacts/")({
  validateSearch: contactsSearchSchema,
  beforeLoad: ({ location, params, search }) => {
    if (CONTACTS_TABLE.hasUnreadablePage(location.search)) {
      throw redirect({
        to: "/$workspace/contacts",
        params,
        search: { ...search, page: undefined },
        replace: true,
      })
    }
  },
  component: ContactsPage,
})

interface ExportButtonProps {
  workspace: Workspace
}

function ExportButton({ workspace }: ExportButtonProps) {
  const search = Route.useSearch()
  const exportContacts = useMutation(
    orpc.contacts.export.mutationOptions({
      onSuccess: ({ csv, count }) => {
        downloadText(csv, `${workspace.slug}-contacts.csv`, "text/csv")
        toast.success(`${formatNumber(count)} contacts exported`)
      },
      onError: toastError,
    }),
  )

  return (
    <Button
      variant="secondary"
      prefix={<DownloadIcon />}
      isPending={exportContacts.isPending}
      onClick={() => exportContacts.mutate(getExportInput(workspace.id, search))}
    >
      Export
    </Button>
  )
}

function ContactsPage() {
  const { workspace: slug } = Route.useParams()
  const search = Route.useSearch()
  const router = useRouter()
  const workspace = useWorkspace()
  const properties = useQuery(contactPropertiesQuery(workspace.id))
  const sources = useQuery(contactSourcesQuery(workspace.id))
  useWorkspaceTitle("Contacts")

  const contacts = useQuery(contactsQuery(workspace.id, search))
  const tableProps = { table: CONTACTS_TABLE, search, query: contacts }
  const count = useDataTableCountLabel({
    ...tableProps,
    scope: [Route.id, workspace.id],
    getCount: data => data.total,
  })

  return (
    <WorkspacePage
      title="Contacts"
      count={count}
      description="The people this workspace sends to, newest first."
      actions={
        <>
          <ExportButton workspace={workspace} />
          <ImportContactsButton workspace={workspace} />
        </>
      }
    >
      <RouterPagedDataTable
        aria-label="Contacts"
        columns={COLUMNS}
        {...tableProps}
        getRowId={contact => contact.id}
        getRowHref={contact =>
          router.buildLocation({
            to: "/$workspace/contacts/$contactId",
            params: { workspace: slug, contactId: contact.id },
          }).href
        }
        size="identity"
        format={value => formatNumber(value)}
        empty={{
          icon: <ContactsIcon />,
          title: "No contacts yet",
          description:
            "Contacts show here once an app adds them through the API, or you import a CSV file.",
        }}
        filtered={{
          title: "No contact matches",
          hint: "Try part of an address, or remove a filter.",
          clearLabel: "Clear filters",
        }}
        toolbar={context => (
          <ContactsToolbar
            {...context}
            properties={properties.data ?? []}
            sources={sources.data ?? []}
          />
        )}
      />
    </WorkspacePage>
  )
}
