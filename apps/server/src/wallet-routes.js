// Wallet routes for riders, drivers, car owners and finance, and Paystack's notifications.
import { randomUUID } from 'node:crypto';
import { AppError } from './domain.js';

export async function walletRoutes({ req, path, body, wallet, paystack, platform, fleet, accounts, session, save, baseUrl, documents }) {
  if (!/^\/v1\/(wallet|admin\/wallets|admin\/identity)(\/|$)/.test(path)) return undefined;
  const route = `${req.method} ${path}`;
  const match = (pattern) => req.method === 'POST' && path.match(pattern);
  const online = () => {
    if (!paystack) throw new AppError(404, 'no_gateway', 'Online payment is not set up yet');
    return paystack;
  };
  let m;
  // Where each person's NIN slip is filed.
  const slip = (kind, id) => documents.latest(kind, id, kind === 'company' ? 'owner_id' : 'nin_slip');
  const nameOf = (kind, id) => (kind === 'company' ? fleet.companies.get(id)?.contactName : kind === 'driver' ? platform.drivers.get(id)?.name : accounts.byId(id)?.name) || 'Unnamed';

  // ---- finance desk ----
  if (path.startsWith('/v1/admin/')) {
    const who = session(req, 'admin');
    const note = (action, kind, id, detail = '', reason = '') => fleet.audit.push({ action, kind, id, reason, detail, at: platform.now(), by: who.name });
    // Large amounts need two people. The first approval moves nothing.
    const firstOfTwo = (entryId) => {
      const entry = wallet.entries.get(entryId);
      const [kind, id] = entry.owner.split(':');
      note(`gave the first approval of a ${entry.type === 'topup' ? 'top-up' : 'withdrawal'} for`, kind, id, `₦${Math.abs(entry.amountKobo) / 100}`);
      save();
      return { waiting: true };
    };
    if (route === 'GET /v1/admin/identity') {
      return wallet.identityRequests().map((r) => ({ ...r, account: nameOf(r.kind, r.id), document: slip(r.kind, r.id) }));
    }
    if ((m = match(/^\/v1\/admin\/identity\/(rider|driver|company)\/([\w-]+)$/))) {
      const [, kind, id] = m;
      const identity = wallet.decideIdentity(`${kind}:${id}`, body, who.name);
      note(`${identity.status.toLowerCase()} the identity of`, kind, id, identity.name, identity.reason);
      return { ok: true };
    }
    if ((m = match(/^\/v1\/admin\/wallets\/(rider|driver|company)\/([\w-]+)\/reset-pin$/))) {
      wallet.resetPin(m[1], m[2]);
      note('reset the wallet PIN of', m[1], m[2]);
      return { ok: true };
    }
    if (route === 'GET /v1/admin/wallets') {
      const board = wallet.board((kind, id) => {
        const company = kind === 'company' ? fleet.companies.get(id) : null;
        const account = kind === 'rider' ? accounts.byId(id) : accounts.forSubject(kind, id);
        const name = company ? (company.type === 'private_owner' ? `${company.contactName} (car owner)` : company.name)
          : kind === 'driver' ? platform.drivers.get(id)?.name : account?.name;
        return { name: name || 'Unnamed', phone: company?.phone ?? account?.phone ?? null, hasPin: wallet.hasPin(kind, id) };
      });
      return { ...board, gateway: paystack ? { test: paystack.test } : null };
    }
    if ((m = match(/^\/v1\/admin\/wallets\/entries\/([\w-]+)$/))) {
      const entry = wallet.decide(m[1], body, who);
      if (!entry) return firstOfTwo(m[1]);
      const [kind, id] = entry.owner.split(':');
      note(`${entry.status === 'REJECTED' ? 'rejected' : 'confirmed'} a ${{ topup: 'top-up', withdrawal: 'withdrawal', payment: 'payment' }[entry.type] ?? 'correction'} for`, kind, id, [entry.ref, entry.first && `first approved by ${entry.first.name}`].filter(Boolean).join(' · '));
      return { ok: true };
    }
    // Pays a withdrawal from our Paystack balance. Marked as sending first, so it cannot go twice.
    if ((m = match(/^\/v1\/admin\/wallets\/entries\/([\w-]+)\/(send|check|otp)$/))) {
      const [, entryId, action] = m;
      const gateway = online();
      const entry = action === 'send' ? wallet.beginTransfer(entryId, who) : wallet.transferOf(entryId);
      if (!entry) return firstOfTwo(entryId);
      const [kind, id] = entry.owner.split(':');
      save();
      let result;
      try {
        if (action === 'send') result = await gateway.transfer({ amountKobo: -entry.amountKobo, recipient: entry.recipient, reference: entry.transferRef });
        else if (action === 'otp') result = await gateway.finalize({ transferCode: entry.transferCode, otp: String(body.otp ?? '').trim().slice(0, 12) });
        else result = await gateway.checkTransfer(entry.transferRef);
      } catch (e) {
        // A definite refusal frees the request. Anything else stays "sending" until checked.
        if (e.refused && action !== 'otp') wallet.releaseTransfer(entry.transferRef);
        save();
        throw e;
      }
      const status = wallet.finishTransfer(entry.transferRef, result.status, { by: who.name, transferCode: result.transfer_code });
      note(action === 'check' ? 'checked a Paystack payout for' : 'sent a Paystack payout to', kind, id, `${entry.transferRef} · ${status}`);
      save();
      return { status, needsOtp: result.status === 'otp' };
    }
    if ((m = match(/^\/v1\/admin\/wallets\/(rider|driver|company)\/([\w-]+)\/(payment|adjust)$/))) {
      const [, kind, id, action] = m;
      const entry = action === 'payment' ? wallet.payment(kind, id, body, who) : wallet.adjust(kind, id, body, who);
      const second = entry.status === 'REVIEW';
      note(second ? (action === 'payment' ? 'asked for a second approval of a payment from' : 'asked for a second approval of a correction for') : action === 'payment' ? 'recorded a payment from' : 'adjusted the wallet of', kind, id, `₦${entry.amountKobo / 100}${entry.ref ? ` · ${entry.ref}` : ''}`, action === 'adjust' ? entry.note : '');
      return { ok: true, waiting: second };
    }
    throw new AppError(404, 'not_found', 'Not found');
  }

  // ---- the person's own wallet ----
  const who = session(req, 'rider', 'driver', 'company');
  // A rider with no phone sign-in cannot be paid back, so they hold no money.
  if (who.role === 'rider' && !accounts.byId(who.id)) throw new AppError(403, 'sign_in', 'Sign in with your phone number first');
  if (who.role === 'company' && !['owner', 'manager'].includes(who.staffRole)) throw new AppError(403, 'forbidden', 'Your role cannot see the wallet');
  const canMove = who.role !== 'company' || who.staffRole === 'owner';
  if (route === 'GET /v1/wallet') {
    return {
      ...wallet.statement(who.role, who.id), canMove, gateway: paystack ? { test: paystack.test } : null,
      identity: { ...wallet.identityOf(who.role, who.id), hasDocument: !!slip(who.role, who.id), documentType: who.role === 'company' ? 'owner_id' : 'nin_slip' },
      hasPin: wallet.hasPin(who.role, who.id), bank: wallet.bankOf(who.role, who.id, !!paystack),
    };
  }
  if (!canMove) throw new AppError(403, 'forbidden', 'Only the owner can move money');

  if (route === 'POST /v1/wallet/topup') {
    wallet.topUp(who.role, who.id, body);
    return { ok: true };
  }
  if (route === 'POST /v1/wallet/checkout') {
    const gateway = online();
    const email = String(body.email ?? '').trim().slice(0, 120);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AppError(400, 'bad_email', 'Enter an email address for your receipt');
    const reference = `jn-${randomUUID()}`;
    const channel = ['card', 'bank_transfer', 'ussd', 'bank'].includes(body.channel) ? body.channel : undefined;
    wallet.startCheckout(who.role, who.id, { amountKobo: body.amountKobo, reference });
    save();
    // Paystack sends the person back to the page they came from, with the reference added.
    const page = who.role === 'company' ? 'company' : who.role;
    const started = await gateway.start({ email, amountKobo: body.amountKobo, reference, callbackUrl: `${baseUrl}/${page}`, channel });
    if (!String(started.authorization_url).startsWith('https://')) throw new AppError(502, 'gateway', 'Paystack sent an unexpected reply');
    return { url: started.authorization_url, reference };
  }
  if (route === 'POST /v1/wallet/verify') {
    const reference = String(body.reference ?? '');
    const { amountKobo } = wallet.checkoutOf(who.role, who.id, reference); // only your own payment
    return { status: wallet.settleCheckout(reference, await online().verify(reference)), amountKobo, reference };
  }
  if (route === 'GET /v1/wallet/banks') return online().banks();
  if (route === 'POST /v1/wallet/identity') {
    if (!slip(who.role, who.id)) throw new AppError(409, 'no_document', 'Upload your NIN slip first');
    wallet.submitIdentity(who.role, who.id, body);
    return { ok: true };
  }
  if (route === 'POST /v1/wallet/pin') {
    wallet.createPin(who.role, who.id, body.pin);
    return { ok: true };
  }
  if (route === 'POST /v1/wallet/pin/change') {
    wallet.changePin(who.role, who.id, body.current, body.pin);
    return { ok: true };
  }
  // The bank says whose account it is. Nothing is saved until the person agrees.
  const resolve = async () => {
    const gateway = online();
    const accountNumber = String(body.accountNumber ?? '').trim();
    if (!/^\d{10}$/.test(accountNumber)) throw new AppError(400, 'bad_account', 'Account numbers have 10 digits');
    const bank = (await gateway.banks()).find((b) => b.code === String(body.bankCode));
    if (!bank) throw new AppError(400, 'bad_bank', 'Choose your bank');
    const { account_name: accountName } = await gateway.resolve(accountNumber, bank.code);
    wallet.checkAccountName(who.role, who.id, accountName);
    return { accountNumber, bank, accountName };
  };
  if (route === 'POST /v1/wallet/bank/resolve') return { accountName: (await resolve()).accountName };
  if (route === 'POST /v1/wallet/bank') {
    // Changing where money goes needs the PIN.
    wallet.confirmPin(who.role, who.id, body.pin);
    if (!paystack) {
      // Finance pays by hand and checks the name again at the bank.
      const accountName = String(body.accountName ?? '').trim().slice(0, 60);
      const bankName = String(body.bankName ?? '').trim().slice(0, 40);
      const accountNumber = String(body.accountNumber ?? '').trim();
      if (!bankName || !/^\d{10}$/.test(accountNumber)) throw new AppError(400, 'bad_account', 'Enter your bank and 10-digit account number');
      return wallet.saveBank(who.role, who.id, { accountName, bankName, last4: accountNumber.slice(-4), payTo: `${accountName} · ${bankName} ${accountNumber}` });
    }
    const { accountNumber, bank, accountName } = await resolve();
    const { recipient_code: recipient } = await paystack.recipient({ name: accountName, accountNumber, bankCode: bank.code });
    // Paystack keeps the account number. We keep its code and the last four digits.
    return wallet.saveBank(who.role, who.id, { recipient, accountName, bankName: bank.name, last4: accountNumber.slice(-4) });
  }
  if (route === 'POST /v1/wallet/withdraw') {
    wallet.withdraw(who.role, who.id, body, { gateway: !!paystack });
    return { ok: true };
  }
  if (route === 'POST /v1/wallet/cancel') {
    wallet.cancel(who.role, who.id, body.id);
    return { ok: true };
  }
  throw new AppError(404, 'not_found', 'Not found');
}

// Paystack tells us about payments and payouts here. The signature is checked, and the news is
// then confirmed with Paystack itself before any balance moves.
export async function paystackWebhook({ raw, signature, wallet, paystack, save }) {
  if (!paystack?.signed(raw, signature)) throw new AppError(401, 'bad_signature', 'Not from Paystack');
  const { event, data } = JSON.parse(raw);
  const reference = String(data?.reference ?? '');
  if (event === 'charge.success' && wallet.hasCheckout(reference)) {
    wallet.settleCheckout(reference, await paystack.verify(reference));
  } else if (/^transfer\.(success|failed|reversed)$/.test(event) && wallet.hasTransfer(reference)) {
    wallet.finishTransfer(reference, (await paystack.checkTransfer(reference)).status, { by: 'Paystack' });
  }
  save();
  return { ok: true };
}
