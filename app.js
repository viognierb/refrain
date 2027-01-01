'use strict';

/* Refrain – lær fransk gjennom sanger.
   Alt lagres lokalt i nettleseren (localStorage). Eneste nettkall er til Claude API. */

const STORE_KEY = 'refrain.v1';
const API_URL = 'https://api.anthropic.com/v1/messages';
const API_VERSION = '2026-10-21';
const LYRICS_API = 'https://lrclib.net/api/search'; // åpen, brukerdrevet tekstdatabase
const MODELS = [
  { id: 'claude-opus-5-6', label: 'Claude Opus 5.6 – best kvalitet', fallback: true },
  { id: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6 – rimeligere', fallback: true },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 – raskest og billigst', fallback: false },
];
const LANGS = {
  no: { label: 'Norsk', name: 'Norwegian (bokmål)' },
  en: { label: 'Engelsk', name: 'English' },
};
const SESSION_SIZE = 10;   // linjer per økt når du øver på hele sangen
const MASTERED = 2;        // riktige svar på rad før en linje regnes som lært
const CHUNK = 12;          // maks linjer per kall til Claude

/* ---------- Lagring ---------- */

const DEFAULT_SETTINGS = { apiKey: '', model: MODELS[0].id, lang: 'no', showTr: true };

function loadState() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
    if (raw && typeof raw === 'object') {
      return {
        settings: { ...DEFAULT_SETTINGS, ...raw.settings },
        songs: Array.isArray(raw.songs) ? raw.songs : [],
      };
    }
  } catch { /* ødelagt lagring: start på nytt */ }
  return { settings: { ...DEFAULT_SETTINGS }, songs: [] };
}

let state = loadState();

function save() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(state));
  } catch {
    toast('Klarte ikke å lagre – lagringsplassen på telefonen er full.');
  }
}

/* ---------- Små hjelpere ---------- */

const app = document.getElementById('app');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const findSong = (id) => state.songs.find((s) => s.id === id);

function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const DOM_PROPS = new Set(['value', 'checked', 'selected', 'disabled', 'hidden']);

// Bygger DOM uten innerHTML, så sangtekst og svar fra Claude aldri tolkes som HTML.
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (DOM_PROPS.has(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

const ICONS = {
  back: '<path d="M15 5l-7 7 7 7"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.8 1.2V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0-1.2-2.8H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.2-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3h.1a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.8 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8v.1a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  note: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
};

function icon(name) {
  const span = document.createElement('span');
  span.className = 'icon';
  span.innerHTML =
    '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" ' +
    'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    ICONS[name] + '</svg>';
  return span;
}

let toastTimer;
function toast(text) {
  const el = document.getElementById('toast');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3500);
}
document.getElementById('toast').addEventListener('click', (e) => e.currentTarget.classList.remove('show'));

/* ---------- Sangtekst -> vers og linjer ---------- */

// Like linjer (f.eks. i refrenget) deler nøkkel, så de oversettes og øves én gang.
const lineKey = (fr) => fr.toLowerCase().replace(/\s+/g, ' ').trim();

function parseLyrics(text) {
  const blocks = text.replace(/\r/g, '').split(/\n[ \t]*\n+/);
  const verses = [];
  let pendingLabel = null;
  for (const block of blocks) {
    let lines = block.split('\n').map((s) => s.trim()).filter(Boolean);
    // En linje som «[Refrain]» eller «[Couplet 1]» blir navnet på verset.
    if (lines.length && /^\[.{1,40}\]$/.test(lines[0])) {
      pendingLabel = lines[0].slice(1, -1).trim();
      lines = lines.slice(1);
    }
    if (!lines.length) continue;
    verses.push({ label: pendingLabel, lines });
    pendingLabel = null;
  }
  return verses;
}

function createSong({ title, artist, lyrics, lang }) {
  const items = {};
  const verses = parseLyrics(lyrics).map((v) => ({
    label: v.label,
    keys: v.lines.map((fr) => {
      const key = lineKey(fr);
      if (!items[key]) items[key] = { fr };
      return key;
    }),
  }));
  return { id: uid(), title, artist, lang, created: Date.now(), verses, items, progress: {}, vprogress: {} };
}

const verseName = (song, vi) => song.verses[vi].label || `Vers ${vi + 1}`;
const verseSig = (verse) => verse.keys.join('|');

/* ---------- Fremgang ---------- */

const isDone = (it) => Boolean(it && (it.skip || it.tr));                       // behandlet av Claude
const isReady = (it) => Boolean(it && !it.skip && it.tr && it.wrong && it.wrong.length); // kan øves på
const streak = (song, key) => (song.progress[key] ? song.progress[key].streak : 0);

function practiceKeys(song, vi) {
  const verses = vi == null ? song.verses : [song.verses[vi]];
  return [...new Set(verses.flatMap((v) => v.keys))].filter((k) => isReady(song.items[k]));
}

function pendingKeys(song) {
  return Object.keys(song.items).filter((k) => !isDone(song.items[k]));
}

function songProgress(song) {
  const keys = practiceKeys(song);
  const learned = keys.filter((k) => streak(song, k) >= MASTERED).length;
  const points = keys.reduce((sum, k) => sum + Math.min(streak(song, k), MASTERED), 0);
  return { total: keys.length, learned, pct: keys.length ? Math.round((100 * points) / (keys.length * MASTERED)) : 0 };
}

function record(table, key, ok) {
  const p = table[key] || { seen: 0, right: 0, streak: 0 };
  p.seen++;
  if (ok) { p.right++; p.streak++; } else p.streak = 0;
  table[key] = p;
}

/* ---------- Claude API ---------- */

class ApiError extends Error {
  constructor(message, fatal = false) {
    super(message);
    this.fatal = fatal; // fatal = ingen vits i å prøve neste vers heller
  }
}

async function callClaude(body) {
  const { apiKey, model: modelId } = state.settings;
  if (!apiKey) throw new ApiError('Legg inn API-nøkkelen i innstillingene først.', true);
  const model = MODELS.find((m) => m.id === modelId) || MODELS[0];

  const headers = {
    'content-type': 'application/json',
    'x-api-key': apiKey,
    'anthropic-version': API_VERSION,
    // Kreves for å kalle API-et rett fra en nettleser.
    'anthropic-dangerous-direct-browser-access': 'true',
  };
  const payload = { model: model.id, max_tokens: 16000, ...body };
  if (model.fallback) {
    // Hvis modellen avslår en tekst, prøver API-et selv en annen modell i samme kall.
    headers['anthropic-beta'] = 'server-side-fallback-2026-07-01';
    payload.fallbacks = 'default';
  }

  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      res = await fetch(API_URL, { method: 'POST', headers, body: JSON.stringify(payload) });
    } catch {
      throw new ApiError('Fikk ikke kontakt med Claude. Sjekk nettforbindelsen og prøv igjen.', true);
    }
    if (res.ok) {
      const msg = await res.json();
      // Svaret passet ikke skjemaet: forkast det og spør på nytt.
      if (msg.stop_reason === 'schema_enforcement_failed' && attempt < 2) continue;
      return msg;
    }
    if ((res.status === 429 || res.status >= 500) && attempt < 2) {
      const wait = Number(res.headers.get('retry-after')) || 2 * 2 ** attempt;
      await sleep(Math.min(wait, 20) * 1000);
      continue;
    }
    throw await toApiError(res);
  }
}

async function toApiError(res) {
  let detail = '';
  try { detail = (await res.json()).error.message || ''; } catch { /* ikke JSON */ }
  const tail = detail ? ` (${detail})` : '';
  switch (res.status) {
    case 401: return new ApiError('API-nøkkelen ble avvist. Sjekk den i innstillingene.', true);
    case 403: return new ApiError('Nøkkelen har ikke tilgang til dette.' + tail, true);
    case 404: return new ApiError('Fant ikke modellen. Velg en annen i innstillingene.' + tail, true);
    case 400: return new ApiError('Claude godtok ikke forespørselen.' + tail, true);
    case 413: return new ApiError('Teksten er for lang til ett kall.' + tail, true);
    case 429: return new ApiError('For mange forespørsler akkurat nå. Vent litt og prøv igjen.' + tail, true);
    default:  return new ApiError(`Claude svarte med en feil (${res.status}). Prøv igjen om litt.` + tail);
  }
}

function readJson(msg) {
  if (msg.stop_reason === 'refusal') throw new ApiError('Claude ville ikke behandle denne delen av teksten.');
  if (msg.stop_reason === 'max_tokens') throw new ApiError('Svaret ble for langt og ble kuttet.');
  if (msg.stop_reason !== 'end_turn') throw new ApiError(`Fikk ikke et brukbart svar (${msg.stop_reason}).`);
  const block = [...msg.content].reverse().find((b) => b.type === 'text');
  try {
    return JSON.parse(block.text);
  } catch {
    throw new ApiError('Klarte ikke å lese svaret fra Claude.');
  }
}

const LINE_SCHEMA = {
  type: 'object',
  properties: {
    lines: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          n: { type: 'integer' },
          skip: { type: 'boolean' },
          translation: { type: 'string' },
          wrong1: { type: 'string' },
          wrong2: { type: 'string' },
          wrong3: { type: 'string' },
          words: {
            type: 'array',
            items: {
              type: 'object',
              properties: { fr: { type: 'string' }, meaning: { type: 'string' } },
              required: ['fr', 'meaning'],
              additionalProperties: false,
            },
          },
          note: { type: 'string' },
        },
        required: ['n', 'skip', 'translation', 'wrong1', 'wrong2', 'wrong3', 'words', 'note'],
        additionalProperties: false,
      },
    },
  },
  required: ['lines'],
  additionalProperties: false,
};

function systemPrompt(langName) {
  return `You help a learner study French through song lyrics. The learner sees one French line and picks its meaning from four options, then reads a short explanation. For each numbered French line you receive, produce that study material in ${langName}.

For every line:
- translation: a faithful, fairly literal translation into ${langName} that still reads naturally, so the learner can map the French words onto it. A single line, no quotation marks, no commentary.
- wrong1, wrong2, wrong3: three incorrect translations for the quiz. The learner should have to think, so each must look like a genuine translation of this exact line: same register, similar length and structure as the correct one, but different in one or two meaningful ways a learner could plausibly get wrong – a false friend, a similar-looking or similar-sounding French word, the wrong tense, the wrong subject or pronoun, a flipped negation, an idiom read literally. Each must be clearly wrong to someone who understands the French, never just another acceptable phrasing of the correct meaning. Make the three differ from each other, and do not let the correct translation stand out by being the longest or the most detailed.
- words: the one to four words or expressions in the line most worth learning, each with "fr" (dictionary form where that helps: infinitive for verbs, article with nouns) and "meaning" in ${langName}. Leave out trivial words unless the line has nothing else.
- note: one or two short sentences in ${langName} about the most useful grammar or usage point in the line, such as a tense or mood, a contraction, an idiom, or spoken-French elision. Plain text.
- skip: false normally. Set it to true only when the line has nothing to translate (for example "la la la" or "oh oh oh"); then leave the text fields as empty strings and words as an empty list.

The full lyrics are included only so you understand each line in context. Return exactly one entry per numbered line, in the same order, with "n" set to the line's number.`;
}

async function requestLines(song, keys) {
  const lang = LANGS[song.lang] || LANGS.no;
  const lyrics = song.verses.map((v) => v.keys.map((k) => song.items[k].fr).join('\n')).join('\n\n');
  const numbered = keys.map((k, i) => `${i + 1}. ${song.items[k].fr}`).join('\n');
  const msg = await callClaude({
    system: systemPrompt(lang.name),
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: LINE_SCHEMA } },
    messages: [{
      role: 'user',
      content:
        `Song: "${song.title}"${song.artist ? ` by ${song.artist}` : ''}\n\n` +
        `Full lyrics (context only):\n<lyrics>\n${lyrics}\n</lyrics>\n\n` +
        `Lines to process:\n${numbered}`,
    }],
  });
  const data = readJson(msg);
  const byNumber = new Map((data.lines || []).map((l) => [l.n, l]));
  return keys.map((key, i) => {
    const line = byNumber.get(i + 1);
    if (!line) throw new ApiError('Svaret fra Claude manglet noen linjer.');
    return line;
  });
}

function applyLines(song, keys, lines) {
  keys.forEach((key, i) => {
    const line = lines[i];
    const item = song.items[key];
    const tr = (line.translation || '').trim();
    if (line.skip || !tr) { item.skip = true; return; }
    const seen = new Set([tr.toLowerCase()]);
    item.tr = tr;
    item.wrong = [line.wrong1, line.wrong2, line.wrong3]
      .map((w) => (w || '').trim())
      .filter((w) => w && !seen.has(w.toLowerCase()) && seen.add(w.toLowerCase()));
    item.words = (line.words || []).filter((w) => w.fr && w.meaning).map((w) => ({ fr: w.fr, tr: w.meaning }));
    item.note = (line.note || '').trim();
  });
}

const busy = new Map(); // songId -> { done, total }

async function translateSong(song) {
  if (busy.has(song.id)) return;
  if (!state.settings.apiKey) {
    toast('Legg inn API-nøkkelen i innstillingene først.');
    return;
  }
  // Én jobb per vers, i biter på maks CHUNK linjer. Linjer som går igjen tas bare med én gang.
  const claimed = new Set();
  const jobs = [];
  for (const verse of song.verses) {
    const keys = [...new Set(verse.keys)].filter((k) => !isDone(song.items[k]) && !claimed.has(k));
    keys.forEach((k) => claimed.add(k));
    for (let i = 0; i < keys.length; i += CHUNK) jobs.push(keys.slice(i, i + CHUNK));
  }
  if (!jobs.length) return;

  const status = { done: 0, total: jobs.length };
  busy.set(song.id, status);
  delete song.lastError;
  refreshSong(song);

  let next = 0;
  let stop = false;
  let firstError = null;
  async function worker() {
    while (next < jobs.length && !stop) {
      const keys = jobs[next++];
      try {
        applyLines(song, keys, await requestLines(song, keys));
        save();
      } catch (err) {
        firstError = firstError || err;
        if (err.fatal) stop = true;
      }
      status.done++;
      refreshSong(song);
    }
  }
  await Promise.all([worker(), worker()]); // to kall om gangen

  busy.delete(song.id);
  if (firstError) song.lastError = firstError.message || 'Ukjent feil.';
  save();
  refreshSong(song);
}

function refreshSong(song) {
  if (location.hash === `#/song/${song.id}`) render(true);
}

/* ---------- Øving ---------- */

let session = null;

function startPractice(song, mode, vi = null) {
  let queue;
  if (mode === 'line') {
    let keys = practiceKeys(song, vi);
    if (vi == null && keys.length > SESSION_SIZE) {
      // Hele sangen: ta de linjene du kan dårligst, men behold rekkefølgen fra sangen.
      const order = new Map(keys.map((k, i) => [k, i]));
      keys = [...keys]
        .sort((a, b) => streak(song, a) - streak(song, b) || order.get(a) - order.get(b))
        .slice(0, SESSION_SIZE)
        .sort((a, b) => order.get(a) - order.get(b));
    }
    queue = keys.map((key) => ({ type: 'line', key }));
  } else {
    const seen = new Set();
    const indexes = vi == null ? song.verses.map((_, i) => i) : [vi];
    queue = indexes
      .filter((i) => {
        const verse = song.verses[i];
        const sig = verseSig(verse);
        const ok = verse.keys.every((k) => isDone(song.items[k])) && verse.keys.some((k) => isReady(song.items[k]));
        if (!ok || seen.has(sig)) return false;
        seen.add(sig);
        return true;
      })
      .map((i) => ({ type: 'verse', vi: i }));
  }
  if (!queue.length) {
    toast('Her er det ikke noe å øve på ennå.');
    return;
  }
  session = { songId: song.id, mode, vi, queue, idx: 0, right: 0, total: queue.length, picked: null };
  go('/practice');
}

function buildOptions(song, q) {
  if (q.type === 'line') {
    const it = song.items[q.key];
    return shuffle([
      { lines: [it.tr], correct: true },
      ...it.wrong.slice(0, 3).map((w) => ({ lines: [w], correct: false })),
    ]);
  }
  // Vers: hvert feilsvar er den riktige oversettelsen der noen av linjene er byttet ut,
  // så du må lese hele verset for å finne feilen.
  const keys = song.verses[q.vi].keys;
  const text = (k, swaps) => {
    const it = song.items[k];
    if (it.skip) return it.fr;
    return swaps && swaps.has(k) ? swaps.get(k) : it.tr;
  };
  const correct = keys.map((k) => text(k));
  const alterable = [...new Set(keys)].filter((k) => isReady(song.items[k]));
  const count = Math.max(1, Math.round(alterable.length * 0.4));
  const options = [{ lines: correct, correct: true }];
  const used = new Set([correct.join('\n')]);
  for (let tries = 0; options.length < 4 && tries < 40; tries++) {
    const swaps = new Map(
      shuffle(alterable).slice(0, count).map((k) => {
        const wrong = song.items[k].wrong;
        return [k, wrong[Math.floor(Math.random() * wrong.length)]];
      })
    );
    const lines = keys.map((k) => text(k, swaps));
    if (used.has(lines.join('\n'))) continue;
    used.add(lines.join('\n'));
    options.push({ lines, correct: false });
  }
  return shuffle(options);
}

function answer(song, q, index) {
  if (session.picked != null) return;
  session.picked = index;
  const ok = q.options[index].correct;
  if (!q.retry) {
    if (ok) session.right++;
    if (q.type === 'line') record(song.progress, q.key, ok);
    else record(song.vprogress, verseSig(song.verses[q.vi]), ok);
    save();
  }
  // Feil svar kommer tilbake på slutten av økten (maks to ganger).
  const tries = q.tries || 0;
  if (!ok && tries < 2) session.queue.push({ type: q.type, key: q.key, vi: q.vi, retry: true, tries: tries + 1 });
  render(true);
  const fb = document.querySelector('.feedback');
  if (fb) fb.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

/* ---------- Visninger ---------- */

function go(path) {
  if (location.hash === '#' + path) render();
  else location.hash = path;
}

function topbar(title, backTo, right) {
  return h('header', { class: 'topbar' },
    backTo != null
      ? h('button', { class: 'iconbtn', type: 'button', 'aria-label': 'Tilbake', onclick: () => go(backTo) }, icon('back'))
      : h('span', { class: 'iconbtn ghost' }),
    h('div', { class: 'topbar-title' }, title),
    right || h('span', { class: 'iconbtn ghost' })
  );
}

function progressBar(pct) {
  return h('div', { class: 'bar', role: 'progressbar', 'aria-valuenow': pct, 'aria-valuemin': 0, 'aria-valuemax': 100 },
    h('div', { class: 'bar-fill', style: `width:${pct}%` }));
}

function viewHome() {
  const hasKey = Boolean(state.settings.apiKey);
  const songs = [...state.songs].sort((a, b) => b.created - a.created);
  return h('main', { class: 'view' },
    h('header', { class: 'topbar' },
      h('h1', { class: 'wordmark' }, 'Refrain'),
      h('button', { class: 'iconbtn', type: 'button', 'aria-label': 'Innstillinger', onclick: () => go('/settings') }, icon('gear'))
    ),
    !hasKey && h('button', { class: 'notice', type: 'button', onclick: () => go('/settings') },
      h('strong', null, 'Først: legg inn API-nøkkelen'),
      h('span', null, 'Appen trenger en Claude API-nøkkel for å oversette. Trykk her.')
    ),
    songs.length === 0
      ? h('div', { class: 'empty' },
          h('p', { class: 'empty-fr' }, 'On chante ?'),
          h('p', null, 'Legg inn en fransk sang du liker, så blir den til øvelser.')
        )
      : h('ul', { class: 'songs' }, songs.map((song) => {
          const p = songProgress(song);
          return h('li', null,
            h('button', { class: 'song', type: 'button', onclick: () => go(`/song/${song.id}`) },
              h('span', { class: 'song-title' }, song.title),
              h('span', { class: 'song-artist' }, song.artist || 'Ukjent artist'),
              progressBar(p.pct),
              h('span', { class: 'song-meta' }, p.total ? `${p.learned} av ${p.total} linjer lært` : 'Ikke oversatt ennå')
            )
          );
        })),
    h('div', { class: 'dock' },
      h('button', { class: 'btn primary wide', type: 'button', onclick: () => go('/new') }, icon('plus'), 'Ny sang')
    )
  );
}

const emptyDraft = () => ({ title: '', artist: '', lyrics: '', lang: null, hits: null, searching: false, note: '' });
let draft = emptyDraft();

// Slår opp sangteksten i LRCLIB. Gir opptil seks ulike versjoner å velge mellom.
async function searchLyrics(title, artist) {
  const run = async (params) => {
    let res;
    try {
      res = await fetch(`${LYRICS_API}?${new URLSearchParams(params)}`);
    } catch {
      throw new Error('Fikk ikke kontakt med tekstdatabasen. Lim inn teksten selv nedenfor.');
    }
    if (!res.ok) throw new Error(`Tekstdatabasen svarte med en feil (${res.status}). Lim inn teksten selv nedenfor.`);
    const list = await res.json();
    return Array.isArray(list) ? list : [];
  };
  let found = await run(artist ? { track_name: title, artist_name: artist } : { q: title });
  if (!found.length && artist) found = await run({ q: `${title} ${artist}` });

  const seen = new Set();
  const hits = [];
  for (const rec of found) {
    const lyrics = typeof rec.plainLyrics === 'string' ? rec.plainLyrics.trim() : '';
    const key = lyrics.replace(/\s+/g, ' ').toLowerCase();
    if (!lyrics || rec.instrumental || seen.has(key)) continue;
    seen.add(key);
    hits.push({
      title: rec.trackName || rec.name || title,
      artist: rec.artistName || artist,
      album: rec.albumName || '',
      duration: Number(rec.duration) || 0,
      lyrics,
    });
  }
  // Treff der artistnavnet stemmer helt med det du skrev, kommer først.
  const exact = (hit) => (artist && hit.artist.toLowerCase() === artist.toLowerCase() ? 0 : 1);
  return hits.sort((x, y) => exact(x) - exact(y)).slice(0, 6);
}

function viewNew() {
  if (!draft.lang) draft.lang = state.settings.lang;
  const count = h('p', { class: 'hint' });
  const updateCount = () => {
    const verses = parseLyrics(draft.lyrics);
    const lines = verses.reduce((n, v) => n + v.lines.length, 0);
    count.textContent = lines
      ? `${verses.length} vers · ${lines} linjer`
      : 'Sett en tom linje mellom versene, slik teksten vanligvis står.';
  };
  updateCount();

  const redraw = () => { if (location.hash === '#/new') render(true); };

  async function lookup() {
    const title = draft.title.trim();
    if (!title) return toast('Skriv inn tittelen først.');
    Object.assign(draft, { hits: null, note: '', searching: true });
    redraw();
    try {
      draft.hits = await searchLyrics(title, draft.artist.trim());
      if (!draft.hits.length) draft.note = 'Fant ingen tekst til denne sangen. Lim den inn selv nedenfor.';
    } catch (err) {
      draft.note = err.message;
    }
    draft.searching = false;
    redraw();
  }

  function pick(hit) {
    // Behold tittelen slik du skrev den; databasens navn kan være rotete.
    Object.assign(draft, {
      artist: draft.artist.trim() || hit.artist, lyrics: hit.lyrics,
      hits: null, note: 'Teksten er hentet. Se over den før du går videre.',
    });
    redraw();
  }

  const hitList = draft.hits && draft.hits.length > 0 && h('ul', { class: 'hits' }, draft.hits.map((hit) => {
    const lines = parseLyrics(hit.lyrics).reduce((n, v) => n + v.lines.length, 0);
    const time = hit.duration ? `${Math.floor(hit.duration / 60)}:${String(Math.round(hit.duration % 60)).padStart(2, '0')}` : '';
    return h('li', null,
      h('button', { class: 'hit', type: 'button', onclick: () => pick(hit) },
        h('span', { class: 'hit-title' }, `${hit.title} – ${hit.artist}`),
        h('span', { class: 'hit-meta' }, [hit.album, time, `${lines} linjer`].filter(Boolean).join(' · '))
      ));
  }));

  const langButtons = Object.entries(LANGS).map(([code, lang]) =>
    h('button', {
      class: 'seg' + (draft.lang === code ? ' on' : ''),
      type: 'button',
      onclick: () => { draft.lang = code; render(true); },
    }, lang.label)
  );

  function submit(event) {
    event.preventDefault();
    const title = draft.title.trim();
    if (!title) return toast('Gi sangen en tittel.');
    if (!parseLyrics(draft.lyrics).length) return toast('Hent eller lim inn sangteksten først.');
    if (!state.settings.apiKey) {
      toast('Legg inn API-nøkkelen i innstillingene først. Teksten din blir stående her.');
      return go('/settings');
    }
    const song = createSong({ title, artist: draft.artist.trim(), lyrics: draft.lyrics, lang: draft.lang });
    state.songs.push(song);
    save();
    draft = emptyDraft();
    go(`/song/${song.id}`);
    translateSong(song);
  }

  return h('main', { class: 'view' },
    topbar('Ny sang', '/'),
    h('form', { class: 'form', onsubmit: submit },
      h('label', { class: 'field' }, h('span', null, 'Tittel'),
        h('input', { type: 'text', value: draft.title, autocomplete: 'off', enterkeyhint: 'next', oninput: (e) => { draft.title = e.target.value; } })),
      h('label', { class: 'field' }, h('span', null, 'Artist'),
        h('input', { type: 'text', value: draft.artist, autocomplete: 'off', enterkeyhint: 'next', oninput: (e) => { draft.artist = e.target.value; } })),
      h('button', { class: 'btn ghost', type: 'button', disabled: draft.searching, onclick: lookup },
        draft.searching ? 'Leter …' : 'Hent teksten automatisk'),
      hitList && h('p', { class: 'hint' }, 'Velg versjonen som stemmer:'),
      hitList,
      draft.note && h('p', { class: 'hint' }, draft.note),
      h('label', { class: 'field' }, h('span', null, 'Sangtekst på fransk'),
        h('textarea', {
          rows: 12, value: draft.lyrics, lang: 'fr', spellcheck: 'false', autocapitalize: 'sentences',
          placeholder: '… eller lim inn teksten her',
          oninput: (e) => { draft.lyrics = e.target.value; updateCount(); },
        })),
      count,
      h('div', { class: 'field' }, h('span', null, 'Oversett til'), h('div', { class: 'segs' }, langButtons)),
      h('div', { class: 'dock' },
        h('button', { class: 'btn primary wide', type: 'submit' }, 'Lag øvelser'))
    )
  );
}

function viewSong(song) {
  const s = state.settings;
  const p = songProgress(song);
  const status = busy.get(song.id);
  const pending = pendingKeys(song).length;
  const query = [song.title, song.artist].filter(Boolean).join(' ');
  const canPractice = p.total > 0;

  let banner = null;
  if (status) {
    banner = h('div', { class: 'banner' },
      h('strong', null, 'Oversetter …'),
      h('span', null, `${status.done} av ${status.total} deler ferdig.`),
      progressBar(Math.round((100 * status.done) / status.total))
    );
  } else if (pending) {
    banner = h('div', { class: 'banner warn' },
      h('strong', null, `${pending} ${pending === 1 ? 'linje mangler' : 'linjer mangler'} oversettelse`),
      song.lastError && h('span', null, song.lastError),
      h('button', { class: 'btn ghost small', type: 'button', onclick: () => translateSong(song) }, 'Prøv igjen')
    );
  }

  // Tekstarket: fransk og oversettelse linje for linje. Side om side på bred skjerm,
  // under hverandre på smal.
  const sheet = h('div', { class: 'sheet' + (s.showTr ? '' : ' hide-tr') },
    song.verses.map((verse, vi) => h('section', { class: 'verse' },
      h('div', { class: 'verse-head' },
        h('h3', null, verseName(song, vi)),
        verse.keys.some((k) => isReady(song.items[k])) && h('button', {
          class: 'linkbtn small', type: 'button', onclick: () => startPractice(song, 'line', vi),
        }, 'Spørsmål')
      ),
      verse.keys.map((key) => {
        const it = song.items[key];
        const pair = h('div', { class: 'pair', onclick: () => pair.classList.toggle('peek') },
          h('span', { class: 'pair-fr', lang: 'fr' }, it.fr),
          h('span', { class: 'pair-tr' }, it.skip ? '' : it.tr || '…'));
        return pair;
      })
    ))
  );

  const hint = h('p', { class: 'hint', hidden: s.showTr }, 'Trykk på en linje for å se oversettelsen av den.');
  const toggle = h('button', {
    class: 'chip' + (s.showTr ? ' on' : ''), type: 'button', 'aria-pressed': String(s.showTr),
    onclick: () => {
      s.showTr = !s.showTr;
      save();
      toggle.classList.toggle('on', s.showTr);
      toggle.setAttribute('aria-pressed', String(s.showTr));
      sheet.classList.toggle('hide-tr', !s.showTr);
      sheet.querySelectorAll('.peek').forEach((el) => el.classList.remove('peek'));
      hint.hidden = s.showTr;
    },
  }, 'Oversettelse');

  return h('main', { class: 'view reading' },
    topbar('', '/'),
    h('div', { class: 'song-head' },
      h('h1', { class: 'title' }, song.title),
      h('p', { class: 'artist' }, song.artist || 'Ukjent artist'),
      h('div', { class: 'row' },
        h('a', {
          class: 'btn ghost small', target: '_blank', rel: 'noopener',
          href: 'https://open.spotify.com/search/' + encodeURIComponent(query),
        }, icon('note'), 'Åpne i Spotify'),
        toggle
      )
    ),
    banner,
    hint,
    sheet,
    h('section', { class: 'after' },
      h('p', { class: 'eyebrow' }, 'Etter lyttingen'),
      canPractice && h('p', { class: 'hint' }, `${p.learned} av ${p.total} linjer lært så langt.`),
      h('button', { class: 'btn primary wide', type: 'button', disabled: !canPractice, onclick: () => startPractice(song, 'line') }, 'Gå til spørsmål'),
      h('button', { class: 'btn ghost wide', type: 'button', disabled: !canPractice, onclick: () => startPractice(song, 'verse') }, 'Spørsmål om hele vers'),
      h('button', {
        class: 'linkbtn danger', type: 'button',
        onclick: () => {
          if (!confirm(`Slette «${song.title}» og fremgangen din på den?`)) return;
          state.songs = state.songs.filter((x) => x.id !== song.id);
          save();
          go('/');
        },
      }, 'Slett sangen')
    )
  );
}

function explain(it) {
  return [
    it.words && it.words.length > 0 && h('ul', { class: 'words' }, it.words.map((w) =>
      h('li', null, h('span', { class: 'w-fr', lang: 'fr' }, w.fr), h('span', { class: 'w-tr' }, w.tr)))),
    it.note && h('p', { class: 'grammar' }, it.note),
  ];
}

function viewPractice() {
  const song = findSong(session.songId);
  const back = `/song/${song.id}`;

  if (session.idx >= session.queue.length) {
    const all = session.right === session.total;
    return h('main', { class: 'view' },
      topbar('', back),
      h('div', { class: 'result' },
        h('p', { class: 'result-fr' }, all ? 'Bravo !' : 'Pas mal !'),
        h('p', { class: 'result-score' }, `${session.right} av ${session.total}`),
        h('p', { class: 'hint' }, 'riktige på første forsøk')
      ),
      h('div', { class: 'dock two' },
        h('button', { class: 'btn ghost', type: 'button', onclick: () => go(back) }, 'Til sangen'),
        h('button', { class: 'btn primary', type: 'button', onclick: () => startPractice(song, session.mode, session.vi) }, 'Øv en gang til')
      )
    );
  }

  const q = session.queue[session.idx];
  if (!q.options) q.options = buildOptions(song, q);
  const isVerse = q.type === 'verse';
  const keys = isVerse ? song.verses[q.vi].keys : [q.key];
  const frLines = keys.map((k) => song.items[k].fr);
  const picked = session.picked;
  const answered = picked != null;
  const wasRight = answered && q.options[picked].correct;

  const right = q.options.find((o) => o.correct);
  const options = q.options.map((opt, i) => {
    let cls = 'option' + (isVerse ? ' multi' : '');
    if (answered) cls += opt.correct ? ' correct' : i === picked ? ' wrong' : ' dim';
    // I et feilsvar på et helt vers: vis hvilke linjer som ikke stemte.
    const off = (n) => answered && isVerse && opt.lines[n] !== right.lines[n];
    return h('button', { class: cls, type: 'button', disabled: answered, onclick: () => answer(song, q, i) },
      h('span', { class: 'option-letter' }, 'ABCD'[i]),
      h('span', { class: 'option-text' }, opt.lines.map((line, n) => h('span', { class: off(n) && 'off' }, line)))
    );
  });

  let feedback = null;
  if (answered) {
    const uniqueKeys = [...new Set(keys)];
    feedback = h('section', { class: 'feedback ' + (wasRight ? 'good' : 'bad') },
      h('p', { class: 'verdict' }, wasRight ? 'Riktig!' : 'Ikke helt – riktig svar er markert.'),
      isVerse
        ? uniqueKeys.map((k) => {
            const it = song.items[k];
            return h('div', { class: 'fb-line' },
              h('p', { class: 'fb-fr', lang: 'fr' }, it.fr),
              !it.skip && h('p', { class: 'fb-tr' }, it.tr),
              !it.skip && explain(it));
          })
        : [h('p', { class: 'fb-tr big' }, song.items[q.key].tr), explain(song.items[q.key])]
    );
  }

  const last = session.idx === session.queue.length - 1;
  return h('main', { class: 'view practice' },
    h('header', { class: 'topbar' },
      h('button', { class: 'iconbtn', type: 'button', 'aria-label': 'Avslutt økten', onclick: () => go(back) }, icon('close')),
      progressBar(Math.round((100 * session.idx) / session.queue.length)),
      h('span', { class: 'counter' }, `${session.idx + 1}/${session.queue.length}`)
    ),
    h('section', { class: 'card-fr' },
      h('p', { class: 'eyebrow' }, isVerse ? verseName(song, q.vi) : q.retry ? 'En gang til' : 'Hva betyr linjen?'),
      h('div', { class: 'fr' + (isVerse ? ' verse-fr' : ''), lang: 'fr' }, frLines.map((line) => h('p', null, line)))
    ),
    isVerse && h('p', { class: 'hint' }, 'Hvilken oversettelse stemmer for hele verset?'),
    h('div', { class: 'options' }, options),
    feedback,
    answered && h('div', { class: 'dock' },
      h('button', {
        class: 'btn primary wide', type: 'button',
        onclick: () => { session.idx++; session.picked = null; render(); },
      }, last ? 'Se resultatet' : 'Neste'))
  );
}

function viewSettings() {
  const s = state.settings;
  const testOut = h('p', { class: 'hint' });
  const keyInput = h('input', {
    type: 'password', value: s.apiKey, placeholder: 'sk-ant-…',
    autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
    oninput: (e) => { s.apiKey = e.target.value.trim(); save(); },
  });

  async function testKey(event) {
    const btn = event.currentTarget;
    btn.disabled = true;
    testOut.textContent = 'Tester …';
    try {
      const msg = await callClaude({
        max_tokens: 300,
        output_config: { effort: 'low' },
        messages: [{ role: 'user', content: 'Svar med ett ord: bonjour' }],
      });
      testOut.textContent = `Nøkkelen virker. Svar fra ${msg.model}.`;
    } catch (err) {
      testOut.textContent = err.message;
    }
    btn.disabled = false;
  }

  return h('main', { class: 'view' },
    topbar('Innstillinger', '/'),
    h('div', { class: 'form' },
      h('label', { class: 'field' }, h('span', null, 'Claude API-nøkkel'), keyInput),
      h('div', { class: 'row' },
        h('button', { class: 'btn ghost small', type: 'button', onclick: () => { keyInput.type = keyInput.type === 'password' ? 'text' : 'password'; } }, 'Vis / skjul'),
        h('button', { class: 'btn ghost small', type: 'button', onclick: testKey }, 'Test nøkkelen')
      ),
      testOut,
      h('p', { class: 'hint' }, 'Nøkkelen lagres bare på denne telefonen og sendes kun til Anthropic når appen oversetter.'),

      h('label', { class: 'field' }, h('span', null, 'Modell'),
        h('select', { onchange: (e) => { s.model = e.target.value; save(); } },
          MODELS.map((m) => h('option', { value: m.id, selected: m.id === s.model }, m.label)))),

      h('label', { class: 'field' }, h('span', null, 'Standard oversettelsesspråk'),
        h('select', { onchange: (e) => { s.lang = e.target.value; save(); } },
          Object.entries(LANGS).map(([code, lang]) => h('option', { value: code, selected: code === s.lang }, lang.label)))),

      h('button', {
        class: 'linkbtn danger', type: 'button',
        onclick: () => {
          if (!confirm('Slette alle sanger, all fremgang og API-nøkkelen fra denne telefonen?')) return;
          localStorage.removeItem(STORE_KEY);
          state = loadState();
          go('/');
        },
      }, 'Slett alle data')
    )
  );
}

/* ---------- Ruting ---------- */

function render(keepScroll) {
  const [, page, id] = (location.hash.slice(1) || '/').split('/');
  const song = page === 'song' ? findSong(id) : null;
  let view;
  if (page === 'new') view = viewNew();
  else if (page === 'settings') view = viewSettings();
  else if (song) view = viewSong(song);
  else if (page === 'practice' && session && findSong(session.songId)) view = viewPractice();
  else if (page) return go('/');
  else view = viewHome();
  app.replaceChildren(view);
  if (keepScroll !== true) window.scrollTo(0, 0);
}

window.addEventListener('hashchange', () => render());
render();

if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
  navigator.serviceWorker.register('sw.js').catch(() => { /* appen virker uten */ });
}
