import { readFileSync, writeFileSync } from 'node:fs';

const dist = new URL('../prototype/dist/', import.meta.url);
const standalone = new URL('../prototype/MyLoop.html', import.meta.url);
const read = name => readFileSync(new URL(name, dist), 'utf8');

const styleTag = /^  <link rel="stylesheet" href="([\w.-]+)">\n/gm;
const scriptTag = /^  <script defer src="([\w.-]+)"><\/script>\n/gm;
const index = read('index.html');
const styles = [...index.matchAll(styleTag)].map(([, name]) => read(name));
const scripts = [...index.matchAll(scriptTag)].map(([, name]) => read(name));

const html = index
  .replace(styleTag, '')
  .replace(scriptTag, '')
  .replace('</head>', () => `  <style>\n${styles.join('')}</style>\n</head>`)
  .replace('</body>', () => scripts.map(code => `<script>\n${code}</script>\n`).join('') + '</body>');

if (process.argv.includes('--check')) {
  if (readFileSync(standalone, 'utf8') !== html) {
    console.error('单文件原型与 dist 不一致。请运行 node scripts/build-prototype.mjs。');
    process.exitCode = 1;
  }
} else {
  writeFileSync(standalone, html);
}
