import { describe, expect, test } from "bun:test"
import type { ContactPropertyDefinition } from "./contact-properties"
import {
  countSegmentConditions,
  resolveSegmentFilter,
  SEGMENT_MAX_CONDITIONS,
  type SegmentCondition,
  type SegmentFilter,
} from "./segments"

const DEFINITIONS: ContactPropertyDefinition[] = [
  { name: "verification", type: "enum", options: ["ok", "unknown"] },
  { name: "seats", type: "number", options: [] },
]

const TOPICS = [{ id: "topic_1", key: "newsletter", defaultSubscribed: false }]

const NOW = new Date("2026-12-07T12:00:00Z")

function resolve(filter: SegmentFilter) {
  return resolveSegmentFilter(filter, { definitions: DEFINITIONS, topics: TOPICS, now: NOW })
}

function resolveOne(condition: SegmentCondition) {
  return resolve({ match: "all", conditions: [condition] })
}

describe("resolveSegmentFilter", () => {
  test("resolves each kind of condition, keeping the groups", () => {
    const result = resolve({
      match: "any",
      conditions: [
        { field: "property", property: "seats", operator: "gte", value: "10" },
        {
          match: "all",
          conditions: [
            { field: "topic", topic: "newsletter", operator: "notSubscribed" },
            { field: "status", operator: "notIn", values: ["active", "active"] },
          ],
        },
      ],
    })

    expect(result).toEqual({
      issues: [],
      filter: {
        match: "any",
        conditions: [
          {
            field: "property",
            condition: { property: "seats", type: "number", operator: "gte", value: 10 },
          },
          {
            match: "all",
            conditions: [
              { field: "topic", topicId: "topic_1", defaultSubscribed: false, subscribed: false },
              { field: "status", statuses: ["active"], negate: true },
            ],
          },
        ],
      },
    })
  })

  test("turns a count of days into a fixed time before now", () => {
    expect(resolveOne({ field: "lastClickedAt", operator: "withinDays", value: 30 })).toEqual({
      issues: [],
      filter: {
        match: "all",
        conditions: [
          { field: "lastClickedAt", operator: "gte", value: "2026-11-07T12:00:00.000Z" },
        ],
      },
    })
    expect(resolveOne({ field: "signedUpAt", operator: "olderThanDays", value: "1" })).toEqual({
      issues: [],
      filter: {
        match: "all",
        conditions: [{ field: "signedUpAt", operator: "lt", value: "2026-12-06T12:00:00.000Z" }],
      },
    })
  })

  test("reads a calendar date as the whole UTC day", () => {
    expect(resolveOne({ field: "signedUpAt", operator: "lte", value: "2026-12-03" })).toEqual({
      issues: [],
      filter: {
        match: "all",
        conditions: [{ field: "signedUpAt", operator: "lt", value: "2026-12-04T00:00:00.000Z" }],
      },
    })
  })

  test("refuses what the workspace or the field does not take", () => {
    const refusals: SegmentCondition[] = [
      { field: "property", property: "plan", operator: "eq", value: "pro" },
      { field: "property", property: "verification", operator: "eq", value: "maybe" },
      { field: "property", property: "seats", operator: "contains", value: "1" },
      { field: "topic", topic: "digest", operator: "subscribed" },
      { field: "status", operator: "in", values: [] },
      { field: "signedUpAt", operator: "exists" },
      { field: "lastClickedAt", operator: "withinDays", value: 0 },
      { field: "lastClickedAt", operator: "withinDays", value: 1.5 },
      { field: "lastClickedAt", operator: "gt", value: "last week" },
      { field: "lastClickedAt", operator: "gt", value: 5 },
    ]

    for (const condition of refusals) {
      const result = resolveOne(condition)
      expect(result.issues).toHaveLength(1)
      expect(result.issues[0]?.path).toEqual([0])
    }
  })

  test("refuses a tree over the condition limit", () => {
    const condition: SegmentCondition = { field: "status", operator: "in", values: ["active"] }
    const group = { match: "all" as const, conditions: Array.from({ length: 20 }, () => condition) }
    const filter: SegmentFilter = { match: "all", conditions: [group, group, group] }

    expect(countSegmentConditions(filter)).toBeGreaterThan(SEGMENT_MAX_CONDITIONS)
    expect(resolve(filter).issues).toHaveLength(1)
  })
})
