/* One person's requested shifts as a calendar file (.ics) for Apple Calendar, Google Calendar and Outlook. */
const ICS_HOME = 'gfedschedule.com';
const ICS_ZONE = 'America/Chicago';
const ICS_CLOCKS = [ // when clocks change there, for calendar apps that don't look it up themselves
  'BEGIN:VTIMEZONE', `TZID:${ICS_ZONE}`,
  'BEGIN:DAYLIGHT', 'TZOFFSETFROM:-0600', 'TZOFFSETTO:-0500', 'TZNAME:CDT', 'DTSTART:20070311T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU', 'END:DAYLIGHT',
  'BEGIN:STANDARD', 'TZOFFSETFROM:-0500', 'TZOFFSETTO:-0600', 'TZNAME:CST', 'DTSTART:20071104T020000', 'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU', 'END:STANDARD',
  'END:VTIMEZONE',
];
const icsText = (s) => s.replace(/[\\;,]/g, '\\$&').replace(/\n/g, '\\n');
const icsStamp = (at) => at.toISOString().replace(/[-:]|\.\d+Z$/g, '');
/** The time on the wall `hour` hours into a day. Past 24 is the next day. No clock change can shift it: a night ends at 6a either way. */
function icsWall(day, hour) { const [y, m, d] = day.split('-').map(Number); return icsStamp(new Date(Date.UTC(y, m - 1, d, hour))); }
/** The format allows 75 bytes a line. The rest goes on the next line, after a space. */
function icsFold(line) {
  const size = (s) => new TextEncoder().encode(s).length;
  let out = '', used = 0;
  for (const c of line) { if (used + size(c) > 75) { out += '\r\n '; used = 1; } out += c; used += size(c); }
  return out;
}
/** `shifts` is a list of { day: '2027-04-14', shift } where shift is a row of SHIFTS. The same shift always gets the same UID, so adding a file twice doesn't double it. */
function icsFile(name, shifts, now = new Date()) {
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//GFED schedule//Shift requests//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:GFED shift requests',
    ...ICS_CLOCKS,
    ...shifts.flatMap(({ day, shift }) => [
      'BEGIN:VEVENT',
      `UID:${day}-${shift.id}-${encodeURIComponent(name.toLowerCase())}@${ICS_HOME}`,
      `DTSTAMP:${icsStamp(now)}Z`,
      `DTSTART;TZID=${ICS_ZONE}:${icsWall(day, shift.start)}`,
      `DTEND;TZID=${ICS_ZONE}:${icsWall(day, shift.start + shift.hours)}`,
      `SUMMARY:${icsText(`GFED – ${shift.name}`)}`,
      'LOCATION:Gardendale Freestanding Emergency Department',
      `DESCRIPTION:${icsText(`Requested shift, not a final schedule. The latest requests are at https://${ICS_HOME}`)}`,
      'STATUS:TENTATIVE',
      'END:VEVENT',
    ]),
    'END:VCALENDAR',
  ];
  return lines.map((l) => `${icsFold(l)}\r\n`).join('');
}
