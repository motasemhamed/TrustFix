'use strict';
/* Technician availability: dated calendar + optional weekly work schedule.
   Stored shape (validated here, never trusted from the client):
   { tz_offset_minutes: 120,
     days: { "2026-12-17": { slots: [9, 11, 13] },   // dated exceptions
             "2026-12-18": { off: true } },
     schedule: {                                      // optional, phase 4
       paused: false,                                 // temporary stop
       weekly: { "0": { off: true },                  // 0=Sunday .. 6=Saturday
                 "1": { shifts: [{start:"09:00",end:"17:00"}],
                        breaks: [{start:"13:00",end:"14:00"}] } },
       vacations: [{ from: "2026-12-24", to: "2026-12-26" }] } }
   No schedule => exactly the old calendar behaviour. No availability at
   all (null) => legacy technician, any future time (old rule). With a
   schedule, bookable starts are the fixed slot hours inside a shift,
   outside breaks/vacations/weekly-off, and a dated calendar day still
   overrides that date (off blocks it, slots restrict it). */
const SLOT_HOURS = [9, 11, 13, 15, 17, 19];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const HM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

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
function hmToMin(s, allow24) {
  if (allow24 && s === '24:00') return 1440;
  const m = HM_RE.exec(String(s || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}
function cleanRanges(list, max) {
  if (list === undefined) return [];
  if (!Array.isArray(list) || list.length > max) throw new Error('invalid_availability');
  const out = list.map(r => {
    if (!r || typeof r !== 'object') throw new Error('invalid_availability');
    const start = hmToMin(r.start), end = hmToMin(r.end, true);
    if (start === null || end === null || end <= start) throw new Error('invalid_availability');
    return { start: r.start, end: r.end, _s: start, _e: end };
  }).sort((a, b) => a._s - b._s);
  for (let i = 1; i < out.length; i++)
    if (out[i]._s < out[i - 1]._e) throw new Error('invalid_availability');
  return out.map(({ start, end }) => ({ start, end }));
}
/* Cleaned schedule or null. Throws Error('invalid_availability'). */
function validateSchedule(input) {
  if (input === null || input === undefined) return null;
  if (typeof input !== 'object' || Array.isArray(input)) throw new Error('invalid_availability');
  const weeklyIn = input.weekly === undefined ? {} : input.weekly;
  if (!weeklyIn || typeof weeklyIn !== 'object' || Array.isArray(weeklyIn))
    throw new Error('invalid_availability');
  const weekly = {};
  for (const k of Object.keys(weeklyIn)) {
    if (!/^[0-6]$/.test(k)) throw new Error('invalid_availability');
    const day = weeklyIn[k];
    if (!day || typeof day !== 'object' || Array.isArray(day)) throw new Error('invalid_availability');
    if (day.off === true) { weekly[k] = { off: true }; continue; }
    const shifts = cleanRanges(day.shifts, 3);
    if (!shifts.length) throw new Error('invalid_availability');
    weekly[k] = { shifts, breaks: cleanRanges(day.breaks, 3) };
  }
  const vacIn = input.vacations === undefined ? [] : input.vacations;
  if (!Array.isArray(vacIn) || vacIn.length > 20) throw new Error('invalid_availability');
  const vacations = vacIn.map(v => {
    if (!v || !validDateStr(String(v.from || '')) || !validDateStr(String(v.to || '')) || v.to < v.from)
      throw new Error('invalid_availability');
    const span = (Date.parse(v.to) - Date.parse(v.from)) / 86400e3;
    if (span > 366) throw new Error('invalid_availability');
    return { from: v.from, to: v.to };
  }).sort((a, b) => a.from.localeCompare(b.from));
  return { paused: input.paused === true, weekly, vacations };
}
/* Returns a cleaned availability object, or null when input is null/undefined.
   Throws Error('invalid_availability') on any malformed value. */
function validateAvailability(input, now = new Date()) {
  if (input === null || input === undefined) return null;
  if (typeof input !== 'object' || Array.isArray(input)) throw new Error('invalid_availability');
  const tz = input.tz_offset_minutes;
  if (!Number.isInteger(tz) || tz < -720 || tz > 840) throw new Error('invalid_availability');
  const daysIn = input.days === undefined ? {} : input.days;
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
  const out = { tz_offset_minutes: tz, days };
  const schedule = validateSchedule(input.schedule);
  if (schedule) out.schedule = schedule;
  return out;
}
function dateStrOf(instant, tz) {
  return new Date(instant.getTime() + tz * 60000).toISOString().slice(0, 10);
}
function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
function weekdayOf(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}
/* Weekly rule for a date, or null when off / vacation / no rule. */
function scheduleDay(schedule, dateStr) {
  if (!schedule || schedule.paused) return null;
  if ((schedule.vacations || []).some(v => dateStr >= v.from && dateStr <= v.to)) return null;
  const day = (schedule.weekly || {})[String(weekdayOf(dateStr))];
  if (!day || day.off || !Array.isArray(day.shifts) || !day.shifts.length) return null;
  return day;
}
function fitsSchedule(day, startMin, durMin) {
  const endMin = startMin + durMin;
  const inShift = day.shifts.some(s => startMin >= hmToMin(s.start) && endMin <= hmToMin(s.end, true));
  if (!inShift) return false;
  return !(day.breaks || []).some(b => startMin < hmToMin(b.end, true) && hmToMin(b.start) < endMin);
}
/* Bookable slot start hours on one date (technician local). */
function slotStartsForDate(avail, dateStr) {
  if (!avail) return [];
  const cal = (avail.days || {})[dateStr];
  if (cal && cal.off) return [];
  const schedule = avail.schedule || null;
  if (!schedule) return cal && Array.isArray(cal.slots) ? cal.slots.slice() : [];
  if (schedule.paused) return [];
  const day = scheduleDay(schedule, dateStr);
  if (!day) return [];
  let starts = SLOT_HOURS.filter(h => fitsSchedule(day, h * 60, 60));
  if (cal && Array.isArray(cal.slots)) starts = starts.filter(h => cal.slots.includes(h));
  return starts;
}
/* All future slot instants, ascending. booked = [{scheduled_at, hours}] overlaps removed. */
function futureSlots(avail, now = new Date(), booked = []) {
  if (!avail) return [];
  const tz = avail.tz_offset_minutes || 0;
  const dates = new Set(Object.keys(avail.days || {}));
  if (avail.schedule && !avail.schedule.paused) {
    const today = dateStrOf(now, tz);
    for (let i = 0; i <= 31; i++) dates.add(addDays(today, i));
  }
  const out = [];
  for (const date of [...dates].sort()) {
    for (const h of slotStartsForDate(avail, date)) {
      const at = slotInstant(date, h, tz);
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
/* True when a booking starting at `when` for `hours` is allowed.
   Calendar-only technicians keep the old exact-slot-start rule; with a
   schedule the whole booking must also fit a shift and avoid breaks. */
function isSlotAllowed(avail, when, now = new Date(), hours = 1) {
  if (!avail) return true; // legacy technician without a calendar
  const t = new Date(when).getTime();
  if (isNaN(t) || t <= now.getTime()) return false;
  const tz = avail.tz_offset_minutes || 0;
  const local = new Date(t + tz * 60000);
  const dateStr = local.toISOString().slice(0, 10);
  const startMin = local.getUTCHours() * 60 + local.getUTCMinutes();
  if (local.getUTCSeconds() || startMin % 60 !== 0) return false;
  if (!slotStartsForDate(avail, dateStr).includes(startMin / 60)) return false;
  if (avail.schedule) {
    const day = scheduleDay(avail.schedule, dateStr);
    if (!day) return false;
    const dur = Math.round(Number(hours || 1) * 60);
    if (!(dur > 0) || !fitsSchedule(day, startMin, dur)) return false;
  }
  return true;
}
/* Materialised dated days for the customer picker (next `ahead` days).
   Calendar-only availability is returned unchanged. */
function effectiveAvailability(avail, now = new Date(), ahead = 14) {
  if (!avail || !avail.schedule) return avail;
  const tz = avail.tz_offset_minutes || 0;
  const today = dateStrOf(now, tz);
  const days = {};
  for (let i = 0; i < ahead; i++) {
    const date = addDays(today, i);
    const starts = slotStartsForDate(avail, date);
    days[date] = starts.length ? { slots: starts } : { off: true };
  }
  return { tz_offset_minutes: tz, days, schedule: avail.schedule };
}
module.exports = { SLOT_HOURS, slotInstant, validateAvailability, validateSchedule,
  futureSlots, earliestSlot, isSlotAllowed, slotStartsForDate, effectiveAvailability };
