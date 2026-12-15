-- Technician availability calendar (also auto-added by ensureTechColumns).
-- Shape: {"tz_offset_minutes":120,"days":{"2026-12-17":{"slots":[9,11,13]},"2026-12-18":{"off":true}}}
-- NULL = legacy technician without a calendar (any future time bookable).
ALTER TABLE technicians ADD COLUMN IF NOT EXISTS availability jsonb;
