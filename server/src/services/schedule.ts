/** Timezone-aware next-run calculation for scheduled reports (no external dependency). */

function zonedParts(date: Date, timeZone: string) {
  const f = new Intl.DateTimeFormat('en-GB', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short',
  });
  const p = Object.fromEntries(f.formatToParts(date).map((x) => [x.type, x.value]));
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, min: +p.minute, wd };
}

/** Convert a wall-clock time in a zone to a UTC Date. */
export function zonedToUtc(y: number, m: number, d: number, h: number, min: number, timeZone: string) {
  let guess = new Date(Date.UTC(y, m - 1, d, h, min));
  for (let i = 0; i < 2; i++) {
    const p = zonedParts(guess, timeZone);
    const asUtc = Date.UTC(p.y, p.m - 1, p.d, p.h, p.min);
    guess = new Date(guess.getTime() - (asUtc - Date.UTC(y, m - 1, d, h, min)));
  }
  return guess;
}

export function nextRunAt(frequency: string, timeOfDay = '07:00', timeZone = 'UTC', dayOfWeek?: number | null, dayOfMonth?: number | null, from = new Date()) {
  const [hh, mm] = timeOfDay.split(':').map(Number);
  const now = zonedParts(from, timeZone);
  for (let add = 0; add < 400; add++) {
    const probe = new Date(Date.UTC(now.y, now.m - 1, now.d + add, 12));
    const y = probe.getUTCFullYear(), m = probe.getUTCMonth() + 1, d = probe.getUTCDate(), wd = probe.getUTCDay();
    if (frequency === 'weekly' && wd !== (dayOfWeek ?? 1)) continue;
    if (frequency === 'monthly' && d !== Math.min(dayOfMonth ?? 1, 28)) continue;
    const candidate = zonedToUtc(y, m, d, hh || 0, mm || 0, timeZone);
    if (candidate > from) return candidate;
  }
  return new Date(from.getTime() + 86400_000);
}

export function formatInZone(date: Date | string, timeZone: string, withTime = true) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone, year: 'numeric', month: 'short', day: '2-digit', ...(withTime ? { hour: '2-digit', minute: '2-digit', timeZoneName: 'short' } : {}),
  }).format(new Date(date));
}
