// The page where a passenger or driver chooses how each kind of alert sounds and feels.
import { button, el, menu, menuRow, modal, p } from '/common.js';
import { BUZZES, LEVELS, TONES, alertChoice, alertTypes, canSpeak, canVibrate, resetChoices, setChoice, tryAlert } from '/alert.js';
import { pushSwitch } from '/messaging.js';
import { checkbox, choices, field } from '/widgets.js';

const summary = (type) => {
  const { tone, level, buzz, voice } = alertChoice(type);
  return [tone === 'off' ? 'No sound' : `${TONES[tone]}, ${LEVELS[level].toLowerCase()}`, voice ? 'voice' : '',
    canVibrate() ? (buzz === 'off' ? 'no vibration' : `${BUZZES[buzz].toLowerCase()} vibration`) : ''].filter(Boolean).join(' · ');
};

function alertForm(type, changed) {
  const save = (change) => {
    setChoice(type, change);
    changed();
    tryAlert(type); // so they hear what they picked
  };
  const pick = (id, label, name, list) => {
    const input = choices(Object.entries(list));
    input.value = alertChoice(type)[name];
    input.onchange = () => save({ [name]: input.value });
    return field(`alert-${id}`, label, input);
  };
  return [
    ...pick('tone', 'Sound', 'tone', TONES),
    ...pick('level', 'Loudness', 'level', LEVELS),
    ...(canVibrate() ? pick('buzz', 'Vibration', 'buzz', BUZZES) : [p('This browser cannot make the phone vibrate.', 'muted')]),
    type === 'ride' && canSpeak() ? checkbox('Say “You have a new ride”', alertChoice(type).voice, (voice) => save({ voice })).node : null,
    button('Play it', () => tryAlert(type), 'primary'),
    type === 'ride' ? p('Loud is as loud as your phone’s media volume allows. Turn that up before you go online.', 'muted') : null,
  ];
}

export function openSounds(token) {
  const title = 'Sounds and vibration';
  const sheet = modal(title, undefined, { autofocus: false });
  const draw = () => sheet.show(title,
    menu('', ...Object.entries(alertTypes()).map(([type, { label }]) => {
      const node = menuRow({ icon: { ride: 'car', message: 'chat', call: 'phone', trip: 'flag', news: 'bell' }[type], label, hint: summary(type),
        onclick: () => sheet.push(label, ...alertForm(type, () => { node.querySelector('.muted').textContent = summary(type); })) });
      return node;
    })),
    button('Back to the usual sounds', () => { resetChoices(); draw(); }, 'link'),
    el('h3', { textContent: 'When Junction is closed' }),
    p('Your phone plays its own notification sound. An alert set to “Off” here stays silent.', 'muted'),
    pushSwitch(token));
  draw();
}

export const soundsMenu = (token) => menu('Alerts', menuRow({ icon: 'bell', label: 'Sounds and vibration', hint: 'Choose how each alert sounds', onclick: () => openSounds(token) }));
