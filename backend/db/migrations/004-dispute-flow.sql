ALTER TABLE disputes ADD COLUMN IF NOT EXISTS stage text NOT NULL DEFAULT 'awaiting_evidence';
ALTER TABLE disputes ADD COLUMN IF NOT EXISTS evidence_requested_at timestamptz;
ALTER TABLE disputes ADD COLUMN IF NOT EXISTS evidence_deadline_at timestamptz;
ALTER TABLE disputes ADD COLUMN IF NOT EXISTS ai_status text;
ALTER TABLE disputes ADD COLUMN IF NOT EXISTS escalated_at timestamptz;
