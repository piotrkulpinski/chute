import { getContactPropertyOperators } from "@chute/core/contact-properties"
import {
  countSegmentConditions,
  getSegmentDateOperators,
  isRelativeDateOperator,
  isSegmentGroup,
  SEGMENT_GROUP_MAX_CONDITIONS,
  SEGMENT_MAX_CONDITIONS,
  SEGMENT_MAX_DAYS,
  type SegmentCondition,
  type SegmentDateOperator,
  type SegmentFilter,
  type SegmentIssue,
  type SegmentMatch,
  type SegmentNestedGroup,
} from "@chute/core/segments"
import { Button } from "@underpin/ui/button"
import { DatePicker } from "@underpin/ui/date-picker"
import { DeleteIcon, PlusIcon } from "@underpin/ui/icons"
import { Input } from "@underpin/ui/input"
import { NumberInput } from "@underpin/ui/number-input"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@underpin/ui/select"
import { cn } from "@underpin/ui/variants"
import type { ContactProperty } from "~/lib/contact-properties"
import { CONTACT_STATUSES, type ContactStatus, formatDay, getOperatorLabel } from "~/lib/contacts"
import {
  type ConditionSubject,
  DATE_FIELD_LABELS,
  DEFAULT_DAYS,
  getConditionSubject,
  getDateOperatorLabel,
  getDefaultCondition,
  getFirstCondition,
  isDaysCondition,
} from "~/lib/segments"
import type { Topic } from "~/lib/topics"

interface MenuGroup {
  label?: string
  items: Record<string, string>
}

interface MenuSelectProps {
  label: string
  value: string
  groups: MenuGroup[]
  onChange: (value: string) => void
  /** What the menu shows before a value is picked. */
  placeholder?: string
  className?: string
}

const MATCH_ITEMS = { all: "all", any: "any" } satisfies Record<SegmentMatch, string>

const TOPIC_OPERATOR_ITEMS = { subscribed: "is subscribed", notSubscribed: "is not subscribed" }

const STATUS_OPERATOR_ITEMS = { in: "is", notIn: "is not" }

const BOOLEAN_ITEMS = { true: "Yes", false: "No" }

/** A compact menu for one part of a condition row, named for a screen reader by `label`. */
function MenuSelect({ label, value, groups, onChange, placeholder, className }: MenuSelectProps) {
  const labels = Object.assign({}, ...groups.map(group => group.items)) as Record<string, string>

  return (
    <Select
      items={labels}
      value={value}
      onValueChange={next => {
        if (next !== null) onChange(next)
      }}
    >
      <SelectTrigger size="sm" aria-label={label} className={cn("w-auto min-w-28", className)}>
        <SelectValue>
          {(selected: string | null) => (selected ? (labels[selected] ?? selected) : placeholder)}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {groups.map((group, index) => (
          <SelectGroup key={group.label ?? index}>
            {index > 0 && <SelectSeparator />}
            {group.label && <SelectLabel>{group.label}</SelectLabel>}
            {Object.entries(group.items).map(([itemValue, itemLabel]) => (
              <SelectItem key={itemValue} value={itemValue} label={itemLabel}>
                {itemLabel}
              </SelectItem>
            ))}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  )
}

interface StatusSelectProps {
  values: ContactStatus[]
  onChange: (values: ContactStatus[]) => void
}

/** The statuses a status condition names, several at once. */
function StatusSelect({ values, onChange }: StatusSelectProps) {
  const labels = Object.fromEntries(
    Object.entries(CONTACT_STATUSES).map(([status, copy]) => [status, copy.label]),
  )

  return (
    <Select multiple items={labels} value={values} onValueChange={onChange}>
      <SelectTrigger size="sm" aria-label="Statuses" className="w-auto min-w-36">
        <SelectValue>
          {(selected: ContactStatus[]) =>
            selected.length === 0
              ? "Pick statuses"
              : selected.map(status => CONTACT_STATUSES[status].label).join(", ")
          }
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {Object.entries(labels).map(([status, label]) => (
          <SelectItem key={status} value={status} label={label}>
            {label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

interface ConditionValueProps {
  condition: SegmentCondition
  properties: readonly ContactProperty[]
  onChange: (condition: SegmentCondition) => void
}

/** The value part of a condition row, in the control its subject and operator take. */
function ConditionValue({ condition, properties, onChange }: ConditionValueProps) {
  if (condition.field === "topic") return

  if (condition.field === "status") {
    return (
      <StatusSelect
        values={condition.values}
        onChange={values => onChange({ ...condition, values })}
      />
    )
  }

  if (condition.operator === "exists" || condition.operator === "notExists") return
  const value = condition.value === undefined ? "" : String(condition.value)

  if (condition.field === "property") {
    const property = properties.find(candidate => candidate.name === condition.property)

    if (property?.type === "enum" || property?.type === "boolean") {
      const items =
        property.type === "enum"
          ? Object.fromEntries(property.options.map(option => [option, option]))
          : BOOLEAN_ITEMS
      return (
        <MenuSelect
          label="Value"
          value={value}
          groups={[{ items }]}
          placeholder="Pick a value"
          onChange={next => onChange({ ...condition, value: next })}
        />
      )
    }

    if (property?.type === "date") {
      return (
        <DatePicker
          aria-label="Value"
          className="w-40"
          value={value.slice(0, 10)}
          formatDay={formatDay}
          onChange={next => onChange({ ...condition, value: next })}
        />
      )
    }

    return (
      <Input
        size="sm"
        aria-label="Value"
        className="w-40"
        inputMode={property?.type === "number" ? "decimal" : undefined}
        value={value}
        onChange={event => onChange({ ...condition, value: event.target.value })}
      />
    )
  }

  if (isDaysCondition(condition)) {
    return (
      <span className="flex items-center gap-2 text-ink-muted text-sm">
        <NumberInput
          size="sm"
          aria-label="Days"
          className="w-20"
          integer
          min={1}
          max={SEGMENT_MAX_DAYS}
          value={value === "" ? undefined : Number(value)}
          onValueChange={next => onChange({ ...condition, value: next ?? undefined })}
        />
        days
      </span>
    )
  }

  return (
    <DatePicker
      aria-label="Date"
      className="w-40"
      value={value.slice(0, 10)}
      formatDay={formatDay}
      onChange={next => onChange({ ...condition, value: next })}
    />
  )
}

/** The operators a condition's subject takes, each with its label. */
function getOperatorItems(
  condition: SegmentCondition,
  properties: readonly ContactProperty[],
): Record<string, string> {
  if (condition.field === "topic") return TOPIC_OPERATOR_ITEMS
  if (condition.field === "status") return STATUS_OPERATOR_ITEMS

  if (condition.field === "property") {
    const type = properties.find(property => property.name === condition.property)?.type ?? "string"
    return Object.fromEntries(
      getContactPropertyOperators(type).map(operator => [
        operator,
        getOperatorLabel(operator, type),
      ]),
    )
  }

  const { field } = condition
  return Object.fromEntries(
    getSegmentDateOperators(field).map(operator => [
      operator,
      getDateOperatorLabel(field, operator),
    ]),
  )
}

interface ConditionRowProps {
  condition: SegmentCondition
  properties: readonly ContactProperty[]
  topics: readonly Topic[]
  issues: readonly string[]
  onChange: (condition: SegmentCondition) => void
  onRemove: () => void
}

/** One condition: what it filters by, how it compares, the value, and its remove button. */
function ConditionRow({
  condition,
  properties,
  topics,
  issues,
  onChange,
  onRemove,
}: ConditionRowProps) {
  const subjectGroups: MenuGroup[] = [
    {
      label: "Contact",
      items: { status: "Status", ...DATE_FIELD_LABELS },
    },
  ]
  if (topics.length > 0) {
    subjectGroups.push({
      label: "Topics",
      items: Object.fromEntries(topics.map(topic => [`topic:${topic.key}`, topic.name])),
    })
  }
  if (properties.length > 0) {
    subjectGroups.push({
      label: "Properties",
      items: Object.fromEntries(
        properties.map(property => [`property:${property.name}`, property.label]),
      ),
    })
  }

  // A subject removed since the segment was saved still shows, so the row says what it held.
  const subject = getConditionSubject(condition)
  if (!subjectGroups.some(group => subject in group.items)) {
    subjectGroups.push({
      label: "Removed",
      items: { [subject]: subject.split(":").at(-1) ?? subject },
    })
  }

  let operatorItems = getOperatorItems(condition, properties)

  // An operator its property's type no longer takes still shows, so the row says what it held.
  if (!(condition.operator in operatorItems)) {
    operatorItems = { ...operatorItems, [condition.operator]: condition.operator }
  }

  /**
   * A new operator keeps the value, unless a date condition moves between a count of days and a
   * calendar date, where the old value means nothing to the new input.
   */
  function changeOperator(operator: string) {
    if (condition.field !== "signedUpAt" && condition.field !== "lastClickedAt") {
      onChange({ ...condition, operator } as SegmentCondition)
      return
    }

    const next = operator as SegmentDateOperator
    const isRelative = isRelativeDateOperator(next)
    if (isRelative === isRelativeDateOperator(condition.operator)) {
      onChange({ ...condition, operator: next })
      return
    }

    onChange({ ...condition, operator: next, value: isRelative ? DEFAULT_DAYS : "" })
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <MenuSelect
          label="Filter by"
          value={subject}
          groups={subjectGroups}
          onChange={next => onChange(getDefaultCondition(next as ConditionSubject, properties))}
        />
        <MenuSelect
          label="Condition"
          value={condition.operator}
          groups={[{ items: operatorItems }]}
          onChange={changeOperator}
        />
        <ConditionValue condition={condition} properties={properties} onChange={onChange} />
        <Button
          variant="ghost"
          size="sm"
          aria-label="Remove condition"
          prefix={<DeleteIcon />}
          className="ml-auto"
          onClick={onRemove}
        />
      </div>
      {issues.map(issue => (
        <p key={issue} className="text-danger text-xs">
          {issue}
        </p>
      ))}
    </div>
  )
}

interface MatchLineProps {
  match: SegmentMatch
  lead: string
  onChange: (match: SegmentMatch) => void
}

/** "Contacts that match all of these", with the word that decides it as a menu. */
function MatchLine({ match, lead, onChange }: MatchLineProps) {
  return (
    <div className="flex items-center gap-2 text-sm">
      <span>{lead}</span>
      <MenuSelect
        label="Match"
        value={match}
        groups={[{ items: MATCH_ITEMS }]}
        onChange={next => onChange(next as SegmentMatch)}
        className="min-w-20"
      />
      <span>of these</span>
    </div>
  )
}

/** The issues the API found, keyed by the path of the item they belong to. */
function groupIssues(issues: readonly SegmentIssue[]) {
  const byPath = new Map<string, string[]>()
  for (const issue of issues) {
    const key = issue.path.join(".")
    byPath.set(key, [...(byPath.get(key) ?? []), issue.message])
  }
  return byPath
}

/** Every item but the one at `index`. */
function removeAt<T>(items: readonly T[], index: number) {
  return items.filter((_, position) => position !== index)
}

/** The items with the one at `index` replaced. */
function replaceAt<T>(items: readonly T[], index: number, item: T) {
  return items.map((current, position) => (position === index ? item : current))
}

interface SegmentBuilderProps {
  value: SegmentFilter
  properties: readonly ContactProperty[]
  topics: readonly Topic[]
  /** What the API refused in the tree, each at its path. */
  issues: readonly SegmentIssue[]
  onChange: (value: SegmentFilter) => void
}

/**
 * The segment's conditions: a list that matches all or any, where an item is a condition or a
 * group of conditions with its own all or any. Groups nest one level, as the API takes them.
 */
export function SegmentBuilder({
  value,
  properties,
  topics,
  issues,
  onChange,
}: SegmentBuilderProps) {
  const issuesByPath = groupIssues(issues)
  // The API caps the whole tree as well as each list, so every Add button stops at the total.
  const isTreeFull = countSegmentConditions(value) >= SEGMENT_MAX_CONDITIONS
  const isFull = isTreeFull || value.conditions.length >= SEGMENT_GROUP_MAX_CONDITIONS
  const newCondition = getFirstCondition(properties, topics)

  function updateGroup(index: number, group: SegmentNestedGroup) {
    onChange({ ...value, conditions: replaceAt(value.conditions, index, group) })
  }

  return (
    <div className="flex flex-col gap-4 py-5">
      <MatchLine
        lead="Contacts that match"
        match={value.match}
        onChange={match => onChange({ ...value, match })}
      />

      {value.conditions.length === 0 && (
        <p className="text-ink-muted text-sm">
          {value.match === "all"
            ? "No conditions: the segment holds every contact."
            : "No conditions: the segment holds no contacts."}
        </p>
      )}

      {value.conditions.map((item, index) => {
        if (!isSegmentGroup(item)) {
          return (
            <ConditionRow
              key={index}
              condition={item}
              properties={properties}
              topics={topics}
              issues={issuesByPath.get(String(index)) ?? []}
              onChange={condition =>
                onChange({ ...value, conditions: replaceAt(value.conditions, index, condition) })
              }
              onRemove={() => onChange({ ...value, conditions: removeAt(value.conditions, index) })}
            />
          )
        }

        return (
          <div key={index} className="flex flex-col gap-3 rounded-md border bg-canvas p-3">
            <div className="flex items-center gap-2">
              <MatchLine
                lead="Match"
                match={item.match}
                onChange={match => updateGroup(index, { ...item, match })}
              />
              <Button
                variant="ghost"
                size="sm"
                aria-label="Remove group"
                prefix={<DeleteIcon />}
                className="ml-auto"
                onClick={() =>
                  onChange({ ...value, conditions: removeAt(value.conditions, index) })
                }
              />
            </div>

            {item.conditions.map((condition, nestedIndex) => (
              <ConditionRow
                key={nestedIndex}
                condition={condition}
                properties={properties}
                topics={topics}
                issues={issuesByPath.get(`${index}.${nestedIndex}`) ?? []}
                onChange={next =>
                  updateGroup(index, {
                    ...item,
                    conditions: replaceAt(item.conditions, nestedIndex, next),
                  })
                }
                onRemove={() => {
                  // A group without conditions matches nobody, so its last condition takes it along.
                  if (item.conditions.length === 1) {
                    onChange({ ...value, conditions: removeAt(value.conditions, index) })
                    return
                  }
                  updateGroup(index, {
                    ...item,
                    conditions: removeAt(item.conditions, nestedIndex),
                  })
                }}
              />
            ))}

            <div>
              <Button
                variant="secondary"
                size="sm"
                prefix={<PlusIcon />}
                disabled={isTreeFull || item.conditions.length >= SEGMENT_GROUP_MAX_CONDITIONS}
                onClick={() =>
                  updateGroup(index, { ...item, conditions: [...item.conditions, newCondition] })
                }
              >
                Add condition to group
              </Button>
            </div>
          </div>
        )
      })}

      {(issuesByPath.get("") ?? []).map(issue => (
        <p key={issue} className="text-danger text-xs">
          {issue}
        </p>
      ))}

      <div className="flex gap-2">
        <Button
          variant="secondary"
          size="sm"
          prefix={<PlusIcon />}
          disabled={isFull}
          onClick={() => onChange({ ...value, conditions: [...value.conditions, newCondition] })}
        >
          Add condition
        </Button>
        <Button
          variant="secondary"
          size="sm"
          prefix={<PlusIcon />}
          disabled={isFull}
          onClick={() =>
            onChange({
              ...value,
              conditions: [...value.conditions, { match: "any", conditions: [newCondition] }],
            })
          }
        >
          Add group
        </Button>
      </div>
    </div>
  )
}
