-- Extra ChatGPT registration fields. A login that does not own the table
-- skips the change so an existing booking database keeps accepting visits.
DO $$
BEGIN
  BEGIN
    ALTER TABLE siwc_accounts ADD COLUMN IF NOT EXISTS client_id text;
    ALTER TABLE siwc_accounts ADD COLUMN IF NOT EXISTS id_token_enc text;
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
END $$;
