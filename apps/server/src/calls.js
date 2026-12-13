// Calls between a passenger and the driver of their ride, shared rides included. Passengers
// sharing a car cannot call each other. The server only passes the
// connection details (WebRTC offer and answer) across; the sound goes between the two phones.
// Kept in memory: a call never outlives a restart, and nothing is recorded.
import { randomUUID } from 'node:crypto';
import { AppError } from './domain.js';

const RING_MS = 40_000;
const MAX_MS = 3_600_000;
const LIVE = ['ACCEPTED', 'ARRIVED', 'IN_PROGRESS'];

const description = (value) => {
  if (typeof value !== 'string' || !value.startsWith('v=0') || value.length > 20_000) {
    throw new AppError(400, 'bad_call', 'The call could not be set up');
  }
  return value;
};

export function createCalls(platform, accounts) {
  const calls = new Map(); // orderId -> call
  const starts = new Map(); // "orderId:role" -> times
  const iceServers = String(process.env.ICE_SERVERS ?? '').split(',').map((u) => u.trim()).filter(Boolean).map((urls) => ({ urls }));

  // Only your own ride, while it is running, and not where the other side uses another company's app.
  function check(order) {
    const driver = platform.drivers.get(order.driverId);
    if (order.sourcePartner || driver?.viaPartnerApi || !LIVE.includes(order.state)) {
      throw new AppError(409, 'no_call', 'Calls are open only while a driver is on your ride');
    }
  }

  function current(order) {
    const call = calls.get(order.id);
    if (!call) return null;
    const age = platform.now() - call.at;
    // A new driver must not inherit a call with the old one.
    if (call.driverId !== order.driverId || age > (call.answer ? MAX_MS : RING_MS)) {
      calls.delete(order.id);
      return null;
    }
    return call;
  }

  // A driver has one voice: with several passengers, only one call runs at a time.
  function onAnother(order) {
    return [...calls.keys()].some((id) => {
      const other = id === order.id ? null : platform.orders.get(id);
      return !!other && other.driverId === order.driverId && LIVE.includes(other.state) && !!current(other);
    });
  }

  // The other person's number, shown only during the ride, and never on a shared one.
  function contact(order, role) {
    if (order.shared) return { phone: null };
    const other = role === 'rider' ? accounts.forSubject('driver', order.driverId) : accounts.forSubject('rider', order.riderId);
    return { phone: other?.phone ?? null };
  }

  return {
    state(order, role) {
      check(order);
      const call = current(order);
      const base = { contact: contact(order, role), iceServers };
      if (!call) return { ...base, state: 'NONE' };
      const mine = call.from === role;
      return {
        ...base, id: call.id, mine, state: call.answer ? 'ACTIVE' : 'RINGING',
        offer: !mine && !call.answer ? call.offer : undefined,
        answer: mine ? call.answer ?? undefined : undefined,
      };
    },
    start(order, role, offer) {
      check(order);
      if (current(order)) throw new AppError(409, 'busy', 'A call is already going on');
      if (onAnother(order)) throw new AppError(409, 'busy', role === 'rider' ? 'Your driver is on another call. Try again shortly or send a message.' : 'Finish your other call first.');
      const key = `${order.id}:${role}`;
      const recent = (starts.get(key) ?? []).filter((t) => platform.now() - t < 60_000);
      if (recent.length >= 5) throw new AppError(429, 'too_many', 'Too many calls. Wait a minute or send a message.');
      starts.set(key, [...recent, platform.now()]);
      const call = { id: randomUUID(), from: role, driverId: order.driverId, offer: description(offer), answer: null, at: platform.now() };
      calls.set(order.id, call);
      return { id: call.id };
    },
    answer(order, role, callId, answer) {
      check(order);
      const call = current(order);
      if (!call || call.id !== callId || call.from === role || call.answer) throw new AppError(409, 'call_over', 'That call has ended');
      call.answer = description(answer);
      call.at = platform.now();
      return { ok: true };
    },
    end(order, callId) {
      if (calls.get(order.id)?.id === callId) calls.delete(order.id);
      return { ok: true };
    },
  };
}
