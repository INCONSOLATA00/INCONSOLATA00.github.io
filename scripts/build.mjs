// Builds the page into _site. No packages: only what Node ships with.
// Real run:  GITHUB_TOKEN is the temporary pass GitHub makes for the job.
// Preview:   node scripts/build.mjs --sample sample.json
import { readFileSync, writeFileSync, mkdirSync, rmSync, readdirSync, copyFileSync, appendFileSync } from 'node:fs';
import { checkImage, checkText, ALLOWED_FILES } from './check.mjs';

const cfg = JSON.parse(readFileSync('config.json', 'utf8'));
const LOGIN = cfg.login;
if (!/^[A-Za-z0-9-]{1,39}$/.test(LOGIN)) throw new Error('Bad login in config.json');

// Everything asked of GitHub. Private repository names are never requested.
const QUERY = `query($login: String!) {
  user(login: $login) {
    repositories(first: 100, privacy: PUBLIC, ownerAffiliations: OWNER, isFork: false, orderBy: {field: PUSHED_AT, direction: DESC}) {
      nodes { name isPrivate isArchived description pushedAt primaryLanguage { name } }
    }
  }
}`;

// The activity graph comes from the public calendar GitHub shows every visitor, read without any key.
// It counts private work when "Private contributions" is on; the job's own token would leave that out.
// GitHub doesn't promise this page's format, so if anything looks off the graph is skipped, never guessed.
export function readCalendar(html) {
  const attr = (tag, name) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];
  const total = Number(html.match(/<h2[^>]*>\s*([\d,]+)\s+contributions?\s+in the last year/)?.[1].replace(/,/g, ''));
  const counts = new Map();
  for (const m of html.matchAll(/(<tool-tip\b[^>]*>)\s*(No|[\d,]+) contributions? on /g)) {
    counts.set(attr(m[1], 'for'), m[2] === 'No' ? 0 : Number(m[2].replace(/,/g, '')));
  }
  const days = [];
  for (const [tag] of html.matchAll(/<td\b[^>]*\sdata-date="[^"]*"[^>]*>/g)) {
    const date = attr(tag, 'data-date'), week = Number(attr(tag, 'data-ix')), level = Number(attr(tag, 'data-level')), count = counts.get(attr(tag, 'id'));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isInteger(week) || !(level >= 0 && level <= 4) || count === undefined) return null;
    days.push({ date, week, level, count });
  }
  days.sort((a, b) => a.date.localeCompare(b.date));
  const sum = days.reduce((n, d) => n + d.count, 0);
  return days.length >= 360 && days.length <= 380 && sum === total ? { total, days } : null;
}

async function loadCalendar() {
  try {
    const r = await fetch(`https://github.com/users/${LOGIN}/contributions`, { headers: { 'user-agent': LOGIN } });
    if (!r.ok) throw new Error(`status ${r.status}`);
    return await r.text();
  } catch (e) {
    console.log(`::warning title=Activity graph::Could not read the public calendar (${String(e.message).replace(/[\r\n%]/g, ' ')})`);
    return '';
  }
}

async function load() {
  const i = process.argv.indexOf('--sample');
  if (i > 0) return JSON.parse(readFileSync(process.argv[i + 1], 'utf8'));
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error('No GITHUB_TOKEN. This runs on GitHub; use --sample to preview.');
  const r = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'user-agent': LOGIN },
    body: JSON.stringify({ query: QUERY, variables: { login: LOGIN } }),
  });
  const j = await r.json();
  if (j.errors) console.log('GitHub reported:', j.errors.map((e) => e.message).join('; '));
  // Stop here if the basics are missing: the last good page stays online.
  if (!j.data?.user?.repositories) throw new Error(`GitHub did not return the page data (status ${r.status})`);
  return { ...j.data, calendarHtml: await loadCalendar() };
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const repoUrl = (n) => `https://github.com/${LOGIN}/${encodeURIComponent(n)}`;
const liveUrl = (n) => `https://${LOGIN.toLowerCase()}.github.io/${encodeURIComponent(n)}/`;
const day = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-CA', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });

const data = await load();
const user = data.user;
const repos = user.repositories.nodes.filter((r) => r && r.isPrivate === false && !cfg.hidden.includes(r.name));
const byName = new Map(repos.map((r) => [r.name, r]));
const published = [`GitHub username: ${LOGIN}`, `Tagline: ${cfg.tagline}`];

function activity() {
  const cal = readCalendar(data.calendarHtml ?? '');
  if (!cal) {
    published.push('Activity graph: not published this time (the public calendar could not be read)');
    console.log('::warning title=Activity graph::Skipped this time; the page links to the profile instead');
    return `<p>Activity graph: <a href="https://github.com/${LOGIN}">GitHub profile</a></p>`;
  }
  const { days } = cal;
  const weekCount = Math.max(...days.map((d) => d.week)) + 1;
  const active30 = days.slice(-30).filter((d) => d.count > 0).length;
  const last = days.findLast((d) => d.count > 0);
  const S = 15, X0 = 34, Y0 = 20;
  let cells = '', months = '', prev = '', lastX = -99;
  for (const d of days) {
    const at = new Date(`${d.date}T00:00:00Z`), x = d.week;
    if (at.getUTCDay() === 0 || d === days[0]) {
      const m = at.toLocaleDateString('en-CA', { timeZone: 'UTC', month: 'short' });
      if (m !== prev && x - lastX > 2 && x < weekCount - 1) { months += `<text x="${X0 + x * S}" y="12">${esc(m)}</text>`; lastX = x; }
      prev = m;
    }
    cells += `<rect class="d${d.level}" x="${X0 + x * S}" y="${Y0 + at.getUTCDay() * S}" width="12" height="12"><title>${d.count} on ${day(d.date)}</title></rect>`;
  }
  const rows = [['Mon', 1], ['Wed', 3], ['Fri', 5]].map(([t, y]) => `<text x="0" y="${Y0 + y * S + 10}">${t}</text>`).join('');
  const W = X0 + weekCount * S, total = cal.total.toLocaleString('en-CA');
  published.push(`Activity: ${total} contributions, one count per day for ${days.length} days (${days[0].date} to ${days.at(-1).date})`,
    'Private work: only as part of those daily numbers, exactly as on the public profile');
  return `<dl class="stats">
<div><dt>contributions in 12 months</dt><dd>${total}</dd></div>
<div><dt>active days in the last 30</dt><dd>${active30}</dd></div>
${last ? `<div><dt>last active</dt><dd>${day(last.date)}</dd></div>` : ''}
</dl>
<div class="graph" tabindex="0" role="group" aria-label="Activity graph, scrolls sideways on small screens"><svg viewBox="0 0 ${W} ${Y0 + 7 * S}" role="img" aria-label="${total} contributions in the last 12 months, ${active30} active days in the last 30">${months}${rows}${cells}</svg></div>
`;
}

function now() {
  const n = cfg.now;
  if (!n) return '';
  if (!Number.isInteger(n.at) || n.at < 1 || n.at > n.steps.length) throw new Error('config.json: now.at must match one of the steps');
  published.push(`Current work: "${n.title}" | "${n.text}" | step ${n.at} of ${n.steps.length}: ${n.steps[n.at - 1]} | as of ${n.asOf}`);
  const steps = n.steps.map((s, i) => {
    const [state, mark, word] = i + 1 < n.at ? ['done', '✓', 'done'] : i + 1 === n.at ? ['here', '✱', 'in progress'] : ['ahead', '○', 'next'];
    return `<li class="${state}"${state === 'here' ? ' aria-current="step"' : ''}><span aria-hidden="true">${mark}</span> ${esc(s)}<span class="sr">, ${word}</span></li>`;
  }).join('');
  return `<h2>In progress</h2>
<div class="now"><h3>${esc(n.title)}</h3><p>${esc(n.text)}</p>
<ul class="steps">${steps}</ul>
<p class="note">Status as of ${day(n.asOf)}</p></div>
`;
}

function implemented() {
  const m = cfg.implemented;
  if (!m?.items?.length) return '';
  published.push(`Implemented: ${m.basis} | ${m.asOf}`);
  for (const d of m.items) published.push(`Implemented: "${d.text}" | "${d.detail}"`);
  return `<div class="done-banner"><h3>Implemented</h3><ul>
${m.items.map((d) => `<li><b><span aria-hidden="true">✓</span> ${esc(d.text)}</b><span>${esc(d.detail)}</span></li>`).join('\n')}
</ul><p class="note">${esc(m.basis)} · ${esc(m.asOf)}</p></div>
`;
}

function status() {
  const inner = now() + implemented();
  return inner && `<section id="status"><div class="wrap">${inner}</div></section>\n`;
}

const made = (n) => {
  const t = cfg.made?.[n];
  if (t) published.push(`Made: ${n} | "${t}"`);
  return t ? `<span class="made">${esc(t)}</span>` : '';
};

function card(f) {
  const r = byName.get(f.repo);
  if (!r) return '';
  const lang = r.primaryLanguage?.name;
  published.push(`Project: ${f.repo} | "${f.text}" | ${lang ?? 'no language'} | ${repoUrl(f.repo)}${f.live ? ` | ${liveUrl(f.repo)}` : ''}`);
  return `<article class="card"><h3>${esc(f.repo)}</h3>${lang ? `<span class="lang">${esc(lang)}</span>` : ''}<p>${esc(f.text)}</p>${made(f.repo)}
<div class="links">${f.live ? `<a href="${liveUrl(f.repo)}">Open it</a>` : ''}<a href="${repoUrl(f.repo)}">Code on GitHub</a></div></article>`;
}

const featured = cfg.featured.map(card).join('\n');
const shown = new Set(cfg.featured.map((f) => f.repo));
const rest = repos.filter((r) => !shown.has(r.name) && !r.isArchived).map((r) => {
  const bits = [r.primaryLanguage?.name, r.description].filter(Boolean);
  published.push(`Project: ${r.name} | ${bits.join(' | ') || 'no details'} | ${repoUrl(r.name)}`);
  return `<li><a href="${repoUrl(r.name)}">${esc(r.name)}</a>${bits.length ? `<span>${esc(bits.join(' · '))}</span>` : ''}${made(r.name)}</li>`;
}).join('\n');
published.push(`Skills: ${cfg.skills.known.join(', ')} | next: ${cfg.skills.next.join(', ')}`);
const stamp = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York', month: 'long', day: 'numeric', year: 'numeric' });

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<meta name="description" content="${esc(cfg.tagline)}">
<title>${esc(LOGIN)}</title>
<link rel="icon" href="emblem.svg" type="image/svg+xml">
<link rel="stylesheet" href="theme.css">
</head>
<body>
<header class="top"><div class="wrap">
<a class="mark" href="./"><img src="emblem.svg" width="32" height="32" alt="">${esc(LOGIN)}</a>
<nav aria-label="Main">${cfg.now || cfg.implemented ? '<a href="#status">Status</a>' : ''}<a href="#activity">Activity</a><a href="#projects">Builds</a><a href="#skills">Stack</a></nav>
</div></header>
<main>
<div class="wrap"><div class="hero"><div class="hero-in">
<h1>${esc(LOGIN)}</h1>
<p class="tag">${esc(cfg.tagline)}</p>
<a class="btn" href="https://github.com/${LOGIN}">GitHub profile</a>
</div></div></div>
${status()}<section id="activity"><div class="wrap"><h2>Activity</h2>
${activity()}
</div></section>
<section id="projects"><div class="wrap"><h2>Builds</h2>
<div class="cards">
${featured}
</div>
${rest ? `<ul class="more">\n${rest}\n</ul>` : ''}
</div></section>
<section id="skills"><div class="wrap"><h2>Stack</h2>
<div class="skills"><div><h3>In use</h3><p>${esc(cfg.skills.known.join(', '))}</p></div><div><h3>Next</h3><p>${esc(cfg.skills.next.join(', '))}</p></div></div>
</div></section>
</main>
<footer><div class="wrap">
<p>Updated ${esc(stamp)}</p>
</div></footer>
</body>
</html>
`;

rmSync('_site', { recursive: true, force: true });
mkdirSync('_site');
for (const f of readdirSync('static')) {
  if (!ALLOWED_FILES.includes(f) && !/^[a-z0-9-]+\.webp$/.test(f)) throw new Error(`static/${f} is not an allowed file`);
  checkImage(`static/${f}`);
  copyFileSync(`static/${f}`, `_site/${f}`);
}
checkText('index.html', html);
writeFileSync('_site/index.html', html);

const report = ['# What this page publishes', '', ...published.map((p) => `- ${p}`), '', 'Files: ' + readdirSync('_site').sort().join(', '), ''].join('\n');
console.log(report);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);
