-- Technician area/photo/contact/availability (also auto-applied by ensureTechColumns).
ALTER TABLE technicians ADD COLUMN IF NOT EXISTS area text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS photo_url text,
  ADD COLUMN IF NOT EXISTS contact_phone text,
  ADD COLUMN IF NOT EXISTS next_available_at timestamptz,
  ADD COLUMN IF NOT EXISTS availability_note text NOT NULL DEFAULT '';
