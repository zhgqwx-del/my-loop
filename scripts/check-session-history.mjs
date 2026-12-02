import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createContext, runInContext } from 'node:vm';

const entries = ['dist/index.html', 'MyLoop.html'];
const prototype = fileURLToPath(new URL('../prototype', import.meta.url));
const firstReply = '第一轮答复保留活动列表的现有筛选与排序。';
const secondReply = '第二轮答复核对空状态和分页场景。';
const { values } = parseArgs({
  options: { 'expect-known-bug': { type: 'boolean' } },
});

function attribute(tag, name) {
  return tag.match(new RegExp('(?:^|\\s)' + name + '="([^"]*)"'))?.[1];
}

function openingTags(html, tag) {
  return [...html.matchAll(new RegExp('<' + tag + '\\b[^>]*>', 'g'))].map(([opening]) => opening);
}

function blocks(html, tag) {
  const starts = [];
  const matches = [];
  for (const match of html.matchAll(new RegExp('</?' + tag + '\\b[^>]*>', 'g'))) {
    if (!match[0].startsWith('</')) {
      starts.push(match.index);
    } else if (starts.length) {
      matches.push(html.slice(starts.pop(), match.index + match[0].length));
    }
  }
  return matches.reverse();
}

function plainText(html) {
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function showsAttempt(html, number) {
  const attempt = new RegExp('(?:\\bRun\\s+' + number + '\\b|第\\s*' + number + '\\s*次)');
  return attempt.test(plainText(html));
}

function historySection(html) {
  return blocks(html, 'section').find((part) => (
    attribute(openingTags(part, 'section')[0], 'aria-label') === '历史尝试'
    || /^<section\b[^>]*>\s*<h[2-6][^>]*>历史尝试<\/h[2-6]>/.test(part)
  ));
}

function archivedAttempt(html, number) {
  const history = historySection(html);
  const expandable = blocks(history ?? html, 'details').find((part) => {
    const summary = part.match(/<summary\b[^>]*>([\s\S]*?)<\/summary>/)?.[1];
    return summary && showsAttempt(summary, number);
  });
  if (expandable) return expandable;
  return history && showsAttempt(history, number) ? history : '';
}

function loadPage(entry) {
  const listeners = { document: new Map(), app: new Map() };
  const fields = new Map();
  let html = '';
  const app = {
    addEventListener: (event, handler) => listeners.app.set(event, handler),
    querySelector: (selector) => fields.get(selector) ?? null,
    querySelectorAll: () => [],
    set innerHTML(markup) {
      fields.clear();
      html = markup;
    },
  };
  const modal = { addEventListener() {} };
  const elements = new Map([['#app', app], ['#modal', modal]]);
  const window = {
    document: {
      addEventListener: (event, handler) => listeners.document.set(event, handler),
      querySelector: (selector) => elements.get(selector) ?? null,
    },
    sessionStorage: { getItem: () => null, setItem() {} },
    matchMedia: () => ({ matches: false }),
    scrollTo() {},
    setTimeout: () => 0,
    clearTimeout() {},
    structuredClone,
    URL,
  };
  window.window = window;
  const context = createContext(window);
  const scripts = [...readFileSync(entry, 'utf8').matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  assert(scripts.length > 0, 'No prototype scripts were found.');
  for (const [, attributes, inline] of scripts) {
    const src = attribute(attributes, 'src');
    const filename = src ? resolve(dirname(entry), src) : entry;
    assert(filename.startsWith(prototype + sep), 'Prototype scripts must stay inside prototype/.');
    runInContext(src ? readFileSync(filename, 'utf8') : inline, context, { filename });
  }

  function button(action, value) {
    return openingTags(html, 'button').find((tag) =>
      attribute(tag, 'data-action') === action && attribute(tag, 'data-value') === value);
  }

  const enabled = (tag) => Boolean(tag) && !/\sdisabled(?:\s|>|=)/.test(tag);
  const replyField = () => openingTags(html, 'input')
    .find((tag) => attribute(tag, 'data-role') === 'session-reply');

  return {
    html: () => html,
    session() {
      const session = blocks(html, 'section').find((part) =>
        attribute(openingTags(part, 'section')[0], 'aria-label') === 'Agent 会话');
      assert(session, 'Missing the rendered single-repo Agent session.');
      return session;
    },
    selectDeveloper() {
      const role = blocks(html, 'select').find((part) =>
        attribute(openingTags(part, 'select')[0], 'data-role') === 'role-select');
      assert(role && openingTags(role, 'option').some((tag) => attribute(tag, 'value') === 'developer'),
        'The rendered role selector must offer developer.');
      listeners.app.get('change')({ target: { value: 'developer', dataset: { role: 'role-select' } } });
    },
    hasReplyField: () => Boolean(replyField()),
    canClick: (action, value) => enabled(button(action, value)),
    click(action, value) {
      const tag = button(action, value);
      assert(enabled(tag), 'Missing or disabled control: ' + action + '/' + (value ?? ''));
      const classes = (attribute(tag, 'class') ?? '').split(' ');
      const control = { dataset: { action, value }, classList: { contains: (name) => classes.includes(name) } };
      listeners.document.get('click')({ target: { closest: () => control } });
    },
    reply(text) {
      assert(enabled(replyField()), 'The rendered Agent reply field must be enabled.');
      fields.set('[data-role="session-reply"]', { value: text });
      this.click('session-send');
    },
  };
}

function activeSession(page) {
  const session = page.session();
  const history = historySection(session) || archivedAttempt(session, 1);
  return history ? session.replace(history, '') : session;
}

function check(entry) {
  const page = loadPage(entry);
  page.selectDeveloper();
  page.click('select-task', 'BUG-128');
  page.click('start-task');
  page.click('tab', 'session');
  assert(showsAttempt(activeSession(page), 1), 'The first attempt must be identifiable in the session.');
  page.click('session-question');
  page.reply(firstReply);
  assert(activeSession(page).includes(firstReply), 'The first reply must appear before cancelling.');

  page.click('session-question');
  assert(page.hasReplyField(), 'A follow-up question must be pending on the first attempt.');
  page.click('session-cancel');
  assert(!page.hasReplyField(), 'Cancelling must clear the old reply action.');
  assert(page.session().includes(firstReply), 'The first reply must still be readable immediately after cancelling.');
  page.click('start-task');
  assert(showsAttempt(activeSession(page), 2), 'Restarting must show a distinct second attempt.');
  assert(!page.hasReplyField(), 'The first attempt’s pending question must not carry into the second attempt.');
  assert(page.canClick('session-question') && page.canClick('finish-task'),
    'The second attempt must be able to ask a new question or proceed independently.');
  assert(!activeSession(page).includes(firstReply), 'The old reply must not appear as an event of the new attempt.');

  page.click('session-question');
  page.reply(secondReply);
  assert(activeSession(page).includes(secondReply), 'The second reply must appear in the new attempt.');

  let archive = archivedAttempt(page.session(), 1);
  if (!archive && page.canClick('tab', 'history')) {
    page.click('tab', 'history');
    archive = archivedAttempt(page.html(), 1);
  }
  if (values['expect-known-bug']) {
    assert(!archive.includes(firstReply), 'Expected the baseline to lose the first reply after restarting.');
  } else {
    assert(archive.includes(firstReply), 'The first attempt and its reply must be readable in session history.');
    assert(!archive.includes(secondReply), 'The second reply must remain separate from the first attempt.');
  }
}

for (const entry of entries) {
  try {
    check(resolve(prototype, entry));
    console.log(entry + (values['expect-known-bug']
      ? ' confirmed the known bug: restarting a single-repo task hid the first attempt and reply.'
      : ' retained the first attempt and reply while the second attempt proceeded independently.'));
  } catch (error) {
    console.error(entry + '\n' + error.message);
    process.exitCode = 1;
  }
}
