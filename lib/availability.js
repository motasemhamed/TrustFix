'use strict';
/* Technician availability calendar.
   Stored shape (validated here, never trusted from the client):
   { tz_offset_minutes: 120,                      // technician local offset from UTC
     days: { "2026-12-17": { slots: [9, 11, 13] }, // free day, slot start hours (local)
             "2026-12-18": { off: true } } }        // booked / unavailable day
   A day absent from `days` is not bookable. No availability at all (null)
   means a legacy technician: booking keeps the old any-future-time rule. */
const SLOT_HOURS = [9, 11, 13, 15, 17, 19];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function slotInstant(dateStr, hour, tzOffsetMinutes) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, hour, 0, 0) - tzOffsetMinutes * 60000);
}
function validDateStr(s) {
  if (!DATE_RE.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}
/* Returns a cleaned availability object, or null when input is null/undefined.
   Throws Error('invalid_availability') on any malformed value. */
function validateAvailability(input, now = new Date()) {
  if (input === null || input === undefined) return null;
  if (typeof input !== 'object' || Array.isArray(input)) throw new Error('invalid_availability');
  const tz = input.tz_offset_minutes;
  if (!Number.isInteger(tz) || tz < -720 || tz > 840) throw new Error('invalid_availability');
  const daysIn = input.days;
  if (!daysIn || typeof daysIn !== 'object' || Array.isArray(daysIn)) throw new Error('invalid_availability');
  const keys = Object.keys(daysIn);
  if (keys.length > 31) throw new Error('invalid_availability');
  // Accept dates from yesterday (timezone slack) to 31 days ahead, UTC-based.
  const min = new Date(now.getTime() - 86400e3).toISOString().slice(0, 10);
  const max = new Date(now.getTime() + 31 * 86400e3).toISOString().slice(0, 10);
  const days = {};
  for (const date of keys.sort()) {
    if (!validDateStr(date) || date < min || date > max) throw new Error('invalid_availability');
    const day = daysIn[date];
    if (!day || typeof day !== 'object' || Array.isArray(day)) throw new Error('invalid_availability');
    if (day.off === true) { days[date] = { off: true }; continue; }
    if (!Array.isArray(day.slots) || day.slots.length === 0 || day.slots.length > SLOT_HOURS.length)
      throw new Error('invalid_availability');
    const slots = [...new Set(day.slots)];
    if (slots.some(h => !SLOT_HOURS.includes(h))) throw new Error('invalid_availability');
    days[date] = { slots: slots.sort((a, b) => a - b) };
  }
  return { tz_offset_minutes: tz, days };
}
/* All future slot instants, ascending. booked = [{scheduled_at, hours}] overlaps removed. */
function futureSlots(avail, now = new Date(), booked = []) {
  if (!avail || !avail.days) return [];
  const out = [];
  for (const date of Object.keys(avail.days).sort()) {
    const day = avail.days[date];
    if (!day || day.off || !Array.isArray(day.slots)) continue;
    for (const h of day.slots) {
      const at = slotInstant(date, h, avail.tz_offset_minutes || 0);
      if (at <= now) continue;
      const clash = booked.some(b => {
        const start = new Date(b.scheduled_at).getTime();
        return at.getTime() < start + Number(b.hours || 1) * 3600e3 && start < at.getTime() + 3600e3;
      });
      if (!clash) out.push(at);
    }
  }
  return out.sort((a, b) => a - b);
}
function earliestSlot(avail, now = new Date(), booked = []) {
  const s = futureSlots(avail, now, booked);
  return s.length ? s[0].toISOString() : null;
}
/* True when `when` is exactly one of the calendar's future slot starts. */
function isSlotAllowed(avail, when, now = new Date()) {
  if (!avail) return true; // legacy technician without a calendar
  const t = new Date(when).getTime();
  if (isNaN(t) || t <= now.getTime()) return false;
  return futureSlots(avail, now).some(s => s.getTime() === t);
}
module.exports = { SLOT_HOURS, slotInstant, validateAvailability, futureSlots, earliestSlot, isSlotAllowed };
