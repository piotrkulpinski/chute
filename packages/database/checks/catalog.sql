-- Column order differs after an in-place upgrade. Drizzle addresses each column by name.
SELECT table_name, column_name, udt_name, is_nullable, datetime_precision, column_default
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name <> '_prisma_migrations'
ORDER BY 1, 2;

SELECT indexname, indexdef FROM pg_indexes
WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
ORDER BY 1;

SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint
WHERE connamespace = 'public'::regnamespace AND conrelid <> coalesce(to_regclass('public._prisma_migrations'), 0)
ORDER BY 1;

SELECT typname, enumlabel FROM pg_enum JOIN pg_type ON enumtypid = pg_type.oid
WHERE typnamespace = 'public'::regnamespace ORDER BY typname, enumsortorder;
