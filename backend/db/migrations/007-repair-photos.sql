-- Repair before/after photos stored inline as compressed data-url images
-- (same ~400KB limit as dispute evidence; no paid storage).
ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS repair_photos jsonb NOT NULL DEFAULT '[]'::jsonb;
