-- Optional Supabase Storage bucket for HackTrack screenshots (Bugs & Chat)
-- HackTrack works immediately even without this bucket (using compressed inline fallback),
-- but running this migration moves screenshots into fast Supabase Storage CDN URLs.

INSERT INTO storage.buckets (id, name, public)
VALUES ('studio-media', 'studio-media', true)
ON CONFLICT (id) DO NOTHING;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'studio_media_public_read'
  ) THEN
    CREATE POLICY "studio_media_public_read"
      ON storage.objects FOR SELECT
      USING (bucket_id = 'studio-media');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'studio_media_auth_upload'
  ) THEN
    CREATE POLICY "studio_media_auth_upload"
      ON storage.objects FOR INSERT
      TO authenticated
      WITH CHECK (bucket_id = 'studio-media');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'studio_media_auth_delete'
  ) THEN
    CREATE POLICY "studio_media_auth_delete"
      ON storage.objects FOR DELETE
      TO authenticated
      USING (bucket_id = 'studio-media');
  END IF;
END $$;
