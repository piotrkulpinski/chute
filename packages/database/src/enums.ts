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

export const BlockKind = blockKind.enumValues
export type BlockKind = (typeof blockKind.enumValues)[number]
export const BlockAction = blockAction.enumValues
export type BlockAction = (typeof blockAction.enumValues)[number]
export type BroadcastStatus = (typeof broadcastStatus.enumValues)[number]
export const ContactStatus = contactStatus.enumValues
export type ContactStatus = (typeof contactStatus.enumValues)[number]
export const ContactPropertyType = contactPropertyType.enumValues
export const SesEnforcementStatus = sesEnforcementStatus.enumValues
export type RateMetric = (typeof rateMetric.enumValues)[number]
export const EventType = eventType.enumValues
export type EventType = (typeof eventType.enumValues)[number]
export const BounceType = bounceType.enumValues
export type BounceType = (typeof bounceType.enumValues)[number]
export const MessageStatus = messageStatus.enumValues
export type MessageStatus = (typeof messageStatus.enumValues)[number]
export const SkipReason = skipReason.enumValues
export const RejectReason = rejectReason.enumValues
export type SegmentSortField = (typeof segmentSortField.enumValues)[number]
export type SegmentSortDirection = (typeof segmentSortDirection.enumValues)[number]
export const SuppressionReason = suppressionReason.enumValues
export type SuppressionReason = (typeof suppressionReason.enumValues)[number]
export const TopicKind = topicKind.enumValues
export type TopicKind = (typeof topicKind.enumValues)[number]
export const SubscriptionStatus = subscriptionStatus.enumValues
export type SubscriptionStatus = (typeof subscriptionStatus.enumValues)[number]
export const SubscriptionSource = subscriptionSource.enumValues
export type SubscriptionSource = (typeof subscriptionSource.enumValues)[number]
export const Stream = stream.enumValues
export type Stream = (typeof stream.enumValues)[number]
