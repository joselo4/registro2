import { clean, text, uuid } from './_business.js';

export function positiveInteger(value, max) {
  const string = clean(String(value ?? ''));
  return /^\d{1,5}$/.test(string) && Number(string) >= 1 && Number(string) <= max ? Number(string) : null;
}

export function limaTime(value) {
  if (typeof value !== 'string' || !/^[2-9]\d{3}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const result = new Date(`${value}:00-05:00`);
  if (!Number.isFinite(result.getTime())) return null;
  const local = new Date(result.getTime() - 5 * 60 * 60 * 1000).toISOString().slice(0,16);
  return local === value ? result : null;
}

export function bookingInput(body) {
  const resource = uuid(body.resource), title = text(body.title,120), name = text(body.name,120);
  const phone = clean(body.phone).replace(/[ ()-]/g,'');
  const guests = positiveInteger(body.guests,10000), start = limaTime(body.start), end = limaTime(body.end);
  if (!resource || !title || !name || !/^\+?\d{7,15}$/.test(phone) || !guests || !start || !end || end <= start) return null;
  return { p_resource:resource,p_title:title,p_name:name,p_phone:phone,p_guests:guests,p_start:start.toISOString(),p_end:end.toISOString() };
}
