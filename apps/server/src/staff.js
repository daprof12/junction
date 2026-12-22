// The operations team: each person has their own access key and a role that limits what they can
// open and change. The key printed by the server is the owner's, for setting up and recovery.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { normalisePhone } from './accounts.js';
import { AppError } from './domain.js';

// What can be switched on for a role, in the words the desk shows.
export const AREAS = {
  verify: 'Verify drivers, companies and documents',
  safety: 'Alerts, trip reports, support and live trips',
  users: 'See user accounts and their records',
  suspend: 'Suspend and restore accounts',
  fleet_view: 'See managed fleet',
  fleet: 'Change managed fleet',
  money: 'Wallets, payments and payouts',
  messages: 'Messages and notifications',
  pricing: 'Change prices',
  partners: 'Partner apps and company integrations',
  audit: 'Read the audit log',
  reports: 'See reports',
  settings: 'Change platform settings',
  staff: 'Manage the team and roles',
};

export const STAFF_ROLES = {
  admin: { label: 'Administrator', areas: Object.keys(AREAS) },
  verifier: { label: 'Verification officer', areas: ['verify', 'users'] },
  safety: { label: 'Safety and support', areas: ['safety', 'users', 'suspend', 'messages'] },
  fleet: { label: 'Fleet manager', areas: ['fleet_view', 'fleet', 'messages'] },
  finance: { label: 'Finance', areas: ['fleet_view', 'money', 'pricing', 'reports'] },
};

export const OWNER = { id: 'ops', name: 'Owner key', role: 'admin', version: 0 };

// Which part of the desk a request belongs to. null: any signed-in staff member.
export function areaFor(method, path) {
  // Files and support replies sit outside /v1/admin but are still desk work.
  if (path.startsWith('/v1/documents/')) return 'verify';
  if (path.startsWith('/v1/tickets/')) return 'safety';
  // Photos of a car or a receipt serve two kinds of work, so the route itself checks which.
  if (path.startsWith('/v1/contracts/')) return null;
  if (path.startsWith('/v1/care-photos/')) return 'fleet_view';
  // Every team member has their own inbox and notifications, and may sign out.
  if (/^\/v1\/(inbox|push|session)(\/|$)|^\/v1\/me\/avatar(\/remove)?$/.test(path)) return null;
  if (!path.startsWith('/v1/admin/')) return 'staff';
  const rest = path.replace(/^\/v1\/admin\//, '');
  const write = method !== 'GET';
  if (/^(me(\/(profile|key))?|notifications(\/read)?|overview|live)$/.test(rest)) return null;
  // Settings and search cover several kinds of work, so the routes check each part.
  if (/^(settings(\/[\w-]+)*|search)$/.test(rest)) return null;
  if (rest === 'reports') return 'reports';
  if (/^(review|documents|identity)(\/|$)/.test(rest)) return 'verify';
  if (/^(incidents|disputes|disagreements|trips)(\/|$)/.test(rest)) return 'safety';
  // Reading the list is open to two kinds of work, so the route itself checks which.
  if (/^signups(\/|$)/.test(rest)) return write ? 'fleet' : null;
  if (/^messages(\/|$)/.test(rest)) return 'messages';
  if (rest.startsWith('users')) return write ? 'suspend' : 'users';
  if (rest.startsWith('staff') || rest.startsWith('roles')) return 'staff';
  if (rest === 'audit') return 'audit';
  if (rest === 'pricing') return write ? 'pricing' : null;
  if (rest.startsWith('partners') || rest.startsWith('integrations')) return 'partners';
  if (rest === 'fleet/settings') return 'money';
  if (/(payout|receipt|payments|deposit|paid)$|\/bills\//.test(rest) || rest.startsWith('wallets')) return 'money';
  if (/^(fleet|vendors|matching)(\/|$)/.test(rest)) return write ? 'fleet' : 'fleet_view';
  return 'staff'; // anything new is closed to all but administrators until it is listed here
}

const hash = (secret) => createHash('sha256').update(secret).digest('base64url');
const newSecret = () => randomBytes(18).toString('base64url');
const nameOf = (value) => {
  const s = String(value ?? '').trim().slice(0, 40);
  if (!s) throw new AppError(400, 'missing_field', 'Name is required');
  return s;
};
// Nobody can hand out, or take charge of, more than they hold themselves.
const within = (areas, actor) => {
  if (areas.some((x) => !actor.includes(x))) throw new AppError(403, 'forbidden', 'This includes permissions you do not have');
};

export class Staff {
  constructor(platform) {
    this.platform = platform;
    this.members = new Map();
    this.roles = new Map(); // roles added here, beside the built-in ones
    this.suspensions = new Map(); // "rider:id" or "driver:id" -> { phone, reason, at, by }
    this.profiles = new Map(); // staff id -> { phone, email, seenAt }, for the owner key too
    this.phoneOf = () => null;
    this.keyDays = () => 0; // how long an access key works; 0 is for ever
  }

  // ---- roles ----
  role(id) {
    return Object.hasOwn(STAFF_ROLES, id) ? STAFF_ROLES[id] : this.roles.get(id);
  }

  areasOf(member) {
    return this.role(member.role)?.areas ?? [];
  }

  #roleOf(id, actor) {
    const role = this.role(id);
    if (!role) throw new AppError(400, 'bad_role', 'Choose a role');
    within(role.areas, actor);
    return id;
  }

  #allRoles() {
    return [...Object.entries(STAFF_ROLES).map(([id, r]) => ({ id, ...r, builtIn: true })), ...[...this.roles].map(([id, r]) => ({ id, ...r, builtIn: false }))]
      .map((r) => ({ ...r, people: [...this.members.values()].filter((m) => m.role === r.id).length }));
  }

  saveRole({ id, label, areas }, actor = Object.keys(AREAS)) {
    if (id && !this.roles.has(id)) throw new AppError(404, 'not_found', 'Only roles you added can be changed');
    const title = nameOf(label);
    const chosen = Object.keys(AREAS).filter((x) => Array.isArray(areas) && areas.includes(x));
    if (!chosen.length) throw new AppError(400, 'missing_field', 'Switch on at least one permission');
    within([...chosen, ...(this.roles.get(id)?.areas ?? [])], actor);
    if (this.#allRoles().some((r) => r.id !== id && r.label.toLowerCase() === title.toLowerCase())) throw new AppError(409, 'duplicate', 'A role already has that name');
    const key = id || randomUUID();
    this.roles.set(key, { label: title, areas: chosen });
    return { id: key, label: title, areas: chosen };
  }

  removeRole(id, actor = Object.keys(AREAS)) {
    const role = this.roles.get(id);
    if (!role) throw new AppError(404, 'not_found', 'Only roles you added can be removed');
    within(role.areas, actor);
    if ([...this.members.values()].some((m) => m.role === id)) throw new AppError(409, 'in_use', 'Move the people with this role to another first');
    this.roles.delete(id);
    return role;
  }

  // ---- the team ----
  #public(member) {
    const { id, name, role, active, createdAt, lastSignIn } = member;
    const ends = this.keyEnds(member);
    return { keyEnds: Number.isFinite(ends) ? ends : null, id, name, role, roleLabel: this.role(role)?.label ?? 'No role', areas: this.areasOf({ role }), active, createdAt, lastSignIn, phone: this.profile(id).phone ?? '', email: this.profile(id).email ?? '' };
  }

  list() {
    return { members: [...this.members.values()].map((m) => this.#public(m)), roles: this.#allRoles(), areas: Object.entries(AREAS).map(([id, label]) => ({ id, label })) };
  }

  member(id) {
    const member = this.members.get(id);
    if (!member) throw new AppError(404, 'not_found', 'Staff member not found');
    return this.#public(member);
  }

  // ---- a person's own details ----
  profile(id) {
    return this.profiles.get(id) ?? {};
  }

  saveProfile(id, changes) {
    this.profiles.set(id, { ...this.profile(id), ...changes });
  }

  // Their name stays as it is: the audit log uses it to say who did what.
  setContact(id, { phone, email }) {
    const address = String(email ?? '').trim().slice(0, 80);
    if (address && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) throw new AppError(400, 'bad_email', 'Check the email address');
    this.saveProfile(id, { phone: String(phone ?? '').trim() ? normalisePhone(phone) : '', email: address });
  }

  replaceOwnKey(id, current) {
    const member = this.members.get(id);
    if (!member) throw new AppError(409, 'owner_key', 'The owner key is set on the server, with ADMIN_KEY');
    if (member.keyHash !== hash(String(current ?? '').trim().replace(/^jn_/, ''))) throw new AppError(403, 'wrong_key', 'That is not your current key');
    return { key: this.#issue(member), version: member.version };
  }

  // The key is returned once. Only its hash is kept.
  #issue(member) {
    const secret = newSecret();
    Object.assign(member, { keyHash: hash(secret), keyAt: this.platform.now(), version: (member.version ?? 0) + 1 });
    return `jn_${secret}`;
  }

  add({ name, role }, actor = Object.keys(AREAS)) {
    const title = nameOf(name);
    // The audit log names people, so two cannot share a name.
    if ([OWNER, ...this.members.values()].some((m) => m.name.toLowerCase() === title.toLowerCase())) throw new AppError(409, 'duplicate', 'Someone on the team already has that name');
    const member = { id: randomUUID(), name: title, role: this.#roleOf(role, actor), active: true, createdAt: this.platform.now(), lastSignIn: null };
    const key = this.#issue(member);
    this.members.set(member.id, member);
    return { member: this.#public(member), key };
  }

  // A new role or key, or being switched off, ends the person's earlier sign-ins.
  change(actorId, id, { role, active, newKey }, actor = Object.keys(AREAS)) {
    const member = this.members.get(id);
    if (!member) throw new AppError(404, 'not_found', 'Staff member not found');
    if (actorId === id) throw new AppError(409, 'self', 'Ask another administrator to change your own account');
    within(this.areasOf(member), actor);
    if (role !== undefined && role !== member.role) Object.assign(member, { role: this.#roleOf(role, actor), version: member.version + 1 });
    if (typeof active === 'boolean' && active !== member.active) Object.assign(member, { active, version: member.version + 1 });
    const key = newKey === true ? this.#issue(member) : undefined;
    return { member: this.#public(member), ...(key && { key }) };
  }

  signIn(key) {
    const secret = String(key ?? '').trim().replace(/^jn_/, '');
    const found = [...this.members.values()].find((m) => m.active && m.keyHash === hash(secret));
    if (found && this.keyEnds(found) <= this.platform.now()) throw new AppError(401, 'key_expired', 'Your access key has run out. Ask an administrator for a new one.');
    if (found) found.lastSignIn = this.platform.now();
    return found ?? null;
  }

  keyEnds(member) {
    const days = this.keyDays();
    return days ? (member.keyAt ?? member.createdAt) + days * 86_400_000 : Infinity;
  }

  // Looked up on every request, so changes take effect at once.
  session(id, version) {
    if (id === OWNER.id) return OWNER;
    const member = this.members.get(id);
    return member?.active && String(member.version) === version && this.keyEnds(member) > this.platform.now() ? member : null;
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
