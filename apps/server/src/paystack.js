// The only file that talks to Paystack. Amounts are in kobo, which is what Paystack takes.
// Docs: https://paystack.com/docs — request shapes checked against PaystackOSS/openapi.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { AppError } from './domain.js';

const BASE = 'https://api.paystack.co';

// Returns null without a key, and the app then takes bank transfers checked by finance.
export function createPaystack({ secretKey, fetcher = fetch } = {}) {
  if (!secretKey) return null;

  async function call(method, path, body) {
    let res;
    let data;
    try {
      res = await fetcher(BASE + path, {
        method, signal: AbortSignal.timeout(15_000),
        headers: { authorization: `Bearer ${secretKey}`, ...(body && { 'content-type': 'application/json' }) },
        body: body && JSON.stringify(body),
      });
      data = await res.json();
    } catch {
      // No answer: the request may or may not have gone through.
      throw new AppError(502, 'gateway', 'Paystack did not answer. Check the status before trying again.');
    }
    if (!res.ok || data.status !== true) {
      const error = new AppError(502, 'gateway', `Paystack: ${String(data.message ?? res.status).slice(0, 200)}`);
      error.refused = res.status >= 400 && res.status < 500; // a definite no, nothing happened
      throw error;
    }
    return data.data;
  }

  let banks = null;
  return {
    test: secretKey.startsWith('sk_test_'),
    start: ({ email, amountKobo, reference, callbackUrl, channel }) =>
      call('POST', '/transaction/initialize', { email, amount: amountKobo, currency: 'NGN', reference, callback_url: callbackUrl, ...(channel && { channels: [channel] }) }),
    verify: (reference) => call('GET', `/transaction/verify/${encodeURIComponent(reference)}`),
    async banks({ fresh = false } = {}) {
      if (fresh || !banks || Date.now() - banks.at > 3_600_000) {
        const list = await call('GET', '/bank?country=nigeria&currency=NGN&perPage=100');
        banks = { at: Date.now(), list: list.filter((b) => b.active !== false).map((b) => ({ code: String(b.code), name: String(b.name) })).sort((a, b) => a.name.localeCompare(b.name)) };
      }
      return banks.list;
    },
    resolve: (accountNumber, bankCode) => call('GET', `/bank/resolve?account_number=${encodeURIComponent(accountNumber)}&bank_code=${encodeURIComponent(bankCode)}`),
    recipient: ({ name, accountNumber, bankCode }) =>
      call('POST', '/transferrecipient', { type: 'nuban', name, account_number: accountNumber, bank_code: bankCode, currency: 'NGN' }),
    transfer: ({ amountKobo, recipient, reference }) =>
      call('POST', '/transfer', { source: 'balance', amount: amountKobo, recipient, reference, currency: 'NGN', reason: 'Junction wallet withdrawal' }),
    finalize: ({ transferCode, otp }) => call('POST', '/transfer/finalize_transfer', { transfer_code: transferCode, otp }),
    checkTransfer: (reference) => call('GET', `/transfer/verify/${encodeURIComponent(reference)}`),
    // Paystack signs each notification with the secret key.
    signed(raw, signature) {
      const mine = Buffer.from(createHmac('sha512', secretKey).update(raw).digest('hex'));
      const theirs = Buffer.from(String(signature ?? ''));
      return mine.length === theirs.length && timingSafeEqual(mine, theirs);
    },
  };
}
