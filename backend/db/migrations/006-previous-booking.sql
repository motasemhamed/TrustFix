-- Rebook link: new booking points at the original booking it repeats.
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS previous_booking_id uuid REFERENCES bookings(id);
