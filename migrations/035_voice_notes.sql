-- Voice notes written out by the owner's own AI provider. Off until the owner chooses one and its price.
ALTER TABLE inbox_settings
  ADD COLUMN voice_on boolean NOT NULL DEFAULT false,
  ADD COLUMN voice_provider_id uuid REFERENCES ai_providers(id) ON DELETE SET NULL,
  ADD COLUMN voice_model text CHECK (length(voice_model) <= 120),
  ADD COLUMN voice_price_per_minute numeric(10,6) CHECK (voice_price_per_minute >= 0);
ALTER TABLE inbox_messages
  ADD COLUMN transcript text CHECK (length(transcript) <= 8000),
  ADD COLUMN transcript_state text CHECK (transcript_state IN ('working','ready','failed')),
  -- [{ "t": "text", "u": true }]: u marks what the model was not sure about.
  ADD COLUMN transcript_parts jsonb,
  ADD COLUMN transcript_clear boolean,
  ADD COLUMN transcript_note text,
  ADD COLUMN transcript_tries int NOT NULL DEFAULT 0;
CREATE INDEX inbox_messages_voice ON inbox_messages(at) WHERE media_kind='audio' AND media_state='ready' AND transcript_state IS NULL;
