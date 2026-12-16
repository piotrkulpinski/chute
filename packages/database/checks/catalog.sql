SELECT table_name, column_name, udt_name, is_nullable, datetime_precision, column_default
FROM information_schema.columns
WHERE table_schema = 'public'
ORDER BY 1, 2;

SELECT indexname, indexdef FROM pg_indexes
WHERE schemaname = 'public'
ORDER BY 1;

SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint
WHERE connamespace = 'public'::regnamespace
ORDER BY 1;

SELECT typname, enumlabel FROM pg_enum JOIN pg_type ON enumtypid = pg_type.oid
WHERE typnamespace = 'public'::regnamespace ORDER BY typname, enumsortorder;
