import {
  SEGMENT_NAME_MAX_LENGTH,
  type SegmentFilter,
  type SegmentIssue,
} from "@chute/core/segments"
import { ORPCError } from "@orpc/client"
import { useSelector } from "@tanstack/react-form"
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { Card } from "@underpin/ui/card"
import { Form } from "@underpin/ui/form"
import { FormSection } from "@underpin/ui/form-section"
import { StatStripItem } from "@underpin/ui/stat-strip"
import { formatNumber } from "@underpin/utils"
import { useMemo } from "react"
import { toast } from "sonner"
import { SegmentBuilder } from "~/components/segments/segment-builder"
import { orpc } from "~/lib/api"
import { contactPropertiesQuery } from "~/lib/contact-properties"
import { submit, useAppForm } from "~/lib/forms"
import {
  formatSortOption,
  invalidateSegments,
  parseSortOption,
  type Segment,
  segmentFormSchema,
  type SegmentFormValues,
  SORT_OPTIONS,
} from "~/lib/segments"
import { topicsQuery } from "~/lib/topics"
import { useUnsavedChanges } from "~/lib/unsaved-changes"
import { useDebouncedValue } from "~/lib/use-debounced-value"
import type { Workspace } from "~/lib/workspaces"

// The live count waits for the builder to hold still this long, so a typed value sends one
// request rather than one per key.
const PREVIEW_DEBOUNCE_MS = 400

interface RawIssue {
  message: string
  path: unknown[]
}

function isRawIssue(issue: unknown): issue is RawIssue {
  return (
    typeof issue === "object" &&
    issue !== null &&
    "message" in issue &&
    typeof issue.message === "string" &&
    "path" in issue &&
    Array.isArray(issue.path)
  )
}

/**
 * An issue's path as the builder keys its rows. The resolver's paths already hold only indexes.
 * A path from input validation runs through the request, as in `filter.conditions.0.values`, so
 * it keeps the index after each `conditions` key. An issue outside the filter has no row.
 */
function findTreePath(path: unknown[]) {
  const keys = path.map(key =>
    typeof key === "object" && key !== null && "key" in key ? key.key : key,
  )
  if (keys.every(key => typeof key === "number")) return keys as number[]
  if (keys[0] !== "filter") return

  return keys.flatMap((key, index) => {
    const next = keys[index + 1]
    return key === "conditions" && typeof next === "number" ? [next] : []
  })
}

/** The issues a refused preview names in the tree, or none for any other failure. */
function readIssues(error: unknown): SegmentIssue[] {
  if (!(error instanceof ORPCError) || error.code !== "BAD_REQUEST") return []
  const issues = (error.data as { issues?: unknown } | undefined)?.issues
  if (!Array.isArray(issues)) return []

  return issues.filter(isRawIssue).flatMap(issue => {
    const path = findTreePath(issue.path)
    return path ? [{ path, message: issue.message }] : []
  })
}

interface SegmentCountProps {
  isPending: boolean
  matched: number | undefined
  count: number | undefined
  hasIssues: boolean
  isError: boolean
}

/** How many contacts the segment holds now, and how many match before its limit. */
function SegmentCount({ isPending, matched, count, hasIssues, isError }: SegmentCountProps) {
  if (hasIssues) {
    return <p className="py-5 text-ink-muted text-sm">Fix the conditions to see the count.</p>
  }
  if (!isPending && (isError || count === undefined || matched === undefined)) {
    return (
      <p className="py-5 text-ink-muted text-sm">
        Couldn't count the contacts. Try again in a moment.
      </p>
    )
  }

  return (
    <StatStripItem
      className="py-5"
      label="Contacts"
      value={count ?? 0}
      loading={isPending}
      hint={
        matched !== undefined && count !== undefined && matched > count
          ? `The first ${formatNumber(count)} of ${formatNumber(matched)} that match.`
          : undefined
      }
    />
  )
}

interface SegmentEditorProps {
  workspace: Workspace
  /** The segment to change. Without one the editor adds a new segment. */
  segment?: Segment
}

/**
 * A segment's name, conditions, order and limit, with a live count of the contacts it holds.
 * The count runs the conditions through the API as they are, so a condition the workspace does
 * not take shows its issue under its row before the segment is saved.
 */
export function SegmentEditor({ workspace, segment }: SegmentEditorProps) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const properties = useQuery(contactPropertiesQuery(workspace.id))
  const topics = useQuery(topicsQuery(workspace.id))
  const create = useMutation(
    orpc.segments.create.mutationOptions({ onSuccess: () => invalidateSegments(queryClient) }),
  )
  const update = useMutation(
    orpc.segments.update.mutationOptions({ onSuccess: () => invalidateSegments(queryClient) }),
  )

  const defaultValues: SegmentFormValues = {
    name: segment?.name ?? "",
    description: segment?.description ?? "",
    sort: formatSortOption(segment?.sort ?? null),
    limit: segment?.limit ?? null,
    filter: segment?.filter ?? { match: "all", conditions: [] },
  }

  const form = useAppForm({
    defaultValues,
    validators: { onDynamic: segmentFormSchema },
    onSubmit: async ({ value, formApi }) => {
      const input = segmentFormSchema.parse(value)
      const fields = {
        workspace: workspace.id,
        name: input.name,
        filter: input.filter,
        sort: parseSortOption(input.sort),
      }

      const saved = await submit(
        formApi,
        () =>
          segment
            ? update.mutateAsync({
                ...fields,
                id: segment.id,
                // An empty description field clears the description.
                description: input.description || null,
                limit: input.limit,
              })
            : create.mutateAsync({
                ...fields,
                // An empty description field means the segment has none.
                description: input.description || undefined,
                limit: input.limit ?? undefined,
              }),
        { conflictField: "name" },
      )
      if (!saved) return

      toast.success(segment ? "Segment saved" : "Segment added")
      formApi.reset({ ...value, sort: formatSortOption(saved.sort), limit: saved.limit })
      if (!segment) {
        void navigate({
          ignoreBlocker: true,
          to: "/$workspace/segments/$segmentId",
          params: { workspace: workspace.slug, segmentId: saved.id },
          replace: true,
        })
      }
    },
  })

  const hasChanges = useSelector(form.store, state => !state.isDefaultValue)
  useUnsavedChanges(hasChanges)
  const filter = useSelector(form.store, state => state.values.filter as SegmentFilter)
  const limit = useSelector(form.store, state => state.values.limit)
  const input = useMemo(
    () => ({ workspace: workspace.id, filter, limit: limit ?? undefined }),
    [workspace.id, filter, limit],
  )
  const previewInput = useDebouncedValue(input, PREVIEW_DEBOUNCE_MS)
  const preview = useQuery({
    ...orpc.segments.preview.queryOptions({ input: previewInput }),
    placeholderData: keepPreviousData,
    retry: false,
  })
  // Until the debounced request catches up, the issues point at the old tree's rows.
  const isSettled = previewInput === input
  const issues = isSettled ? readIssues(preview.error) : []

  return (
    <Form form={form} className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_18rem]">
      <div className="flex min-w-0 flex-col gap-5">
        <Card>
          <FormSection
            title="Details"
            description="How the segment is named in the app and the API."
          >
            <form.AppField name="name">
              {field => (
                <field.TextField
                  layout="rows"
                  label="Name"
                  maxLength={SEGMENT_NAME_MAX_LENGTH}
                  placeholder="Newest verified readers"
                />
              )}
            </form.AppField>

            <form.AppField name="description">
              {field => (
                <field.TextareaField
                  layout="rows"
                  label="Description"
                  description="Optional. What the segment is for."
                  rows={2}
                />
              )}
            </form.AppField>
          </FormSection>
        </Card>

        <Card>
          <FormSection
            title="Conditions"
            description="Who the segment holds. A topic counts a contact as a send would: never after it unsubscribed from everything or complained."
          >
            <form.AppField name="filter">
              {field => (
                <SegmentBuilder
                  value={field.state.value as SegmentFilter}
                  properties={properties.data ?? []}
                  topics={topics.data ?? []}
                  issues={issues}
                  onChange={next => field.handleChange(next)}
                />
              )}
            </form.AppField>
          </FormSection>
        </Card>

        <Card>
          <FormSection
            title="Order and limit"
            description="A limit keeps the first contacts in this order, such as the newest 1,000 signups for a warm-up."
            footer={
              segment ? (
                <form.SaveChangesButton>Save segment</form.SaveChangesButton>
              ) : (
                <form.SubmitButton>Add segment</form.SubmitButton>
              )
            }
          >
            <form.AppField name="sort">
              {field => <field.SelectField layout="rows" label="Order" items={SORT_OPTIONS} />}
            </form.AppField>

            <form.AppField name="limit">
              {field => (
                <field.NumberField
                  layout="rows"
                  label="Limit"
                  description="Optional. Leave it empty to keep every match."
                  integer
                  nullable
                  min={1}
                  placeholder="Every match"
                />
              )}
            </form.AppField>
          </FormSection>
        </Card>
      </div>

      <Card className="lg:sticky lg:top-4">
        <FormSection
          title="Contacts now"
          description="Counted as the conditions stand, saved or not."
        >
          <SegmentCount
            isPending={preview.isPending || (!isSettled && preview.isError)}
            matched={preview.data?.matched}
            count={preview.data?.count}
            hasIssues={issues.length > 0}
            isError={preview.isError}
          />
        </FormSection>
      </Card>
    </Form>
  )
}
