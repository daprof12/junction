// The operations team: each person has their own access key and a role that limits what they can
// open and change. The key printed by the server is the owner's, for setting up and recovery.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { AppError } from './domain.js';

export const STAFF_ROLES = {
  admin: { label: 'Administrator', areas: ['verify', 'safety', 'users', 'suspend', 'fleet_view', 'fleet', 'money', 'pricing', 'partners', 'audit', 'staff'] },
  verifier: { label: 'Verification officer', areas: ['verify', 'users'] },
  safety: { label: 'Safety and support', areas: ['safety', 'users', 'suspend'] },
  fleet: { label: 'Fleet manager', areas: ['fleet_view', 'fleet'] },
  finance: { label: 'Finance', areas: ['fleet_view', 'money', 'pricing'] },
};

export const OWNER = { id: 'ops', name: 'Owner key', role: 'admin', version: 0 };
export const areasOf = (member) => STAFF_ROLES[member.role].areas;

// Which part of the desk a request belongs to. null: any signed-in staff member.
export function areaFor(method, path) {
  // Files and support replies sit outside /v1/admin but are still desk work.
  if (path.startsWith('/v1/documents/')) return 'verify';
  if (path.startsWith('/v1/tickets/')) return 'safety';
  if (!path.startsWith('/v1/admin/')) return 'staff';
  const rest = path.replace(/^\/v1\/admin\//, '');
  const write = method !== 'GET';
  if (/^(me|overview|live)$/.test(rest)) return null;
  if (/^(review|documents|identity)(\/|$)/.test(rest)) return 'verify';
  if (/^(incidents|disputes|trips)(\/|$)/.test(rest)) return 'safety';
  if (rest.startsWith('users')) return write ? 'suspend' : 'users';
  if (rest.startsWith('staff')) return 'staff';
  if (rest === 'audit') return 'audit';
  if (rest === 'pricing') return write ? 'pricing' : null;
  if (rest.startsWith('partners')) return 'partners';
  if (/(payout|receipt|payments)$|\/bills\//.test(rest) || rest.startsWith('wallets')) return 'money';
  if (/^(fleet|vendors)(\/|$)/.test(rest)) return write ? 'fleet' : 'fleet_view';
  return 'staff'; // anything new is closed to all but administrators until it is listed here
}

const hash = (secret) => createHash('sha256').update(secret).digest('base64url');
const newSecret = () => randomBytes(18).toString('base64url');
const nameOf = (value) => {
  const s = String(value ?? '').trim().slice(0, 40);
  if (!s) throw new AppError(400, 'missing_field', 'Name is required');
  return s;
};
const roleOf = (role) => {
  if (!Object.hasOwn(STAFF_ROLES, role)) throw new AppError(400, 'bad_role', 'Choose a role');
  return role;
};

export class Staff {
  constructor(platform) {
    this.platform = platform;
    this.members = new Map();
    this.suspensions = new Map(); // "rider:id" or "driver:id" -> { phone, reason, at, by }
    this.phoneOf = () => null;
  }

  // ---- the team ----
  #public({ id, name, role, active, createdAt, lastSignIn }) {
    return { id, name, role, roleLabel: STAFF_ROLES[role].label, active, createdAt, lastSignIn };
  }

  list() {
    return { members: [...this.members.values()].map((m) => this.#public(m)), roles: Object.entries(STAFF_ROLES).map(([id, r]) => ({ id, label: r.label })) };
  }

  // The key is returned once. Only its hash is kept.
  #issue(member) {
    const secret = newSecret();
    Object.assign(member, { keyHash: hash(secret), version: (member.version ?? 0) + 1 });
    return `jn_${secret}`;
  }

  add({ name, role }) {
    const member = { id: randomUUID(), name: nameOf(name), role: roleOf(role), active: true, createdAt: this.platform.now(), lastSignIn: null };
    const key = this.#issue(member);
    this.members.set(member.id, member);
    return { member: this.#public(member), key };
  }

  // A new role or key, or being switched off, ends the person's earlier sign-ins.
  change(actorId, id, { role, active, newKey }) {
    const member = this.members.get(id);
    if (!member) throw new AppError(404, 'not_found', 'Staff member not found');
    if (actorId === id) throw new AppError(409, 'self', 'Ask another administrator to change your own account');
    if (role !== undefined && role !== member.role) Object.assign(member, { role: roleOf(role), version: member.version + 1 });
    if (typeof active === 'boolean' && active !== member.active) Object.assign(member, { active, version: member.version + 1 });
    const key = newKey === true ? this.#issue(member) : undefined;
    return { member: this.#public(member), ...(key && { key }) };
  }

  signIn(key) {
    const secret = String(key ?? '').trim().replace(/^jn_/, '');
    const found = [...this.members.values()].find((m) => m.active && m.keyHash === hash(secret));
    if (found) found.lastSignIn = this.platform.now();
    return found ?? null;
  }

  // Looked up on every request, so changes take effect at once.
  session(id, version) {
    if (id === OWNER.id) return OWNER;
    const member = this.members.get(id);
    return member?.active && String(member.version) === version ? member : null;
  }

  // ---- riders and drivers ----
  // Matched by account or phone number, so a deleted and re-made account stays suspended.
  suspension(role, id) {
    const direct = this.suspensions.get(`${role}:${id}`);
    if (direct) return direct;
    const phone = this.phoneOf(role, id);
    return (phone && [...this.suspensions].find(([k, v]) => k.startsWith(`${role}:`) && v.phone === phone)?.[1]) || null;
  }

  setSuspended(role, id, { suspend, reason }, by) {
    if (!suspend) {
      const entry = this.suspension(role, id);
      for (const [k, v] of this.suspensions) if (v === entry) this.suspensions.delete(k);
      return;
    }
    const why = String(reason ?? '').trim().slice(0, 200);
    if (!why) throw new AppError(400, 'missing_field', 'Say why. The person sees this reason.');
    this.suspensions.set(`${role}:${id}`, { phone: this.phoneOf(role, id), reason: why, at: this.platform.now(), by });
  }
}
