-- The app connects as a login that can use these tables.
-- Row security stays on so the Data API roles cannot read them.
-- A login that does not own the table skips the change instead of failing the booking.
DO $$
DECLARE
  table_name text;
  role_name text;
BEGIN
  FOR table_name IN
    SELECT tablename FROM pg_tables WHERE schemaname = 'public'
  LOOP
    BEGIN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXCEPTION
      WHEN insufficient_privilege THEN
        NULL;
    END;
    BEGIN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', table_name);
    EXCEPTION
      WHEN insufficient_privilege THEN
        NULL;
    END;
    FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated']
    LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
        BEGIN
          EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I', table_name, role_name);
        EXCEPTION
          WHEN insufficient_privilege THEN
            NULL;
        END;
      END IF;
    END LOOP;
  END LOOP;
END $$;
