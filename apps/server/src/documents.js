// Identity, licence and vehicle documents: upload, review and expiry. A person reviews each
// file; nothing here checks it against a government register.
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AppError } from './domain.js';

export const MAX_BYTES = 5 * 1024 * 1024;
export const WARN_DAYS = 30;
export const TYPES = {
  // Optional for riders; shown to co-passengers as an "ID checked" badge.
  rider: {
    nin_slip: { label: 'NIN slip or card', required: true },
    selfie: { label: 'Photo of your face', required: true },
  },
  driver: {
    licence: { label: 'Driver’s licence', expires: true, required: true },
    nin_slip: { label: 'NIN slip or card', required: true },
    selfie: { label: 'Photo of your face', required: true },
    vehicle_papers: { label: 'Vehicle papers', required: 'vehicle' },
    insurance: { label: 'Insurance', expires: true, required: 'vehicle' },
    roadworthiness: { label: 'Roadworthiness', expires: true },
    vehicle_photo: { label: 'Car photo: front (riders see it)', photo: true },
    vehicle_back: { label: 'Car photo: back', photo: true },
    vehicle_left: { label: 'Car photo: left side', photo: true },
    vehicle_right: { label: 'Car photo: right side', photo: true },
    vehicle_video: { label: 'Short video of your car', video: true },
  },
  company: {
    cac_certificate: { label: 'CAC certificate', required: true, only: 'business' },
    director_id: { label: 'Director’s ID', required: true, only: 'business' },
    owner_id: { label: 'Your ID (NIN slip or card)', required: true, only: 'private_owner' },
    owner_selfie: { label: 'Photo of your face', required: true, photo: true, only: 'private_owner' },
    car_ownership: { label: 'Proof you own the car', required: true, only: 'private_owner' },
    address_proof: { label: 'Proof of address' },
    insurance: { label: 'Car insurance', expires: true },
  },
};

// The file's first bytes decide its type. The name and header sent by the browser are ignored.
function sniff(bytes) {
  if (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (bytes.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  throw new AppError(400, 'bad_file', 'Upload a JPEG, PNG or PDF file');
}

// A package photo or short video, recognised by its first bytes like any other upload.
export const MAX_VIDEO_BYTES = 20 * 1024 * 1024;
const VIDEO_BRANDS = ['isom', 'iso2', 'iso4', 'iso5', 'iso6', 'mp41', 'mp42', 'avc1', 'M4V ', '3gp4', '3gp5', '3gp6'];
function sniffMedia(bytes) {
  if (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) return 'video/webm';
  const brand = bytes.subarray(4, 8).toString('latin1') === 'ftyp' ? bytes.subarray(8, 12).toString('latin1') : '';
  if (brand === 'qt  ') return 'video/quicktime';
  if (VIDEO_BRANDS.includes(brand)) return 'video/mp4';
  throw new AppError(400, 'bad_file', 'Add a JPEG or PNG photo, or an MP4, MOV or WebM video');
}

export function memoryFiles() {
  const files = new Map();
  return { put: (id, bytes) => files.set(id, bytes), get: (id) => files.get(id), remove: (id) => files.delete(id) };
}

// Files are encrypted on disk when a key is given (DOCUMENT_KEY).
export function diskFiles(dir, passphrase) {
  const key = passphrase ? createHash('sha256').update(passphrase).digest() : null;
  return {
    put(id, bytes) {
      mkdirSync(dir, { recursive: true });
      if (!key) return writeFileSync(join(dir, id), bytes);
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      const body = Buffer.concat([cipher.update(bytes), cipher.final()]);
      return writeFileSync(join(dir, id), Buffer.concat([Buffer.from('ENC1'), iv, cipher.getAuthTag(), body]));
    },
    get(id) {
      const raw = readFileSync(join(dir, id));
      if (raw.subarray(0, 4).toString('latin1') !== 'ENC1') return raw;
      if (!key) throw new AppError(500, 'no_key', 'DOCUMENT_KEY is needed to open this file');
      const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(4, 16));
      decipher.setAuthTag(raw.subarray(16, 32));
      return Buffer.concat([decipher.update(raw.subarray(32)), decipher.final()]);
    },
    remove: (id) => rmSync(join(dir, id), { force: true }),
  };
}

export class Documents {
  constructor(platform, files = memoryFiles()) {
    this.platform = platform;
    this.files = files;
    this.items = new Map();
    this.media = new Map(); // package photos and videos
    this.avatars = new Map(); // "role:id" -> profile photo, seen only by its owner
    this.recent = new Map(); // ownerId -> upload times
    this.warnDays = WARN_DAYS;
    this.alsoNeeded = new Set(); // "role:type" made compulsory from the desk
    const before = platform.blocker; // other checks stay in force
    platform.blocker = (driver) => before?.(driver) ?? this.expiredFor('driver', driver.id);
  }

  addMedia(riderId, bytes) {
    const mime = sniffMedia(bytes);
    const video = mime.startsWith('video/');
    if (bytes.length > (video ? MAX_VIDEO_BYTES : MAX_BYTES)) throw new AppError(413, 'too_large', video ? 'The video must be 20 MB or smaller' : 'The photo must be 5 MB or smaller');
    const now = this.platform.now();
    const times = (this.recent.get(`media:${riderId}`) ?? []).filter((t) => now - t < 3_600_000);
    if (times.length >= 20) throw new AppError(429, 'too_many', 'Too many uploads. Try again in an hour.');
    this.recent.set(`media:${riderId}`, [...times, now]);
    // Unused uploads go after an hour or when replaced; used ones after 30 days, the time to settle a complaint.
    this.#dropMedia((m) => (!m.orderId && (m.riderId === riderId || now - m.at > 3_600_000)) || now - m.at > 30 * 86_400_000);
    const item = { id: randomUUID(), riderId, mime, orderId: null, at: now };
    this.files.put(item.id, bytes);
    this.media.set(item.id, item);
    return item;
  }

  ownMedia(riderId, id) {
    const item = this.media.get(id);
    return item?.riderId === riderId ? item : null;
  }

  openMedia(id) {
    const item = this.media.get(id);
    if (!item) throw new AppError(404, 'not_found', 'File not found');
    return { mime: item.mime, bytes: this.files.get(id) };
  }

  removeMedia(riderId) {
    this.#dropMedia((m) => m.riderId === riderId);
  }

  #dropMedia(which) {
    for (const m of this.media.values()) {
      if (!which(m)) continue;
      this.files.remove(m.id);
      this.media.delete(m.id);
    }
  }

  // Photos and video of a company's car. Drivers see these before applying, so they stay until
  // the company removes them; the vehicle record keeps the reference.
  // photosOnly: for a record two sides sign, or a receipt.
  saveCarMedia(companyId, bytes, { photosOnly = false } = {}) {
    const mime = sniffMedia(bytes);
    const video = mime.startsWith('video/');
    if (video && photosOnly) throw new AppError(400, 'bad_file', 'Add a JPEG or PNG photo');
    if (bytes.length > (video ? MAX_VIDEO_BYTES : MAX_BYTES)) throw new AppError(413, 'too_large', video ? 'The video must be 20 MB or smaller' : 'The photo must be 5 MB or smaller');
    const now = this.platform.now();
    const times = (this.recent.get(`car:${companyId}`) ?? []).filter((t) => now - t < 3_600_000);
    if (times.length >= 60) throw new AppError(429, 'too_many', 'Too many uploads. Try again in an hour.');
    this.recent.set(`car:${companyId}`, [...times, now]);
    const item = { id: randomUUID(), mime };
    this.files.put(item.id, bytes);
    return item;
  }

  upload(ownerRole, ownerId, { type, expiresOn }, bytes) {
    const spec = Object.hasOwn(TYPES[ownerRole] ?? {}, type) && this.#applies(ownerRole, TYPES[ownerRole][type], ownerId) ? TYPES[ownerRole][type] : null;
    if (!spec) throw new AppError(400, 'bad_type', 'Unknown document type');
    const limit = spec.video ? MAX_VIDEO_BYTES : MAX_BYTES;
    if (!bytes.length || bytes.length > limit) throw new AppError(413, 'too_large', `The file must be ${limit / 1024 / 1024} MB or smaller`);
    const mime = spec.video ? sniffMedia(bytes) : sniff(bytes);
    if (spec.video && !mime.startsWith('video/')) throw new AppError(400, 'bad_file', 'Upload an MP4, MOV or WebM video');
    if (spec.photo && mime === 'application/pdf') throw new AppError(400, 'bad_file', 'Upload a JPEG or PNG photo');
    const now = this.platform.now();
    let expiresAt = null;
    if (spec.expires) {
      expiresAt = /^\d{4}-\d{2}-\d{2}$/.test(expiresOn ?? '') ? Date.parse(`${expiresOn}T23:59:59+01:00`) : NaN;
      if (Number.isNaN(expiresAt)) throw new AppError(400, 'bad_date', 'Enter the expiry date on the document');
      if (expiresAt < now) throw new AppError(400, 'expired', 'This document has already expired');
    }
    const times = (this.recent.get(ownerId) ?? []).filter((t) => now - t < 3_600_000);
    if (times.length >= 20) throw new AppError(429, 'too_many', 'Too many uploads. Try again in an hour.');
    this.recent.set(ownerId, [...times, now]);
    // An approved file stays in force until its replacement is approved.
    for (const old of this.#of(ownerRole, ownerId)) {
      if (old.type === type && old.status !== 'APPROVED') this.#delete(old);
    }
    const doc = { id: randomUUID(), ownerRole, ownerId, type, mime, size: bytes.length, expiresAt, status: 'PENDING', reason: '', at: now };
    this.files.put(doc.id, bytes);
    this.items.set(doc.id, doc);
    return doc;
  }

  #of(ownerRole, ownerId) {
    return [...this.items.values()].filter((d) => d.ownerRole === ownerRole && d.ownerId === ownerId);
  }

  #delete(doc) {
    this.files.remove(doc.id);
    this.items.delete(doc.id);
  }

  // A new photo replaces the old one. It is a personal picture, not proof of who someone is.
  setAvatar(role, id, bytes) {
    const mime = sniff(bytes);
    if (mime === 'application/pdf') throw new AppError(400, 'bad_file', 'Upload a JPEG or PNG photo');
    if (bytes.length > MAX_BYTES) throw new AppError(413, 'too_large', 'The photo must be 5 MB or smaller');
    const key = `${role}:${id}`;
    const now = this.platform.now();
    const times = (this.recent.get(`avatar:${key}`) ?? []).filter((t) => now - t < 3_600_000);
    if (times.length >= 20) throw new AppError(429, 'too_many', 'Too many uploads. Try again in an hour.');
    this.recent.set(`avatar:${key}`, [...times, now]);
    const item = { id: randomUUID(), mime };
    this.files.put(item.id, bytes);
    this.removeAvatar(role, id);
    this.avatars.set(key, item);
  }

  avatar(role, id) {
    const item = this.avatars.get(`${role}:${id}`);
    return item ? { mime: item.mime, bytes: this.files.get(item.id) } : null;
  }

  removeAvatar(role, id) {
    const key = `${role}:${id}`;
    const item = this.avatars.get(key);
    if (!item) return;
    this.files.remove(item.id);
    this.avatars.delete(key);
  }

  removeAll(ownerRole, ownerId) {
    this.removeAvatar(ownerRole, ownerId);
    for (const doc of this.#of(ownerRole, ownerId)) this.#delete(doc);
  }

  // Riders see a car photo only after a person has approved it.
  carPhoto(driverId) {
    return this.#of('driver', driverId).find((d) => d.type === 'vehicle_photo' && d.status === 'APPROVED') ?? null;
  }

  // A changed vehicle needs its papers again.
  removeVehicleDocs(driverId) {
    for (const doc of this.#of('driver', driverId)) {
      if (TYPES.driver[doc.type].required === 'vehicle' || ['roadworthiness', 'vehicle_photo', 'vehicle_back', 'vehicle_left', 'vehicle_right', 'vehicle_video'].includes(doc.type)) this.#delete(doc);
    }
  }

  // Businesses and private owners are asked for different things.
  #applies(role, spec, id) {
    if (!spec.only) return true;
    return spec.only === (this.companyType?.(id) === 'private_owner' ? 'private_owner' : 'business');
  }

  #needs(role, spec, id) {
    if (!this.#applies(role, spec, id)) return false;
    // For a car our fleet team manages, the team holds its papers and insurance, not the driver.
    if (spec.required === 'vehicle') return !!this.platform.drivers.get(id)?.hasVehicle && !this.fleetHolds?.(id);
    if (this.alsoNeeded.has(`${role}:${Object.keys(TYPES[role]).find((type) => TYPES[role][type] === spec)}`)) return role !== 'driver' || (!!this.platform.drivers.get(id)?.hasVehicle && !this.fleetHolds?.(id));
    return !!spec.required;
  }

  // The newest copy of one kind of document that has not been turned down, without the file itself.
  latest(role, id, type) {
    const found = this.#of(role, id).filter((d) => d.type === type && d.status !== 'REJECTED').sort((a, b) => b.at - a.at)[0];
    return found ? { id: found.id, mime: found.mime, type, label: TYPES[role][type].label } : null;
  }

  // One line per document type: what the owner sees, without the file itself.
  status(role, id) {
    const now = this.platform.now();
    const mine = this.#of(role, id).sort((a, b) => b.at - a.at);
    return Object.entries(TYPES[role]).filter(([, spec]) => this.#applies(role, spec, id)).map(([type, spec]) => {
      const latest = mine.find((d) => d.type === type) ?? null;
      const days = latest?.expiresAt ? Math.ceil((latest.expiresAt - now) / 86_400_000) : null;
      return {
        type, label: spec.label, expires: !!spec.expires, required: this.#needs(role, spec, id),
        status: latest ? (days !== null && days <= 0 ? 'EXPIRED' : latest.status) : 'MISSING',
        reason: latest?.reason ?? '', expiresAt: latest?.expiresAt ?? null, expiringSoon: days !== null && days > 0 && days <= this.warnDays,
      };
    });
  }

  // Required documents that are not yet approved and in date.
  missing(role, id) {
    const now = this.platform.now();
    const good = this.#of(role, id).filter((d) => d.status === 'APPROVED' && (!d.expiresAt || d.expiresAt >= now));
    return Object.entries(TYPES[role]).filter(([type, spec]) => this.#needs(role, spec, id) && !good.some((d) => d.type === type)).map(([, spec]) => spec.label);
  }

  expiredFor(role, id) {
    const now = this.platform.now();
    const approved = this.#of(role, id).filter((d) => d.status === 'APPROVED' && d.expiresAt);
    const lapsed = approved.find((d) => d.expiresAt < now && !approved.some((x) => x.type === d.type && x.expiresAt >= now));
    return lapsed ? `${TYPES[role][lapsed.type].label} has expired. Upload a new one.` : null;
  }

  review(id, approve, reason = '') {
    const doc = this.items.get(id);
    if (!doc) throw new AppError(404, 'not_found', 'Document not found');
    const why = String(reason ?? '').trim().slice(0, 200);
    if (!approve && !why) throw new AppError(400, 'missing_field', 'Say why it is rejected');
    doc.status = approve ? 'APPROVED' : 'REJECTED';
    doc.reason = approve ? '' : why;
    if (approve) {
      for (const old of this.#of(doc.ownerRole, doc.ownerId)) if (old.type === doc.type && old.id !== id) this.#delete(old);
    }
    return doc;
  }

  queue(nameOf) {
    return [...this.items.values()].filter((d) => d.status === 'PENDING')
      .map((d) => ({ ...d, owner: nameOf(d.ownerRole, d.ownerId), label: TYPES[d.ownerRole][d.type].label }));
  }

  // Only the owner and the operations team may open a file.
  open(role, subjectId, id) {
    const doc = this.items.get(id);
    if (!doc || (role !== 'admin' && !(doc.ownerRole === role && doc.ownerId === subjectId))) {
      throw new AppError(404, 'not_found', 'Document not found');
    }
    return { mime: doc.mime, bytes: this.files.get(id) };
  }
}
