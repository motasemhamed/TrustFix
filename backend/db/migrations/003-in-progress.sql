-- in_progress booking status (also auto-applied by ensureInProgressStatus).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname='bookings_status_check'
             AND pg_get_constraintdef(oid) NOT LIKE '%in_progress%') THEN
    ALTER TABLE bookings DROP CONSTRAINT bookings_status_check;
    ALTER TABLE bookings ADD CONSTRAINT bookings_status_check CHECK (status IN
      ('requested','accepted','paid_held','in_progress','work_done','release_pending','released',
       'cancelled','expired','declined','refund_pending','refunded','partially_refunded','disputed'));
  END IF;
END $$;
