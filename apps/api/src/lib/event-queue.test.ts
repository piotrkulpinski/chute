import { describe, expect, test } from "bun:test"
import { findQueueRegion } from "./event-queue"

describe("findQueueRegion", () => {
  test("reads the region from an SQS queue URL", () => {
    expect(findQueueRegion("https://sqs.eu-central-1.amazonaws.com/123456789012/events")).toBe(
      "eu-central-1",
    )
    expect(findQueueRegion("https://sqs.us-gov-west-1.amazonaws.com/123456789012/events")).toBe(
      "us-gov-west-1",
    )
  })

  test("reads the region from a legacy queue URL", () => {
    expect(findQueueRegion("https://eu-west-1.queue.amazonaws.com/123456789012/events")).toBe(
      "eu-west-1",
    )
  })

  test("finds no region in another URL", () => {
    expect(findQueueRegion("http://localhost:9324/000000000000/events")).toBeUndefined()
    expect(findQueueRegion("not a url")).toBeUndefined()
  })
})
