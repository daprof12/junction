// Small checks shared by everything about cars our team runs.
import { AppError } from './domain.js';

export const DAY = 86_400_000;
export const text = (value, name, max = 200, required = true) => {
  const s = String(value ?? '').trim().slice(0, max);
  if (required && !s) throw new AppError(400, 'missing_field', `${name} is required`);
  return s;
};
export const amount = (value, name, zero = false) => {
  if (!Number.isSafeInteger(value) || value < (zero ? 0 : 1) || value > 10 ** 11) {
    throw new AppError(400, 'bad_amount', `${name} must be a ${zero ? 'valid' : 'positive'} amount`);
  }
  return value;
};
export const km = (value) => {
  if (!Number.isInteger(value) || value < 0 || value > 2_000_000) throw new AppError(400, 'bad_odometer', 'Give the odometer reading in whole km');
  return value;
};
export const find = (map, id, what) => {
  const item = map.get(id);
  if (!item) throw new AppError(404, 'not_found', `${what} not found`);
  return item;
};
// A day to come, as the end of that day in Lagos. Today counts.
export const dateOf = (value, name, now) => {
  const at = /^\d{4}-\d{2}-\d{2}$/.test(value ?? '') ? Date.parse(`${value}T23:59:59+01:00`) : NaN;
  if (Number.isNaN(at) || at < now || at > now + 180 * DAY) throw new AppError(400, 'bad_date', `${name} must be today or later`);
  return at;
};
export const step = (record, from, to, at, note = '') => {
  if (!from.includes(record.status)) throw new AppError(409, 'bad_state', `This is ${record.status.toLowerCase().replaceAll('_', ' ')}, so that step is not possible`);
  record.status = to;
  record.history.push({ status: to, at, note });
};
