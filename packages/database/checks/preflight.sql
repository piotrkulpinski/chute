-- Each result names a constraint that would prevent an upgrade.
SELECT 'Subscription.contactId' AS field, count(*) AS violations
FROM "Subscription" AS child JOIN "Contact" AS parent ON child."contactId" = parent.id
WHERE child."workspaceId" <> parent."workspaceId"
HAVING count(*) > 0
UNION ALL
SELECT 'Subscription.topicId' AS field, count(*) AS violations
FROM "Subscription" AS child JOIN "Topic" AS parent ON child."topicId" = parent.id
WHERE child."workspaceId" <> parent."workspaceId"
HAVING count(*) > 0
UNION ALL
SELECT 'Consent.contactId' AS field, count(*) AS violations
FROM "Consent" AS child JOIN "Contact" AS parent ON child."contactId" = parent.id
WHERE child."workspaceId" <> parent."workspaceId"
HAVING count(*) > 0
UNION ALL
SELECT 'Broadcast.topicId' AS field, count(*) AS violations
FROM "Broadcast" AS child JOIN "Topic" AS parent ON child."topicId" = parent.id
WHERE child."workspaceId" <> parent."workspaceId"
HAVING count(*) > 0
UNION ALL
SELECT 'Message.contactId' AS field, count(*) AS violations
FROM "Message" AS child JOIN "Contact" AS parent ON child."contactId" = parent.id
WHERE child."workspaceId" <> parent."workspaceId"
HAVING count(*) > 0
UNION ALL
SELECT 'Message.topicId' AS field, count(*) AS violations
FROM "Message" AS child JOIN "Topic" AS parent ON child."topicId" = parent.id
WHERE child."workspaceId" <> parent."workspaceId"
HAVING count(*) > 0
UNION ALL
SELECT 'Message.broadcastId' AS field, count(*) AS violations
FROM "Message" AS child JOIN "Broadcast" AS parent ON child."broadcastId" = parent.id
WHERE child."workspaceId" <> parent."workspaceId"
HAVING count(*) > 0
UNION ALL
SELECT 'Event.messageId' AS field, count(*) AS violations
FROM "Event" AS child JOIN "Message" AS parent ON child."messageId" = parent.id
WHERE child."workspaceId" <> parent."workspaceId"
HAVING count(*) > 0
UNION ALL
SELECT 'Event.contactId' AS field, count(*) AS violations
FROM "Event" AS child JOIN "Contact" AS parent ON child."contactId" = parent.id
WHERE child."workspaceId" <> parent."workspaceId"
HAVING count(*) > 0
UNION ALL
SELECT 'Segment.limit', count(*) FROM "Segment" WHERE "limit" <= 0
HAVING count(*) > 0
UNION ALL
SELECT 'Message.attempts', count(*) FROM "Message" WHERE "attempts" < 0
HAVING count(*) > 0
UNION ALL
SELECT 'Broadcast.warmupCap', count(*) FROM "Broadcast" WHERE "warmupCap" <= 0
HAVING count(*) > 0
UNION ALL
SELECT 'Broadcast.recipientCount', count(*) FROM "Broadcast" WHERE "recipientCount" < 0
HAVING count(*) > 0;
