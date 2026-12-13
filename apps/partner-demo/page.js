const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(Boolean));
  return node;
};
let s = null;
let jobKey = '';
let filled = false;

async function act(body) {
  const res = await fetch('/action', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) $('problem').textContent = (await res.json()).error;
  else $('problem').textContent = '';
  await refresh();
}

const button = (text, body) => el('button', { type: 'button', textContent: text, onclick: () => act(typeof body === 'function' ? body() : body) });
const naira = (kobo) => `₦${(kobo / 100).toLocaleString('en-NG')}`;
const trip = (o) => `${o.pickup.label} → ${o.dropoff.label} · ${naira(o.fareKobo)}`;

function jobs() {
  const offers = Object.values(s.offers).filter((o) => o.until > s.now).map((o) => el('section', {}, el('h2', { textContent: 'New Junction request' }),
    el('p', { textContent: trip(o.order) }), el('p', { className: 'warn', id: `left-${o.orderId}` }),
    button('Accept', { do: 'accept', orderId: o.orderId }), button('Decline', { do: 'decline', orderId: o.orderId })));
  const active = Object.values(s.jobs).map((j) => {
    const pin = el('input', { id: `pin-${j.orderId}`, maxLength: 4, inputMode: 'numeric', placeholder: 'Passenger’s 4-digit PIN' });
    const code = el('input', { maxLength: 4, inputMode: 'numeric', placeholder: 'Delivery code' });
    return el('section', {}, el('h2', { textContent: 'Junction job' }), el('p', { textContent: trip(j.order) }),
      j.type === 'accepted' ? button('I have arrived', { do: 'arrived', orderId: j.orderId }) : null,
      j.type === 'arrived' ? pin : null,
      j.type === 'arrived' ? button('Start trip', () => ({ do: 'start', orderId: j.orderId, pin: pin.value })) : null,
      j.type === 'started' && j.order.mode === 'delivery' ? code : null,
      j.type === 'started' ? button('Complete trip', () => ({ do: 'complete', orderId: j.orderId, pin: code.value })) : null,
      j.type !== 'started' ? button('Cancel job', { do: 'cancel', orderId: j.orderId }) : null);
  });
  return [...offers, ...active];
}

async function refresh() {
  s = await (await fetch('/state')).json();
  if (!filled) {
    filled = true;
    for (const id of ['at', 'from', 'to']) $(id).replaceChildren(...s.places.map((p) => el('option', { value: p.id, textContent: p.label })));
    $('at').value = s.at;
    $('from').value = 'wuse2';
    $('to').value = 'maitama';
    $('online').onclick = () => act({ do: 'online', value: !s.online, at: $('at').value });
    $('at').onchange = () => act({ do: 'online', value: s.online, at: $('at').value });
    $('elsewhere').onclick = () => act({ do: 'elsewhere', value: !s.elsewhere });
    $('order').onclick = () => act({ do: 'order', from: $('from').value, to: $('to').value });
  }
  if (s.problem) $('problem').textContent = s.problem;
  $('driver').textContent = `${s.driver.name} · ${s.driver.plate} · ${!s.verified ? 'waiting for Junction to approve (Operations → Queue)' : s.elsewhere ? 'busy with a TestRide trip' : s.online ? 'online' : 'offline'}`;
  $('online').textContent = s.online ? 'Go offline' : 'Go online';
  $('elsewhere').textContent = s.elsewhere ? 'Our own trip is finished' : 'Driver took a TestRide trip (mark busy)';
  // Rebuild only when something changes, so a typed PIN stays.
  const key = JSON.stringify([s.jobs, Object.values(s.offers).filter((o) => o.until > s.now).map((o) => o.orderId)]);
  if (key !== jobKey) {
    jobKey = key;
    $('jobs').replaceChildren(...jobs());
  }
  for (const o of Object.values(s.offers)) {
    const left = $(`left-${o.orderId}`);
    if (left) left.textContent = `${Math.max(0, Math.round((o.until - s.now) / 1000))} seconds to answer`;
  }
  $('sent').replaceChildren(...Object.values(s.sent).slice(-3).reverse().map((x) => el('p', {
    textContent: `${x.partnerRef}: ${(x.order?.state ?? 'SEARCHING').replaceAll('_', ' ').toLowerCase()}${x.order?.driver ? ` · ${x.order.driver.name} ${x.order.driver.plate}` : ''}${x.order?.pin ? ` · tell our customer PIN ${x.order.pin}` : ''}`,
  })));
  $('hooks').textContent = `${s.hooks} signed messages received from Junction`;
  $('log').textContent = s.log.join('\n');
}

async function loop() {
  await refresh().catch(() => ($('problem').textContent = 'The TestRide app has stopped'));
  setTimeout(loop, 1000);
}
loop();
