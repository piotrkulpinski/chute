import type { broadcastStatus, rateMetric, segmentSortField, segmentSortDirection } from "./schema"
import {
  blockKind,
  blockAction,
  contactStatus,
  contactPropertyType,
  sesEnforcementStatus,
  eventType,
  bounceType,
  messageStatus,
  skipReason,
  rejectReason,
  suppressionReason,
  topicKind,
  subscriptionStatus,
  subscriptionSource,
  stream,
} from "./schema"

export const BLOCK_KINDS = blockKind.enumValues
export type BlockKind = (typeof blockKind.enumValues)[number]
export const BLOCK_ACTIONS = blockAction.enumValues
export type BlockAction = (typeof blockAction.enumValues)[number]
export type BroadcastStatus = (typeof broadcastStatus.enumValues)[number]
export const CONTACT_STATUSES = contactStatus.enumValues
export type ContactStatus = (typeof contactStatus.enumValues)[number]
export const CONTACT_PROPERTY_TYPES = contactPropertyType.enumValues
export const SES_ENFORCEMENT_STATUSES = sesEnforcementStatus.enumValues
export type RateMetric = (typeof rateMetric.enumValues)[number]
export const EVENT_TYPES = eventType.enumValues
export type EventType = (typeof eventType.enumValues)[number]
export const BOUNCE_TYPES = bounceType.enumValues
export type BounceType = (typeof bounceType.enumValues)[number]
export const MESSAGE_STATUSES = messageStatus.enumValues
export type MessageStatus = (typeof messageStatus.enumValues)[number]
export const SKIP_REASONS = skipReason.enumValues
export const REJECT_REASONS = rejectReason.enumValues
export type SegmentSortField = (typeof segmentSortField.enumValues)[number]
export type SegmentSortDirection = (typeof segmentSortDirection.enumValues)[number]
export const SUPPRESSION_REASONS = suppressionReason.enumValues
export type SuppressionReason = (typeof suppressionReason.enumValues)[number]
export const TOPIC_KINDS = topicKind.enumValues
export type TopicKind = (typeof topicKind.enumValues)[number]
export const SUBSCRIPTION_STATUSES = subscriptionStatus.enumValues
export type SubscriptionStatus = (typeof subscriptionStatus.enumValues)[number]
export const SUBSCRIPTION_SOURCES = subscriptionSource.enumValues
export type SubscriptionSource = (typeof subscriptionSource.enumValues)[number]
export const STREAMS = stream.enumValues
export type Stream = (typeof stream.enumValues)[number]
