// Saves the development chat into docs/development-chat, one page for each chat.
// Run with: npm run chat
//
// It reads the records Claude Code keeps on this computer for this folder and writes only what was
// said: the messages and the replies. Commands, file contents and tool results are left out, and so
// are desk keys, email addresses and local folder names. A page whose record is gone is kept.
import { execFileSync } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';

const root = resolve(import.meta.dirname, '..');
const from = process.argv[2] ?? join(homedir(), '.claude', 'projects', root.replace(/[^A-Za-z0-9]/g, '-'));
const out = join(root, 'docs', 'development-chat');
const ZONE = { timeZone: 'Africa/Lagos' };
const dayOf = (t) => new Date(t).toLocaleDateString('en-GB', { ...ZONE, day: 'numeric', month: 'long', year: 'numeric' });
const timeOf = (t) => new Date(t).toLocaleTimeString('en-GB', { ...ZONE, hour: '2-digit', minute: '2-digit' });
const isoDay = (t) => new Date(t).toLocaleDateString('en-CA', ZONE);

// What the person typed. A part of the page they pointed at and pasted text are shown as such.
function typed(text) {
  const plain = text
    .replace(/<launch-selected-element>([\s\S]*?)<\/launch-selected-element>/g, (_, x) => {
      const shown = x.match(/<text>"?([\s\S]*?)"?<\/text>/)?.[1].replaceAll('\\n', ' · ').slice(0, 160);
      return `\n[Selected on the page: ${shown || x.match(/aria-label="([^"]*)"/)?.[1] || 'an element'}]\n`;
    })
    .replace(/<\/?pasted_content[^>]*>/g, '\n')
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '')
    .replaceAll('<', '&lt;').trim().replace(/\n{3,}/g, '\n\n');
  return plain.split('\n').map((line) => `> ${line}`.trimEnd()).join('\n');
}

// A reply keeps its formatting. Headings become bold so the page keeps its own, and links start from this folder.
function replied(text) {
  let code = false;
  return text.trim().split('\n').map((line) => {
    if (/^\s*```/.test(line)) code = !code;
    if (code) return line;
    return line.replace(/^#{1,6}\s+(.*)$/, '**$1**').replace(/\]\((?!https?:|#|\.\.|[A-Za-z]:|mailto:)([^)\s]+)\)/g, '](../../$1)');
  }).join('\n');
}

const textOf = (content) => (typeof content === 'string' ? content : (content ?? []).map((x) => (x.type === 'text' ? x.text : x.type === 'image' ? '[Picture attached]' : '')).join('\n'));

async function read(file) {
  const said = [];
  const keys = new Set();
  const questions = new Map();
  let title = '';
  for await (const line of createInterface({ input: createReadStream(file) })) {
    for (const [, key] of line.matchAll(/Admin key for this run: ([\w-]{8,})/g)) keys.add(key);
    if (!/"type":"(user|assistant|attachment|custom-title)"/.test(line)) continue;
    let x;
    try { x = JSON.parse(line); } catch { continue; } // the last line may still be being written
    if (x.type === 'custom-title') title = x.customTitle ?? title;
    if (x.isSidechain) continue;
    const add = (who, text) => { if (text.trim()) said.push({ who, at: x.timestamp, text }); };
    if (x.type === 'user' && x.origin?.kind === 'human' && !x.isMeta) add('you', typed(textOf(x.message.content)));
    // Sent while a reply was still being written.
    if (x.type === 'attachment' && x.attachment?.type === 'queued_command') {
      const text = textOf(x.attachment.prompt);
      if (!/^\s*<(agent-message|task-notification)/.test(text)) add('you', typed(text));
    }
    if (x.type === 'user' && Array.isArray(x.message?.content)) {
      for (const part of x.message.content) {
        const asked = part.type === 'tool_result' && questions.get(part.tool_use_id);
        if (asked) add('you', typed(textOf(part.content).match(/"="([\s\S]*?)"(?=[.,\s]|$)/)?.[1] ?? textOf(part.content)));
      }
    }
    if (x.type === 'assistant') {
      for (const part of x.message.content ?? []) {
        if (part.type === 'text') add('claude', replied(part.text));
        if (part.type === 'tool_use' && part.name === 'AskUserQuestion') {
          questions.set(part.id, true);
          add('claude', part.input.questions.map((q) => `${q.question}\n\n${q.options.map((o) => `- **${o.label}**: ${o.description}`).join('\n')}`).join('\n\n'));
        }
      }
    }
  }
  return { said, keys, title };
}

// names: the account name git uses here.
const clean = (text, keys, names) => {
  let safe = text.replace(/[\w.+-]+@(?!anthropic\.com)[\w-]+\.\w+(?:\.\w+)*/g, '[email removed]');
  for (const name of names) safe = safe.replaceAll(name, '[name removed]');
  for (const key of keys) safe = safe.replaceAll(key, '[key removed]');
  return safe
    // Anything in code marks that looks made by a machine and follows the word key, token or secret.
    .replace(/((?:key|token|secret|password)[^\n`]{0,60}`)((?=[\w-]*[A-Z])(?=[\w-]*[a-z])(?=[\w-]*\d)[\w-]{10,})(?=`)/gi, (all, before, value) => (/[A-Z]/.test(value) && /[a-z]/.test(value) && /\d/.test(value) ? `${before}[key removed]` : all))
    .replace(/\b(sk_live|sk_test|sk-ant|ghp|pk_live)[\w-]{8,}/g, '[key removed]')
    .replace(/[A-Za-z]:[\\/]+Users[\\/]+[^\\/\s`)"']+/g, '~');
};

if (!existsSync(from)) {
  console.error(`No chat records for this folder in ${from}`);
  process.exit(1);
}
mkdirSync(out, { recursive: true });
const allKeys = new Set();
const names = new Set();
try { names.add(execFileSync('git', ['config', 'user.name'], { cwd: root, encoding: 'utf8' }).trim()); } catch { /* no name is set */ }
names.delete('');
const chats = [];
for (const name of readdirSync(from).filter((x) => x.endsWith('.jsonl'))) {
  const chat = await read(join(from, name));
  for (const key of chat.keys) allKeys.add(key);
  if (chat.said.some((x) => x.who === 'you')) chats.push({ ...chat, id: name.slice(0, 8) });
}
for (const { said, title, id } of chats) {
  const [first, last] = [said[0], said.at(-1)];
  const lines = [`# ${title || 'Development chat'}`, '', `${dayOf(first.at)} to ${dayOf(last.at)} · ${said.filter((x) => x.who === 'you').length} messages. Times are Nigerian.`];
  let day = '';
  let who = '';
  for (const x of said) {
    if (dayOf(x.at) !== day) {
      day = dayOf(x.at);
      who = '';
      lines.push('', `## ${day}`);
    }
    if (x.who === 'you') lines.push('', `### You, ${timeOf(x.at)}`);
    else if (who !== 'claude') lines.push('', `**Claude, ${timeOf(x.at)}**`);
    lines.push('', x.text);
    who = x.who;
  }
  // The name ends in the chat's own number, so saving again replaces the same page.
  const file = join(out, `${isoDay(first.at)}-${id}.md`);
  writeFileSync(file, `${clean(lines.join('\n'), allKeys, names)}\n`);
  console.log(`Saved ${said.length} messages and replies to ${file.slice(root.length + 1)}`);
}
const pages = readdirSync(out).filter((x) => x.endsWith('.md') && x !== 'README.md').sort();
writeFileSync(join(out, 'README.md'), `# Development chat

How Junction was built, in the words used at the time: every message and every reply, one page for each chat. Commands and file contents are left out. Keys, email addresses and local folder names are removed.

${pages.map((x) => {
    const [title, , about] = readFileSync(join(out, x), 'utf8').split('\n');
    return `- [${title.slice(2)}](${x}): ${about}`;
  }).join('\n')}

To add new chats and bring these pages up to date, run \`npm run chat\` on the computer where the chats took place.
`);
