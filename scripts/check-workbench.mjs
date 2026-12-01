import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createContext, runInContext } from 'node:vm';

const entryPoints = ['dist/index.html', 'MyLoop.html'];
const query = '分页空白';
const issueId = 'BUG-128';
const { values } = parseArgs({
  options: { 'expect-known-bug': { type: 'boolean' } },
});
const prototype = fileURLToPath(new URL('../prototype/', import.meta.url));

function attribute(tag, name) {
  return tag.match(new RegExp('\\b' + name + '="([^"]*)"'))?.[1];
}

function openingTags(html, tagName) {
  return [...html.matchAll(new RegExp('<' + tagName + '\\b[^>]*>', 'g'))].map(([tag]) => tag);
}

function loadPage(entry) {
  const queue = { innerHTML: '' };
  const listeners = { document: new Map(), root: new Map() };
  let appHtml = '';
  const root = {
    addEventListener: (event, handler) => listeners.root.set(event, handler),
    querySelector: () => null,
    querySelectorAll: () => [],
    set innerHTML(html) {
      appHtml = html;
      queue.innerHTML = html.match(/id="queue-list">([\s\S]*?)<\/div><\/section>/)?.[1] ?? '';
    },
  };
  const modal = { addEventListener() {} };
  const elements = new Map([['#app', root], ['#modal', modal], ['#queue-list', queue]]);
  const sandbox = {
    document: {
      addEventListener: (event, handler) => listeners.document.set(event, handler),
      querySelector: selector => elements.get(selector) ?? null,
    },
    sessionStorage: { getItem: () => null, setItem() {} },
    matchMedia: () => ({ matches: false }),
    scrollTo() {},
    structuredClone,
    URL,
  };
  sandbox.window = sandbox;
  const context = createContext(sandbox);
  const scriptTags = [...readFileSync(entry, 'utf8').matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  assert(scriptTags.length, 'No prototype scripts were found.');
  for (const [, attributes, inline] of scriptTags) {
    const src = attribute(attributes, 'src');
    const filename = src ? join(dirname(entry), src) : entry;
    runInContext(src ? readFileSync(filename, 'utf8') : inline, context, { filename });
  }

  const filters = () => appHtml.match(/class="queue-filters"[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? '';
  const searchInput = () => openingTags(appHtml, 'input').find(tag => attribute(tag, 'data-role') === 'task-search');
  const queueIds = () => openingTags(queue.innerHTML, 'button')
    .filter(tag => attribute(tag, 'data-action') === 'select-task')
    .map(tag => attribute(tag, 'data-value'));

  return {
    queueIds,
    click(action, value) {
      const controls = action === 'filter' ? filters() : queue.innerHTML;
      const tag = openingTags(controls, 'button').find(button =>
        attribute(button, 'data-action') === action && attribute(button, 'data-value') === value);
      assert(tag, 'Missing rendered control for ' + action + '/' + value);
      assert(!/\sdisabled(?:\s|>|=)/.test(tag), 'Rendered control is disabled: ' + action + '/' + value);
      const classes = (attribute(tag, 'class') ?? '').split(' ');
      const control = {
        dataset: { action, value },
        classList: { contains: name => classes.includes(name) },
      };
      listeners.document.get('click')({ target: { closest: () => control } });
    },
    search(value) {
      assert(searchInput(), 'Search input is missing.');
      listeners.root.get('input')({ target: { value, dataset: { role: 'task-search' } } });
    },
    result() {
      const activeFilter = openingTags(filters(), 'button').find(tag => attribute(tag, 'aria-pressed') === 'true');
      const taskDetail = appHtml.match(/class="task-crumb"><code>([^<]+)<\/code>/)?.[1];
      return {
        selected: taskDetail,
        filter: attribute(activeFilter ?? '', 'data-value'),
        search: attribute(searchInput() ?? '', 'value'),
        queue: queueIds(),
      };
    },
  };
}

function checkExplicitClear(page) {
  const initialQueue = page.queueIds();
  page.click('filter', 'active');
  page.search('不存在的任务名称');
  assert.deepEqual(page.queueIds(), [], 'Expected the queue to have no matches.');
  page.click('clear-filter');
  const result = page.result();
  assert.equal(result.filter, 'all');
  assert.equal(result.search, '');
  assert.deepEqual(result.queue, initialQueue, 'Explicit clearing should restore the full queue.');
}

function checkSwitchingResults(page) {
  const search = 'event-web-sample';
  const matches = [issueId, 'REG-017'];
  page.search(search);
  assert.deepEqual(page.queueIds(), matches, 'Expected two matching tasks in the demo queue.');
  for (const selected of matches) {
    page.click('select-task', selected);
    assert.deepEqual(page.result(), { selected, filter: 'all', search, queue: matches },
      'Switching tasks should retain their shared search results.');
  }
}

for (const entry of entryPoints) {
  try {
    const filename = join(prototype, entry);
    checkExplicitClear(loadPage(filename));
    const page = loadPage(filename);
    page.click('filter', 'active');
    page.search(query);
    assert.deepEqual(page.queueIds(), [issueId], 'Search did not narrow the active queue to BUG-128.');
    page.click('select-task', issueId);

    const result = page.result();
    assert.equal(result.selected, issueId, 'BUG-128 detail did not open.');
    if (values['expect-known-bug']) {
      assert.equal(result.filter, 'all', 'Expected the baseline to clear the active filter.');
      assert.equal(result.search, '', 'Expected the baseline to clear the search query.');
      assert(result.queue.includes(issueId) && result.queue.some(id => id !== issueId), 'Expected the baseline to expand the queue.');
      console.log(entry + ' confirmed the known bug: the filter and search reset when opening ' + issueId + '.');
    } else {
      assert.deepEqual(result, { selected: issueId, filter: 'active', search: query, queue: [issueId] },
        'Opening BUG-128 should retain the active filter, search query and result list.');
      checkSwitchingResults(loadPage(filename));
      console.log(entry + ' retained the active filter, search query and result list.');
    }
  } catch (error) {
    console.error(entry + '\n' + error.message);
    process.exitCode = 1;
  }
}
