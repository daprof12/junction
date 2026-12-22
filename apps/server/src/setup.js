// What is set up and what is still missing before real people use the platform.
// `about` says how this server was started. No key or secret is ever part of the answer.
export function checklist({ about, settings, staff, paystack, platform }) {
  const g = (key) => settings.get(key);
  const people = [...staff.members.values()].filter((m) => m.active).length;
  const line = (group, label, ok, yes, no, page = '') => ({ group, label, ok: !!ok, text: ok ? yes : no, page: ok ? '' : page });
  return [
    line('Connections', 'Sign-in codes by SMS', about.sms, 'Connected.', about.demo ? 'Codes are shown on screen, because this is the demo.' : 'No SMS provider, so nobody can sign in with a phone number.'),
    line('Connections', 'Card and online payments', paystack && !paystack.test, 'Paystack is live.', paystack ? 'Paystack is on with a test key. No real money moves.' : 'No Paystack key. People pay by bank transfer and finance confirms each one.', 'payments'),
    line('Connections', 'Calls between phones', about.relay, 'A call relay is set.', 'No call relay. Calls in the app fail on some mobile networks.'),
    line('Connections', 'Ask the assistant', about.assistant, 'Connected.', 'Not connected. People are pointed to our team instead.'),
    line('Server', 'Secure web address', about.secure, 'Set.', 'No https address yet. Notifications, location and installing need one.'),
    line('Server', 'Sign-ins last through a restart', about.sessionSecret, 'Yes.', 'SESSION_SECRET is not set, so everyone is signed out when the server restarts.'),
    line('Server', 'Own key for documents', about.documentKey, 'Set.', 'DOCUMENT_KEY is not set. The key sits beside the files it protects.'),
    line('Server', 'Fixed owner key', about.adminKey, 'Set.', 'ADMIN_KEY is not set, so the owner key changes at each start.'),
    line('Server', 'Records are kept', about.database, 'Saved to the database.', 'Records are only in memory and are lost when the server stops.'),
    line('Business', 'Support contact', g('supportPhone') || g('supportEmail'), 'Set.', 'Add a phone number or email.', 'general'),
    line('Business', 'Account people pay into', settings.wallet.payInto, 'Set.', 'Add our bank account.', 'payments'),
    line('Business', 'Two people for large amounts', g('secondPersonKobo'), 'On.', 'One person can move any amount alone.', 'payments'),
    line('Business', 'Police contact', g('policePhone'), 'Set.', 'Our team only has the emergency number.', 'safety'),
    line('Business', 'More than one person on the team', people > 1, `${people} people.`, 'Add your team, so SOS alerts are always watched.', 'team'),
    line('Business', 'Taking bookings', g('bookingsOn'), 'Yes.', 'New bookings are switched off.', 'trips'),
    line('Business', 'Map', platform.roads, 'Abuja, with real streets.', 'No map data. Distances are straight-line guesses.'),
  ];
}
