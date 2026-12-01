import { z } from 'zod';

const weekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const clock = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const interval = z.object({ opens: clock, closes: clock }).refine(
  value => value.opens < value.closes,
  'Closing time must be later than opening time.'
);
const dayHours = z.array(interval).max(3);

export const operatingHoursSchema = z.object(
  Object.fromEntries(weekdays.map(day => [day, dayHours]))
);

const holiday = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const date = new Date(value + 'T00:00:00.000Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}, 'Holiday must be a valid calendar date.');

const timezone = z.string().trim().min(1).max(100).refine(value => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value }).format(new Date());
    return true;
  } catch {
    return false;
  }
}, 'Enter a valid IANA time zone.');

export const storeOperationalFields = {
  operatingHours: operatingHoursSchema.nullable().optional(),
  holidays: z.array(holiday).max(100).default([]),
  timezone: timezone.default('Asia/Kolkata'),
  temporarilyClosed: z.boolean().default(false),
  maxActiveOrders: z.number().int().min(1).max(10000).nullable().default(null)
};

function localParts(now, zone) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(now);
  return Object.fromEntries(parts.filter(part => part.type !== 'literal').map(part => [part.type, part.value]));
}

export function storeCanAcceptOrders(store, now = new Date(), activeOrders = 0) {
  if (!store?.active || store.temporarilyClosed) return false;

  let local;
  try {
    local = localParts(now, store.timezone || 'Asia/Kolkata');
  } catch {
    return false;
  }

  const localDate = local.year + '-' + local.month + '-' + local.day;
  if ((store.holidays || []).includes(localDate)) return false;

  if (store.maxActiveOrders != null && activeOrders >= store.maxActiveOrders) return false;
  if (store.operatingHours == null) return true;

  const schedule = operatingHoursSchema.safeParse(store.operatingHours);
  if (!schedule.success) return false;

  const weekday = ({
    Sun: 'sunday', Mon: 'monday', Tue: 'tuesday', Wed: 'wednesday',
    Thu: 'thursday', Fri: 'friday', Sat: 'saturday'
  })[local.weekday];
  const minute = Number(local.hour) * 60 + Number(local.minute);
  return schedule.data[weekday].some(({ opens, closes }) => {
    const [openHour, openMinute] = opens.split(':').map(Number);
    const [closeHour, closeMinute] = closes.split(':').map(Number);
    const openAt = openHour * 60 + openMinute;
    const closeAt = closeHour * 60 + closeMinute;
    return minute >= openAt && minute < closeAt;
  });
}
