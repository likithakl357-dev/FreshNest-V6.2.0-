import test from 'node:test';
import assert from 'node:assert/strict';
import { operatingHoursSchema, storeCanAcceptOrders } from '../src/storeAvailability.js';

const openAllDay = Object.fromEntries(
  ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
    .map(day => [day, [{ opens: '00:00', closes: '23:59' }]])
);

const base = {
  active: true,
  temporarilyClosed: false,
  timezone: 'Asia/Kolkata',
  holidays: [],
  operatingHours: openAllDay,
  maxActiveOrders: null
};

test('store schedules accept valid intervals and reject invalid times', () => {
  assert.equal(operatingHoursSchema.safeParse(openAllDay).success, true);
  assert.equal(operatingHoursSchema.safeParse({ ...openAllDay, monday: [{ opens: '17:00', closes: '09:00' }] }).success, false);
});

test('availability observes local weekday, time, holiday and temporary closure', () => {
  const mondayMorning = new Date('2026-11-30T04:00:00.000Z'); // 09:30 in Kolkata
  assert.equal(storeCanAcceptOrders(base, mondayMorning), true);
  assert.equal(storeCanAcceptOrders({ ...base, holidays: ['2026-11-30'] }, mondayMorning), false);
  assert.equal(storeCanAcceptOrders({ ...base, temporarilyClosed: true }, mondayMorning), false);
  assert.equal(storeCanAcceptOrders({ ...base, operatingHours: { ...openAllDay, monday: [] } }, mondayMorning), false);
});

test('availability enforces active order capacity and fails closed on invalid timezone', () => {
  const now = new Date('2026-11-30T04:00:00.000Z');
  assert.equal(storeCanAcceptOrders({ ...base, maxActiveOrders: 3 }, now, 2), true);
  assert.equal(storeCanAcceptOrders({ ...base, maxActiveOrders: 3 }, now, 3), false);
  assert.equal(storeCanAcceptOrders({ ...base, timezone: 'Not/A_Real_Zone' }, now), false);
});

