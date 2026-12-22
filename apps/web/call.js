// Call the other person on your ride: inside the app (sound goes over the internet)
// or with the ordinary phone. One per ride; the screen for a ringing call sits above everything.
import { $, api, button, el } from '/common.js';
import { icon } from '/icons.js';
import { ringFor, stopRing } from '/alert.js';

const fail = (e) => ($('error').textContent = e.message);

// `who` is how to name the other person: 'your driver', or a passenger's name.
export function callKit(token, orderId, who) {
  const path = `/v1/orders/${orderId}/call`;
  const post = (suffix, body) => api(path + suffix, { method: 'POST', token, body });
  const phone = el('a', { className: 'action', hidden: true }, icon('phone'), 'Phone call');
  const inApp = el('button', { type: 'button', className: 'action primary' }, icon('inApp'), 'Call in app');
  const node = el('div', { className: 'callrow' }, inApp, phone);

  let data = null;
  let call = null; // { id, peer, stream, since }
  let screen = null;
  let shown = '';
  let busy = false;
  let dismissed = '';
  let stopped = false;
  let rang = false; // several passengers may each have a line, so only the one ringing may stop the sound

  const quiet = () => {
    if (rang) stopRing('call');
    rang = false;
  };

  function close() {
    quiet();
    call?.stream.getTracks().forEach((t) => t.stop());
    call?.peer.close();
    call = null;
    screen?.remove();
    screen = null;
    shown = '';
  }

  const hangUp = async (id) => {
    close();
    dismissed = id;
    if (id) await post('/end', { callId: id }).catch(() => {});
  };

  function overlay(key, title, ...actions) {
    if (shown === key) return;
    shown = key;
    const audio = screen?.querySelector('audio') ?? el('audio', { autoplay: true });
    screen?.remove();
    screen = el('div', { className: 'callscreen', role: 'dialog', ariaLabel: title },
      el('div', { className: 'callbox' }, el('strong', { textContent: title }), el('span', { className: 'muted', id: 'calltime' }), el('div', { className: 'callrow' }, ...actions), audio));
    document.body.append(screen);
  }

  const action = (text, onclick, kind = '') => el('button', { type: 'button', className: `action ${kind}`, textContent: text, onclick: () => onclick().catch(fail) });
  const mute = () => {
    const b = action('Mute', async () => {
      const track = call.stream.getAudioTracks()[0];
      track.enabled = !track.enabled;
      b.textContent = track.enabled ? 'Mute' : 'Unmute';
    });
    return b;
  };

  // Microphone, connection, and the other side's voice.
  async function open() {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser cannot make calls. Use the phone call.');
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      throw new Error('Allow the microphone to call in the app, or use the phone call.');
    }
    const peer = new RTCPeerConnection({ iceServers: data?.iceServers ?? [] });
    stream.getTracks().forEach((t) => peer.addTrack(t, stream));
    peer.ontrack = (e) => {
      const audio = screen?.querySelector('audio');
      if (audio) audio.srcObject = e.streams[0];
    };
    peer.onconnectionstatechange = () => {
      if (peer.connectionState !== 'failed') return;
      fail(new Error('The call dropped. Try again, or use the phone call.'));
      hangUp(call?.id);
    };
    return { peer, stream };
  }

  // Wait for the connection details to be complete, so they can be sent in one piece.
  const gathered = (peer) => new Promise((done) => {
    if (peer.iceGatheringState === 'complete') return done();
    peer.addEventListener('icegatheringstatechange', () => peer.iceGatheringState === 'complete' && done());
    setTimeout(done, 2000);
  });

  async function start() {
    if (call) return;
    call = { id: null, ...(await open()) };
    try {
      overlay('calling', `Calling ${who}…`, action('Hang up', () => hangUp(call?.id), 'danger'));
      await call.peer.setLocalDescription(await call.peer.createOffer());
      await gathered(call.peer);
      if (!call) return;
      call.id = (await post('', { offer: call.peer.localDescription.sdp })).id;
    } catch (e) {
      close();
      throw e;
    }
  }

  async function answer(incoming) {
    quiet();
    call = { id: incoming.id, ...(await open()) };
    overlay(`active:${incoming.id}`, `On a call with ${who}`, mute(), action('Hang up', () => hangUp(incoming.id), 'danger'));
    try {
      await call.peer.setRemoteDescription({ type: 'offer', sdp: incoming.offer });
      await call.peer.setLocalDescription(await call.peer.createAnswer());
      await gathered(call.peer);
      await post('/answer', { callId: incoming.id, answer: call.peer.localDescription.sdp });
      call.since = Date.now();
    } catch (e) {
      await hangUp(incoming.id);
      throw e;
    }
  }

  inApp.onclick = () => start().catch(fail);

  async function update() {
    if (busy || stopped) return;
    busy = true;
    try {
      data = await api(path, { token });
      if (stopped) return;
      const number = data.contact.phone;
      phone.hidden = !number;
      if (number) phone.href = `tel:${number}`;
      if (call) {
        // The other side hung up, or nobody answered in time.
        if (call.id && data.id !== call.id) return close();
        if (data.mine && data.answer && !call.peer.currentRemoteDescription) {
          await call.peer.setRemoteDescription({ type: 'answer', sdp: data.answer });
          call.since = Date.now();
          overlay(`active:${call.id}`, `On a call with ${who}`, mute(), action('Hang up', () => hangUp(call?.id), 'danger'));
        }
        const clock = screen?.querySelector('#calltime');
        if (clock && call.since) {
          const s = Math.floor((Date.now() - call.since) / 1000);
          clock.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
        }
      } else if (data.state === 'RINGING' && !data.mine && data.id !== dismissed) {
        const incoming = data;
        rang = true;
        ringFor('call', incoming.id);
        overlay(`ringing:${incoming.id}`, `${who[0].toUpperCase()}${who.slice(1)} is calling`,
          action('Answer', () => answer(incoming), 'primary'), action('Decline', () => hangUp(incoming.id), 'danger'));
      } else if (screen) close();
    } catch {
      // The ride screen already reports connection problems.
    } finally {
      busy = false;
    }
  }

  return {
    node,
    add: (extra) => node.append(extra),
    update,
    stop() {
      stopped = true;
      if (call) hangUp(call.id);
      else close();
    },
  };
}
