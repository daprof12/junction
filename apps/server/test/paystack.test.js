import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { Platform } from '../src/platform.js';
import { createApp } from '../src/server.js';
import { createPaystack } from '../src/paystack.js';
import { demoPartners } from '../src/demo.js';

const KEY = 'sk_test_unit';

// Stands in for Paystack: remembers what was asked and answers as the test tells it to.
function fakeGateway() {
  const state = { payments: new Map(), transfer: 'success', sent: [], down: false };
  const fetcher = async (url, { method, body }) => {
    const path = new URL(url).pathname;
    const data = body ? JSON.parse(body) : null;
    const ok = (d) => ({ ok: true, status: 200, json: async () => ({ status: true, data: d }) });
    if (state.down) throw new Error('network');
    if (path === '/transaction/initialize') {
      state.payments.set(data.reference, { status: 'abandoned', amount: data.amount, currency: 'NGN', reference: data.reference });
      return ok({ authorization_url: 'https://checkout.paystack.com/x', reference: data.reference });
    }
    if (path.startsWith('/transaction/verify/')) return ok(state.payments.get(path.split('/').pop()));
    if (path === '/bank') return ok([{ name: 'Test Bank', code: '001', active: true }]);
    if (path === '/bank/resolve') return ok({ account_name: 'ADA OBI', account_number: '0123456789' });
    if (path === '/transferrecipient') return ok({ recipient_code: 'RCP_1' });
    if (path === '/transfer' && method === 'POST') {
      state.sent.push(data);
      return ok({ status: state.transfer, transfer_code: 'TRF_1' });
    }
    if (path.startsWith('/transfer/verify/')) return ok({ status: state.transfer });
    return { ok: false, status: 404, json: async () => ({ status: false, message: 'no' }) };
  };
  return { state, paystack: createPaystack({ secretKey: KEY, fetcher }) };
}

async function start(t) {
  const { state, paystack } = fakeGateway();
  const platform = new Platform({ partners: demoPartners() });
  const server = createApp({ platform, adminKey: 'k', requireDocuments: false, paystack });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, body, token, headers = {}) => {
    const res = await fetch(base + path, { method, body: typeof body === 'string' ? body : body && JSON.stringify(body), headers: { ...headers, ...(token && { authorization: `Bearer ${token}` }) } });
    return { status: res.status, data: await res.json() };
  };
  const desk = (await call('POST', '/v1/admin/session', { key: 'k' })).data.token;
  const code = (await call('POST', '/v1/auth/start', { role: 'rider', phone: '08030000001' })).data.demoCode;
  const rider = (await call('POST', '/v1/auth/verify', { role: 'rider', phone: '08030000001', code, name: 'Ada' })).data.token;
  // The rider uploads their slip, asks to be checked, is approved and chooses a PIN.
  await call('POST', '/v1/documents?type=nin_slip', '%PDF-1.4 slip', rider);
  await call('POST', '/v1/wallet/identity', { name: 'Ada Obi', nin: '12345678901' }, rider);
  const [ask] = (await call('GET', '/v1/admin/identity', null, desk)).data;
  await call('POST', `/v1/admin/identity/rider/${ask.id}`, { approve: true }, desk);
  await call('POST', '/v1/wallet/pin', { pin: '4826' }, rider);
  const wallet = async () => (await call('GET', '/v1/wallet', null, rider)).data;
  const notify = (event, reference, key = KEY) => {
    const raw = JSON.stringify({ event, data: { reference } });
    return call('POST', '/v1/webhooks/paystack', raw, null, { 'x-paystack-signature': createHmac('sha512', key).update(raw).digest('hex') });
  };
  const pay = async (amountKobo) => {
    const { reference } = (await call('POST', '/v1/wallet/checkout', { amountKobo, email: 'ada@example.test' }, rider)).data;
    state.payments.get(reference).status = 'success';
    return reference;
  };
  return { state, call, desk, rider, wallet, notify, pay };
}

test('an online top-up counts once, and only what Paystack confirms', async (t) => {
  const { state, call, rider, wallet, notify, pay } = await start(t);
  const started = await call('POST', '/v1/wallet/checkout', { amountKobo: 500_000, email: 'ada@example.test' }, rider);
  const { reference } = started.data;
  assert.equal((await call('POST', '/v1/wallet/verify', { reference }, rider)).data.status, 'unpaid');
  assert.equal((await wallet()).balanceKobo, 0);
  assert.equal((await wallet()).unfinished.length, 1);

  assert.equal((await notify('charge.success', reference, 'sk_test_forged')).status, 401);
  await notify('charge.success', reference);
  assert.equal((await wallet()).balanceKobo, 0, 'a notification alone proves nothing: Paystack still says unpaid');

  state.payments.get(reference).status = 'success';
  await notify('charge.success', reference);
  await notify('charge.success', reference);
  assert.equal((await call('POST', '/v1/wallet/verify', { reference }, rider)).data.status, 'paid');
  assert.equal((await wallet()).balanceKobo, 500_000);

  const other = await pay(200_000);
  state.payments.get(other).amount = 100;
  assert.equal((await call('POST', '/v1/wallet/verify', { reference: other }, rider)).data.status, 'mismatch');
  assert.equal((await wallet()).balanceKobo, 500_000);
});

test('a payout goes to a confirmed account, is never sent twice and comes back if it fails', async (t) => {
  const { state, call, desk, rider, wallet, notify, pay } = await start(t);
  await call('POST', '/v1/wallet/verify', { reference: await pay(900_000) }, rider);
  assert.equal((await call('POST', '/v1/wallet/withdraw', { amountKobo: 100_000, pin: '4826' }, rider)).data.error.code, 'no_bank');
  const bank = await call('POST', '/v1/wallet/bank', { accountNumber: '0123456789', bankCode: '001', pin: '4826' }, rider);
  assert.deepEqual(bank.data, { accountName: 'ADA OBI', bankName: 'Test Bank', last4: '6789' });
  await call('POST', '/v1/wallet/withdraw', { amountKobo: 400_000, pin: '4826' }, rider);
  const waiting = async () => (await call('GET', '/v1/admin/wallets', null, desk)).data.waiting;
  const [w] = await waiting();
  assert.equal(w.payTo, 'ADA OBI · Test Bank ····6789');
  assert.ok(!JSON.stringify(w).includes('0123456789'), 'the account number is not kept');

  state.down = true;
  assert.equal((await call('POST', `/v1/admin/wallets/entries/${w.id}/send`, {}, desk)).status, 502);
  assert.equal((await waiting())[0].status, 'SENDING', 'unknown outcome: it stays on hold');
  assert.equal((await call('POST', `/v1/admin/wallets/entries/${w.id}/send`, {}, desk)).status, 409);
  assert.equal((await call('POST', `/v1/admin/wallets/entries/${w.id}`, { approve: true, ref: 'X' }, desk)).status, 409);

  state.down = false;
  state.transfer = 'failed';
  assert.equal((await call('POST', `/v1/admin/wallets/entries/${w.id}/check`, {}, desk)).data.status, 'REQUESTED');
  state.transfer = 'pending';
  assert.equal((await call('POST', `/v1/admin/wallets/entries/${w.id}/send`, {}, desk)).data.status, 'SENDING');
  const { reference } = state.sent.at(-1);
  assert.ok(reference.endsWith('-2'), 'a failed transfer gets a new reference');
  assert.equal((await call('POST', '/v1/wallet/cancel', { id: w.id }, rider)).status, 409);

  state.transfer = 'success';
  await notify('transfer.success', reference);
  assert.deepEqual(await waiting(), []);
  assert.equal((await wallet()).balanceKobo, 500_000);

  state.transfer = 'reversed';
  await notify('transfer.reversed', reference);
  await notify('transfer.reversed', reference);
  assert.equal((await wallet()).balanceKobo, 900_000, 'returned by the bank, credited once');
});

test('without a key there is no online payment, and a request can be cancelled', async (t) => {
  const platform = new Platform({ partners: demoPartners() });
  const server = createApp({ platform, requireDocuments: false, paystack: createPaystack({ secretKey: '' }) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = async (path, body, token) => (await fetch(base + path, { method: 'POST', body: JSON.stringify(body), headers: token ? { authorization: `Bearer ${token}` } : {} })).json();
  const code = (await post('/v1/auth/start', { role: 'rider', phone: '08030000002' })).demoCode;
  const { token } = await post('/v1/auth/verify', { role: 'rider', phone: '08030000002', code, name: 'Bo' });
  assert.equal((await post('/v1/wallet/checkout', { amountKobo: 500_000, email: 'a@b.test' }, token)).error.code, 'no_gateway');
  await post('/v1/wallet/topup', { amountKobo: 500_000, ref: 'T1' }, token);
  const get = async () => (await fetch(`${base}/v1/wallet`, { headers: { authorization: `Bearer ${token}` } })).json();
  const [line] = (await get()).lines;
  await post('/v1/wallet/cancel', { id: line.id }, token);
  assert.equal((await get()).lines[0].status, 'REJECTED');
});
