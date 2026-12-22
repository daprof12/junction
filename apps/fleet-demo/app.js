// "Fleet Manager": a stand-in for the software a fleet company already uses, connected to Junction.
// It uses only the API key and signing secret its owner copied from Settings, System connection.
//   PowerShell:  $env:FLEET_API_KEY='jf_...'; $env:FLEET_SIGNING_SECRET='...'; node apps/fleet-demo/app.js
//   Then save http://127.0.0.1:4201/junction as the webhook address, and open http://localhost:4201
import { createServer } from 'node:http';
import { createHmac, timingSafeEqual } from 'node:crypto';

const JUNCTION = process.env.JUNCTION_URL || 'http://127.0.0.1:4173';
const KEY = process.env.FLEET_API_KEY;
const SECRET = process.env.FLEET_SIGNING_SECRET;
const PORT = Number(process.env.FLEET_PORT) || 4201;
if (!KEY || !SECRET) throw new Error('Set FLEET_API_KEY and FLEET_SIGNING_SECRET');

// 1. Every call to Junction is this one function.
async function junction(method, path, body) {
  const res = await fetch(`${JUNCTION}/v1/fleet-api/${path}`, { method, headers: { authorization: `Bearer ${KEY}` }, body: body && JSON.stringify(body) });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error.message);
  return data;
}

// 2. Messages from Junction are believed only if the signature is right and they are fresh.
function genuine(req, raw) {
  const ts = String(req.headers['x-timestamp'] ?? '');
  const right = createHmac('sha256', SECRET).update(`${ts}.POST.${req.url}.${raw}`).digest();
  const given = Buffer.from(String(req.headers['x-signature'] ?? ''), 'hex');
  return given.length === right.length && timingSafeEqual(given, right) && Math.abs(Date.now() / 1000 - Number(ts)) < 300;
}

const messages = new Map(); // seq -> message, so one that is sent twice counts once
async function readAll(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

// 3. Their own screen: cars, who drives them, what came in.
const safe = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const table = (title, head, rows) => `<h2>${title}</h2><table><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr>${rows.map((r) => `<tr>${r.map((c) => `<td>${safe(c)}</td>`).join('')}</tr>`).join('')}</table>`;
const naira = (kobo) => `₦${(kobo / 100).toLocaleString('en-NG')}`;
async function page() {
  const [me, cars, drivers, contracts] = await Promise.all(['me', 'vehicles', 'drivers', 'contracts'].map((x) => junction('GET', x)));
  const driverOf = (id) => drivers.find((d) => d.vehicleId === id);
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="3"><title>Fleet Manager</title>
<style>body{font:16px system-ui;margin:32px;max-width:900px;color:#1d2733}table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:8px;border-bottom:1px solid #d8dee6}h1{color:#1f4e9e}</style>
<h1>Fleet Manager</h1><p>${safe(me.name)} · connected to Junction</p>
${table('Cars', ['Plate', 'Car', 'Status', 'Driver', 'Paid so far'], cars.map((c) => { const d = driverOf(c.vehicleId); return [c.plate, `${c.make} ${c.model}`, c.status.toLowerCase().replaceAll('_', ' '), d ? `${d.name}${d.onTrip ? ' (on a trip)' : d.online ? ' (online)' : ''}` : '', d ? naira(contracts.find((x) => x.contractId === d.contractId)?.paidKobo ?? 0) : '']; }))}
${table('Messages from Junction', ['When', 'What', 'Details'], [...messages.values()].reverse().slice(0, 12).map((m) => [new Date(m.at).toLocaleTimeString('en-NG'), m.type, m.data.plate ?? m.data.ref ?? (m.data.fareKobo ? naira(m.data.fareKobo) : m.data.message ?? '')]))}`;
}

createServer(async (req, res) => {
  const send = (status, type, text) => { res.writeHead(status, { 'content-type': `${type}; charset=utf-8` }); res.end(text); };
  try {
    if (req.method === 'POST' && req.url === '/junction') {
      const raw = await readAll(req);
      if (!genuine(req, raw)) return send(401, 'text/plain', 'Bad signature');
      const message = JSON.parse(raw);
      messages.set(message.seq, message);
      return send(200, 'text/plain', 'OK'); // anything else and Junction tries again
    }
    if (req.url === '/') return send(200, 'text/html', await page());
    send(404, 'text/plain', 'Not found');
  } catch (e) {
    send(502, 'text/plain', e.message);
  }
}).listen(PORT, '127.0.0.1', () => console.log(`Fleet Manager on http://localhost:${PORT}`));
