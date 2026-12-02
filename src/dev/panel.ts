import { explainStatus } from './describe.ts'

const STYLE = `
:root {
  --bg: #f5f6f8; --surface: #ffffff; --fg: #17202b; --muted: #5b6676; --line: #dde2ea;
  --accent: #2547c9; --ok: #1d7a4f; --ok-soft: #e2f3ea; --bad: #b3261e; --bad-soft: #fbe7e5;
  --warn: #8a5a00; --warn-soft: #fbf0d9; --code: #eef1f6;
  --mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  --sans: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #0f141b; --surface: #161d27; --fg: #e4e9f0; --muted: #98a3b3; --line: #273142;
    --accent: #8ea6ff; --ok: #5fcf97; --ok-soft: #14301f; --bad: #ff8a80; --bad-soft: #3a1b19;
    --warn: #f0c060; --warn-soft: #33290f; --code: #1b2330; color-scheme: dark;
  }
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--fg); font: 15px/1.5 var(--sans); }
main { max-width: 1040px; margin: 0 auto; padding: 24px 16px 64px; display: grid; gap: 20px; }
header { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
h1 { font-size: 20px; margin: 0; }
h2 { font-size: 15px; margin: 0 0 10px; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); }
.pill { font: 600 12px var(--mono); padding: 3px 10px; border-radius: 999px; }
.pill.serving { background: var(--ok-soft); color: var(--ok); }
.pill.down { background: var(--bad-soft); color: var(--bad); }
.pill.starting { background: var(--warn-soft); color: var(--warn); }
.muted { color: var(--muted); }
.card { background: var(--surface); border: 1px solid var(--line); border-radius: 10px; padding: 16px; }
.banner { background: var(--warn-soft); color: var(--warn); border-radius: 8px; padding: 10px 14px; }
table { width: 100%; border-collapse: collapse; }
td { padding: 9px 8px; border-top: 1px solid var(--line); vertical-align: top; }
tr:first-child td { border-top: 0; }
.method { font: 700 12px var(--mono); width: 64px; }
.path { font: 14px var(--mono); white-space: nowrap; }
.auth { font: 12px var(--mono); color: var(--muted); }
.table-wrap { overflow-x: auto; }
button { font: inherit; border: 1px solid var(--line); background: var(--surface); color: var(--fg); border-radius: 6px; padding: 4px 12px; cursor: pointer; }
button.primary { background: var(--accent); color: var(--surface); border-color: var(--accent); }
button:focus-visible, select:focus-visible, input:focus-visible, textarea:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.form { display: grid; gap: 10px; }
.row { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
label { font-size: 13px; color: var(--muted); display: grid; gap: 4px; }
select, input, textarea { font: 14px var(--mono); padding: 6px 8px; border: 1px solid var(--line); border-radius: 6px; background: var(--bg); color: var(--fg); }
textarea { width: 100%; min-height: 90px; }
pre { margin: 0; font: 13px/1.5 var(--mono); background: var(--code); border-radius: 6px; padding: 10px 12px; overflow-x: auto; white-space: pre-wrap; word-break: break-word; }
.answer { display: grid; gap: 8px; }
.status { font: 700 14px var(--mono); }
.status.good { color: var(--ok); }
.status.bad { color: var(--bad); }
.violation { display: grid; gap: 6px; padding: 12px 0; border-top: 1px solid var(--line); }
.violation:first-child { border-top: 0; padding-top: 0; }
.violation .file { font: 600 13px var(--mono); }
`

const SCRIPT = `
const explainStatus = ${explainStatus.toString()};
const USERS = {
  Ana: { 'x-user-id': 'ana' },
  Bob: { 'x-user-id': 'bob' },
  Admin: { 'x-user-id': 'admin', 'x-user-role': 'admin' },
  Nobody: {},
};
let report = null;
let lastJson = '';

function el(tag, attrs, children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (key === 'text') node.textContent = value;
    else if (key === 'class') node.className = value;
    else node.setAttribute(key, value);
  }
  for (const child of children || []) if (child) node.append(child);
  return node;
}

function statusLine(r) {
  if (r.status === 'serving') return ['serving', 'Serving · ' + r.routes.length + ' routes'];
  if (r.status === 'starting') return ['starting', 'Starting…'];
  return ['down', 'Not serving · ' + r.counts.errors + ' error' + (r.counts.errors === 1 ? '' : 's')];
}

function renderHeader(r) {
  const [kind, text] = statusLine(r);
  const header = document.getElementById('header');
  header.replaceChildren(
    el('h1', { text: 'owned dev' }),
    el('span', { class: 'pill ' + kind, text }),
    el('span', { class: 'muted', text: r.counts.warnings + ' warnings · ' + r.counts.unsafeCount + ' unsafe' }),
  );
  document.getElementById('banner').hidden = r.testUsers;
}

function renderViolations(r) {
  const box = document.getElementById('violations');
  const errors = r.violations.filter((v) => v.severity === 'error');
  box.hidden = errors.length === 0;
  const list = document.getElementById('violation-list');
  list.replaceChildren(...errors.map((v) => el('div', { class: 'violation' }, [
    el('span', { class: 'file', text: v.file + '  ·  rule ' + v.rule + ' ' + v.id }),
    el('span', { text: v.message }),
    el('pre', { text: v.fix }),
  ])));
}

function renderRoutes(r) {
  const rows = r.routes.map((route, index) => el('tr', {}, [
    el('td', { class: 'method', text: route.method }),
    el('td', { class: 'path', text: route.path }),
    el('td', { class: 'auth', text: route.auth || '?' }),
    el('td', { text: route.description }),
    el('td', {}, [route.errors === 0 ? el('button', { type: 'button', 'data-route': String(index), text: 'Try' }) : null]),
  ]));
  document.getElementById('routes').replaceChildren(...rows);
  for (const button of document.querySelectorAll('[data-route]')) {
    button.addEventListener('click', () => pickRoute(Number(button.getAttribute('data-route'))));
  }
  const select = document.getElementById('route');
  const previous = select.value;
  select.replaceChildren(...r.routes.map((route, index) => el('option', { value: String(index), text: route.method + ' ' + route.path })));
  if (previous !== '' && Number(previous) < r.routes.length) select.value = previous;
  renderInputs();
}

function currentRoute() {
  return report && report.routes[Number(document.getElementById('route').value)];
}

function renderInputs() {
  const route = currentRoute();
  const params = document.getElementById('params');
  params.replaceChildren(...(route ? route.input.params : []).map((name) => el('label', {}, [
    el('span', { text: ':' + name }),
    el('input', { 'data-param': name, value: '', placeholder: name }),
  ])));
  const body = document.getElementById('body');
  const hasBody = Boolean(route) && route.input.body.length > 0;
  body.closest('label').hidden = !hasBody;
  if (hasBody && body.getAttribute('data-for') !== route.method + route.path) {
    body.value = JSON.stringify(Object.fromEntries(route.input.body.map((name) => [name, ''])), null, 2);
    body.setAttribute('data-for', route.method + route.path);
  }
}

function pickRoute(index) {
  document.getElementById('route').value = String(index);
  renderInputs();
  document.getElementById('try').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function send() {
  const route = currentRoute();
  if (!route) return;
  let path = route.path;
  for (const input of document.querySelectorAll('[data-param]')) {
    path = path.replace(':' + input.getAttribute('data-param'), encodeURIComponent(input.value));
  }
  const headers = { ...USERS[document.getElementById('user').value] };
  const init = { method: route.method, headers };
  if (route.input.body.length > 0) {
    headers['content-type'] = 'application/json';
    init.body = document.getElementById('body').value;
  }
  const answer = document.getElementById('answer');
  answer.replaceChildren(el('span', { class: 'muted', text: 'Sending ' + route.method + ' ' + path + '…' }));
  try {
    const response = await fetch(path, init);
    const text = await response.text();
    let body = text;
    try { body = JSON.parse(text); } catch {}
    const good = response.status < 400;
    answer.replaceChildren(
      el('span', { class: 'status ' + (good ? 'good' : 'bad'), text: response.status + '  ' + route.method + ' ' + path }),
      el('span', { text: explainStatus(response.status, body, report.testUsers) }),
      el('pre', { text: typeof body === 'string' ? body : JSON.stringify(body, null, 2) }),
    );
  } catch (error) {
    answer.replaceChildren(el('span', { class: 'status bad', text: 'The request failed: ' + error.message }));
  }
}

async function refresh() {
  try {
    const response = await fetch('/_owned/report', { cache: 'no-store' });
    const json = await response.text();
    if (json === lastJson) return;
    lastJson = json;
    report = JSON.parse(json);
    renderHeader(report);
    renderViolations(report);
    renderRoutes(report);
  } catch {
    document.getElementById('header').replaceChildren(el('h1', { text: 'owned dev' }), el('span', { class: 'pill down', text: 'owned dev stopped' }));
  }
}

document.getElementById('route').addEventListener('change', renderInputs);
document.getElementById('send').addEventListener('click', send);
refresh();
setInterval(refresh, 1500);
`

export function renderPanel(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>owned dev</title>
<style>${STYLE}</style>
</head>
<body>
<main>
  <header id="header"><h1>owned dev</h1><span class="pill starting">Starting…</span></header>
  <div id="banner" class="banner" hidden>Test users (Ana, Bob, Admin) only work when owned dev runs with NODE_ENV=test: <code>NODE_ENV=test npx owned dev</code></div>
  <section id="violations" class="card" hidden>
    <h2>Fix these first</h2>
    <p class="muted">owned won't serve your API until these are fixed. Each one comes with the code to change.</p>
    <div id="violation-list"></div>
  </section>
  <section class="card">
    <h2>Your API</h2>
    <div class="table-wrap"><table><tbody id="routes"></tbody></table></div>
  </section>
  <section id="try" class="card">
    <h2>Try it</h2>
    <div class="form">
      <div class="row">
        <label>Send as
          <select id="user">
            <option>Ana</option>
            <option>Bob</option>
            <option>Admin</option>
            <option>Nobody</option>
          </select>
        </label>
        <label>Route
          <select id="route"></select>
        </label>
      </div>
      <div id="params" class="row"></div>
      <label>Body (JSON)
        <textarea id="body" spellcheck="false"></textarea>
      </label>
      <div class="row"><button id="send" type="button" class="primary">Send</button></div>
      <div id="answer" class="answer" aria-live="polite"></div>
    </div>
  </section>
</main>
<script>${SCRIPT}</script>
</body>
</html>
`
}
