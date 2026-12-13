// Shared helpers. All text goes through textContent, never innerHTML.
export const $ = (id) => document.getElementById(id);

export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c != null && c !== false));
  return node;
}

export const naira = (kobo) => '₦' + (kobo / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 });

export async function api(path, { method = 'GET', body, token, headers = {} } = {}) {
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: { ...headers, ...(token && { authorization: `Bearer ${token}` }) },
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new Error('No connection. We will keep trying.');
  }
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error.message), { status: res.status });
  return data;
}

// Disables the button while the action runs and shows any error.
export function button(text, action, className = '') {
  const b = el('button', { type: 'button', textContent: text, className });
  b.onclick = async () => {
    b.disabled = true;
    $('error').textContent = '';
    try { await action(); } catch (e) { $('error').textContent = e.message; }
    b.disabled = false;
  };
  return b;
}

// Re-render only when the content changes, so inputs keep what the user typed.
let last = '';
export function render(key, build) {
  if (key === last) return false;
  last = key;
  $('view').replaceChildren(...build().filter(Boolean));
  return true;
}

export const card = (...children) => el('section', { className: 'card' }, ...children);
export const p = (text, className = '') => el('p', { textContent: text, className });
export const h2 = (text) => el('h2', { textContent: text });
export const row = (a, b) => el('div', { className: 'row' }, el('span', { textContent: a }), el('span', { textContent: b }));
