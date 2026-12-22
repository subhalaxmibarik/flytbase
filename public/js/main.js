import { scenario, patrol, DRONES, ZONES, PRESETS } from '../engine/scenario.js';
import { build, sync as syncBuild, CREW, DEFAULTS, RULES, SEV, clock, isAfterHours } from '../engine/engine.js';
import { search, parseQuery, summarize, answer, triage, context, grounded } from '../engine/analyst.js';
import { groundAnswer, explainProblems, checkTriage } from '../engine/grounding.js';
import { picture, clipSrc, isClip, boxes, posterTime } from './footage-player.js';
import { incidentId } from '../engine/core.js';
import { speak, hush, chime, dictate, record, stop as stopMic, canSpeak } from './audio.js';
import { drawStrip, describe } from './strip.js';
import { look } from '../engine/extract.js';
import { mapSVG } from './map.js';
import { commonPoints, coverage } from '../engine/common.js';
import { T, act as teamAct, invite, viewLink, revoke, join, rename, onChange, online } from './team.js';
import { FOOTAGE } from './footage.js';
import { attach, SOURCES, compare, countBoxes, meanScore, textFromBoxes } from '../engine/evidence.js';
import { explain } from '../engine/explain.js';
import { reconcile, LEVEL_TEXT, WINDOW } from '../engine/assess.js';
const RULE_NAME = r => RULES[r]?.name || r;
import { SCENARIOS, scenarioFrames, scenarioById } from '../engine/scenarios.js';
import * as YOLO from './detector.js';
import { parseRoute, routeHash } from './route.js';
import { inverseOf, stillApplies, makeStack } from './undo.js';

const $ = id => document.getElementById(id);
/* Drone identity colours: the design palette, dark enough for white initials. The engine's own list stays untouched. */
const PAL = ['#315E91', '#267A63', '#9A6313', '#B64848', '#7A63B0', '#A9570F', '#217A85', '#A0527F'];
const sv = (id, cls = 'il') => `<svg class="${cls}" aria-hidden="true"><use href="#${id}"/></svg>`;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cap = s => s[0].toUpperCase() + s.slice(1);
const still = matchMedia('(prefers-reduced-motion:reduce)').matches;

const S = {
  view: 'overview', live: null, all: scenario(), head: 0, sel: 0, local: [], playing: false, speed: 1, rules: { ...DEFAULTS }, trusted: new Set(), status: {}, why: {}, opinion: {},
  f: { q: '', object: '', zone: '', time: '', alert: false }, focus: null, tab: 'open', n: 0, voice: false, crew: {}, busy: null,
  ai: { live: false, down: '' }, sums: {}, ms: {}, buildMs: 0, sevf: '', fmode: 'grid',
};
let st, timer, shown = '';

/* ---------- AI ---------- */
const isLive = () => S.ai.live && !S.ai.down;
async function ai(task, body) {
  if (!S.ai.live) return null;
  if (S.ai.down && Date.now() < S.ai.until) return null;
  let r;
  try {
    const res = await fetch('/api/ai', { method: 'POST', headers: { 'content-type': 'application/json', ...(T.token ? { authorization: 'Bearer ' + T.token } : {}) }, body: JSON.stringify({ task, ...body }), signal: AbortSignal.timeout(28000) });
    r = await res.json().catch(() => ({ ok: false, reason: res.status === 429 ? 'rate_limit' : 'error' })); // the server says why: quota, rate_limit, unauthorized, disabled
  } catch (e) { r = { ok: false, reason: e.name === 'TimeoutError' ? 'timeout' : 'offline' }; }
  S.ai.down = r.ok || (task === 'agent' && r.reason === 'error') || r.reason === 'no_audio_model' || r.reason === 'bad_request' ? '' : r.reason; const wait = ['quota', 'disabled', 'unauthorized'].includes(r.reason) ? 600000 : 15000; S.ai.until = Date.now() + wait; if (S.ai.down) setTimeout(() => { if (Date.now() >= S.ai.until) { S.ai.down = ''; renderCrew(); } }, wait + 100); // an exhausted budget is not retried for 10 minutes S.ai.by = r.ok ? r.provider : '';
  return r.ok ? r.result : null;
}
async function checkLive() {
  try { const r = await fetch('/api/ai'); if (r.ok) { const j = await r.json(); S.ai.live = !!j.live; S.ai.providers = j.providers; } } catch {}
  renderCrew(); askSummary();
}
const sumKey = () => st.alerts.map(a => a.id + a.sev + a.frames.length).join() + st.entities.length;
let sumTimer;
function askSummary() { // one model call per distinct picture, and only while paused
  clearTimeout(sumTimer); const k = sumKey(); if (!isLive() || S.playing || S.sums[k]) return;
  sumTimer = setTimeout(async () => { const r = await ai('summary', { context: context(st) }); if (typeof r?.text === 'string' && groundAnswer(st, r, { needClaims: false }).level === 'verified') { S.sums[k] = r.text.trim(); if (k === sumKey()) renderSummary(); } }, 1200);
}

/* ---------- drones and shared state ---------- */
const fleet = () => [...DRONES, ...T.doc.drones].map((d, i) => ({ ...d, n: i + 1, color: PAL[i % PAL.length] }));
let FL = {};
const drone = id => FL[id] || { id, name: 'Drone', n: '', color: '#54668a' };
function compose() { // scripted drones + added drones + added frames, in one time order
  const h = S.all[S.head], pick = S.all[S.sel]?.id;
  S.all = [...scenario(), ...T.doc.drones.flatMap(patrol), ...T.doc.frames.map(f => ({ ...f })), ...S.local].sort((a, b) => a.t - b.t); attach(S.all, FOOTAGE);
  if (h) { const i = S.all.findLastIndex(f => f.t <= h.t); S.head = Math.max(0, i); const j = S.all.findIndex(f => f.id === pick); S.sel = j < 0 ? S.head : Math.min(j, S.head); }
}
let sig = '', ruleSig = JSON.stringify(DEFAULTS);
function sync() {
  const d = T.doc; FL = Object.fromEntries(fleet().map(x => [x.id, x]));
  S.status = Object.fromEntries(Object.entries(d.status).map(([k, v]) => [k, v.s])); S.why = Object.fromEntries(Object.entries(d.status).filter(([, v]) => v.reason).map(([k, v]) => [k, v.reason])); S.trusted = new Set(Object.keys(d.trusted)); S.rules = { ...DEFAULTS, ...d.rules };
  const x = JSON.stringify([d.drones, d.frames]); if (x !== sig) { sig = x; compose(); }
  const r = JSON.stringify(d.rules); if (r !== ruleSig) { ruleSig = r; if (!$('rules').contains(document.activeElement)) buildRules(); }
  render(); renderTeam(); noteList();
}
/** Where every drone is at the moment on screen. */
function positions() {
  const now = cur().t; return fleet().map(d => { const f = [...st.frames].reverse().find(x => x.drone === d.id && x.t <= now), flying = !!f && now - f.t <= 20; const pf = [...st.frames].reverse().find(x => x.drone === d.id && x.t <= now && picture(x)); return { ...d, f, pf, flying, zone: flying ? f.zone : 'dock' }; });
}

/* ---------- core ---------- */
let bld = null; // the builder keeps the agents' memory, so playing forward costs one frame per step; seeking back, new rules or a trusted visitor start again
function rebuild() { const t0 = performance.now(); bld = syncBuild(bld, S.all, S.head + 1, S.rules, S.trusted); st = bld.state; S.buildMs = performance.now() - t0; }
function set(el, html) { // swap markup without losing keyboard focus
  if (el._h === html) return; const k = el.contains(document.activeElement) && document.activeElement.dataset.k, top = el.querySelector('.alist')?.scrollTop;
  el.innerHTML = el._h = html; if (k) el.querySelector(`[data-k="${CSS.escape(k)}"]`)?.focus({ preventScroll: true }); if (top) { const l = el.querySelector('.alist'); if (l) l.scrollTop = top; }
}
const NAV = { overview: 'Overview', live: 'Live Monitoring', fleet: 'Drone Fleet', alerts: 'Security Alerts', footage: 'Footage Intelligence', common: 'Common Points', agents: 'AI Agent Activity', reports: 'Shift Reports', settings: 'Settings' };
const VIEWS = Object.keys(NAV);
const HOME = { top: 'overview', alerts: 'alerts', live: 'live', crew: 'agents', common: 'common', ents: 'common', askform: 'footage', frames: 'footage', fleet: 'fleet', team: 'settings', rules: 'settings' };
function menu(open) { $('side').classList.toggle('open', open); $('side').nextElementSibling.hidden = !open; document.querySelector('.top .menu').setAttribute('aria-expanded', open); }
let toastTimer;
function toast(msg) { // a popover sits in the top layer, so the message is also visible above an open dialog
  const t = $('toast'); if (!t) return; t.textContent = msg; if (t.showPopover) { if (!t.matches(':popover-open')) t.showPopover(); } else t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { if (t.hidePopover) { if (t.matches(':popover-open')) t.hidePopover(); } else t.hidden = true; }, 5000);
}
/* Undo: only the operator's own shared-state actions that have an exact inverse among the existing ops (status, take, trust). It never navigates. */
const UNDO = makeStack();
function renderUndo() { const b = $('undo'); if (!b) return; const e = UNDO.peek(); b.hidden = !e; if (e) { b.title = `Undo ${e.text}`; b.setAttribute('aria-label', `Undo ${e.text}`); } }
function act(op) { // every operator action goes through here, so the last one can be reversed
  const u = inverseOf(op, T.doc, T.me), m = teamAct(op);
  if (m) toast(m === 'read-only link' ? 'This link is read-only, so you cannot change alerts.' : `Not done: ${m}.`); else if (u) { UNDO.push(u); renderUndo(); }
  return m;
}
function undo() {
  const e = UNDO.peek(); if (!e) return toast('Nothing to undo.');
  UNDO.pop(); renderUndo();
  if (!stillApplies(e, T.doc)) return toast(`Not undone: someone else changed that since ${e.text}.`);
  const m = e.inverse.op === 'trust' ? (reRule(() => teamAct(e.inverse)), '') : teamAct(e.inverse);
  toast(m ? `Not undone: ${m}.` : `Undid ${e.text}.`);
}
function showView(v, push = true) {
  if (!VIEWS.includes(v)) v = 'overview'; S.view = v;
  document.querySelectorAll('.view').forEach(e => e.hidden = e.dataset.view !== v);
  document.querySelectorAll('.nav-item').forEach(b => { const on = b.dataset.v === v; b.classList.toggle('on', on); on ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'); });
  $('crumb').textContent = NAV[v]; document.title = NAV[v] + ' - Nightjar'; menu(false);
  if (push && location.hash !== routeHash(v)) history.pushState(null, '', routeHash(v)); // a real history entry, so Back and Forward step through the pages
  if (st) { render(); } if (v === 'agents') loadEval(); window.scrollTo(0, 0);
}
function page(id) { const v = HOME[id] || 'overview'; if (S.view !== v) showView(v); const e = $(id); if (id !== 'top' && e) e.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' }); if (id === 'askform') $('askq').focus({ preventScroll: true }); }
const VR = {
  overview: () => [renderAttn, renderScen],
  live: () => [renderCam, renderMap, renderLiveSide, renderStrip, renderTransport, renderDet],
  fleet: () => [renderFleet, renderMlog],
  alerts: () => [renderAlerts],
  footage: () => [renderIndex],
  common: () => [renderCommon, renderEnts, renderLog],
  agents: () => [renderCrew, renderTrace, renderReal, renderEval],
  reports: () => [renderReport],
  settings: () => [renderHits],
}; // only the view on screen is redrawn
function render() { rebuild(); renderSummary(); VR[S.view]().forEach(f => f()); askSummary(); }
function view() { VR[S.view]().forEach(f => f()); } // selection changed only
function go(i) { i = Math.max(0, Math.min(S.all.length - 1, i)); S.sel = i; if (i > S.head) { S.head = i; render(); } else view(); }
function goId(id) { const i = S.all.findIndex(f => f.id === id); if (i >= 0) go(i); }
function step() { if (S.head >= S.all.length - 1) return pause(); S.head++; S.sel = S.head; render(); announce(); }
function play() { if (S.head >= S.all.length - 1) { S.head = S.sel = 0; } S.playing = true; S.sel = S.head; clearInterval(timer); timer = setInterval(step, 1700 / S.speed); render(); }
function pause() { S.playing = false; clearInterval(timer); render(); }

const isClosed = id => S.status[id] === 'res' || S.status[id] === 'fp';
function renderSummary() {
  $('summary').textContent = S.sums[sumKey()] || summarize(st);
  const fl = positions(), open = st.alerts.filter(a => !isClosed(a.id)), crit = open.filter(a => a.sev === 'critical').length, inv = open.filter(a => S.status[a.id] === 'ack' || T.doc.owner[a.id]).length;
  const det = st.frames.reduce((n, f) => n + f.reports.detector.objects.filter(o => ['person', 'vehicle', 'animal'].includes(o.group)).length, 0);
  set($('kpis'), [
    ['il-drone', fl.length, 'Total Drones', 'In the fleet, flying or docked.', 't-blue', ''],
    ['il-radar', fl.filter(d => d.flying).length, 'Active Drones', 'Flew within the last 20 minutes.', 't-green', ''],
    ['il-camera', det, 'Total Detections', 'People, vehicles and animals named so far.', 't-yellow', '', 'The Detector agent named these across the frames so far. Most come from scripted descriptions or stored boxes, not live detection.'],
    ['il-shield', crit, 'Critical Alerts', 'Open, highest severity.', 't-coral', crit ? 'hot' : ''],
    ['il-pin', inv, 'Active Incidents', 'Open, acknowledged or taken.', 't-sky', ''],
  ].map(([ic, v, t, h, c, x, tip]) => `<div class="stat ${c} ${x}" ${tip ? `title="${esc(tip)}"` : ''}><span class="si">${sv(ic, '')}</span><div><b>${v}</b><h3>${t}</h3><small>${h}</small></div></div>`).join(''));
  const n = $('navAlerts'); n.hidden = !open.length; n.textContent = open.length;
  renderWelcome(crit, open.length);
}
const WK = { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' };
function renderWelcome(crit = st.alerts.filter(a => !isClosed(a.id) && a.sev === 'critical').length, open = st.alerts.filter(a => !isClosed(a.id)).length) {
  const h = new Date().getHours(), nm = T.me.name ? ', ' + T.me.name : '';
  $('hello').textContent = (h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening') + nm;
  $('when').textContent = new Date().toLocaleString([], WK);
  const dot = document.querySelector('.mstat .dot'); dot.className = 'dot ' + (crit ? 'bad' : open ? 'warn' : 'ok');
  $('mstat').textContent = `Replaying a recorded night: shot ${S.sel + 1} of ${S.all.length}, ${clock(cur().t)}. ${S.playing ? 'Playing.' : 'Paused.'} ${open ? open + ' open alert' + (open > 1 ? 's' : '') + '.' : 'No open alerts.'}`;
}
const alertRow = a => `<button class="arow ${a.sev}" data-act="alert" data-v="${esc(a.id)}" data-k="ar${esc(a.id)}"><i></i><div><b>${RULES[a.rule].name}</b><small>${cap1(a.zone)}, ${clock(a.t)}, ${a.drones.map(d => esc(drone(d).name)).join(' and ')}</small></div><span class="sevb sev-${a.sev}">${cap(a.sev)}</span></button>`;
const openAlerts = () => st.alerts.filter(a => !isClosed(a.id)).sort((a, b) => SEV.indexOf(b.sev) - SEV.indexOf(a.sev) || a.t - b.t);
const quiet = t => `<p class="empty">${sv('il-shield')}${t}</p>`;
function renderAttn() { set($('attn'), openAlerts().slice(0, 5).map(alertRow).join('') || quiet('All quiet. No open alerts.')); }
const cur = () => S.all[S.sel];


const cap1 = z => cap(ZONES[z]);
/** Boxes to draw for a frame: stored ones for footage, the browser detector's own for uploads. */
const boxList = (f, t) => f.image ? (f.det?.boxes || []).map(x => ({ k: x.label, b: x.box, s: x.score })) : boxes(f, t);
function drawBoxes() {
  const f = cur(), v = $('clip'), t = v.hidden ? 0 : still && v.paused ? posterTime(f) : v.currentTime, seen = {};
  const html = boxList(f, t).map(({ k, b, s }) => { const first = !seen[k]; seen[k] = 1; return `<div class="box ${b[0] > .7 ? 'flip' : ''} ${b[1] < .07 ? 'in' : ''}" style="left:${b[0] * 100}%;top:${b[1] * 100}%;width:${b[2] * 100}%;height:${b[3] * 100}%">${first ? `<span>${k}${s != null ? ' ' + Math.round(s * 100) + '%' : ''}</span>` : ''}</div>`; }).join('');
  if ($('boxes')._h !== html) $('boxes').innerHTML = $('boxes')._h = html;
}
(function loop() { requestAnimationFrame(loop); if (st && !document.hidden && !$('clip').hidden) drawBoxes(); })();
function renderCam() {
  const f = cur(), v = $('clip'), img = $('photo'), pic = picture(f), key = f.id;
  if (shown !== key) {
    shown = key; img.hidden = isClip(f) || !pic; v.hidden = !isClip(f);
    if (isClip(f)) { v.poster = pic; v.src = clipSrc(f); if (!still) v.play().catch(() => {}); } else { v.pause(); v.removeAttribute('src'); if (pic) img.src = pic; }
  }
  $('cam').setAttribute('aria-label', f.text);
  const hit = f.alerts.length > 0;
  set($('hud'), `<div class="hud-top"><i style="background:${drone(f.drone).color}"></i><b>${clock(f.t)}</b><span>${cap1(f.zone)}, ${esc(drone(f.drone).name)}</span></div><div class="hud-r"><span class="hud-st ${hit ? 'alert' : ''}">${hit ? 'Alert' : 'Clear'}</span><span>${f.alt} m</span><span class="${f.battery <= S.rules.batteryMin ? 'warn' : ''}">${f.battery}%</span></div>${pic ? '' : `<p class="nopic">${esc(f.text)}</p>`}${f.audio ? '<button class="playsnd" data-act="clip" data-k="clip">Play sound</button>' : ''}`);
  set($('tiles'), positions().filter(d => d.id !== f.drone && d.pf).slice(0, 4).map(d => `<button data-act="look" data-v="${d.pf.id}" data-k="t${d.id}" style="--c:${d.color}" aria-label="${esc(d.name)}, ${clock(d.pf.t)}"><img src="${picture(d.pf)}" alt=""><span>${esc(d.name)}, ${clock(d.pf.t)}</span></button>`).join(''));
  set($('objs'), objChips(f, 8) || '<span class="dim">Nothing detected</span>');
  drawBoxes();
}
const objChips = (f, n) => [...new Map(f.reports.detector.objects.map(o => [o.label, o])).values()].slice(0, n).map(o => `<span class="${esc(o.group)}">${esc(o.label)}</span>`).join('');
function renderLiveSide() {
  const f = cur(), i = st.frames.findIndex(x => x.id === f.id), recent = st.frames.slice(Math.max(0, i - 5), i + 1).reverse();
  set($('recent'), recent.map(x => `<button class="rrow ${x.id === f.id ? 'on' : ''}" data-act="look" data-v="${esc(x.id)}" data-k="rc${esc(x.id)}"><time>${clock(x.t)}</time><div><b>${esc(x.reports.detector.objects.length ? [...new Set(x.reports.detector.objects.map(o => o.label))].slice(0, 3).join(', ') : 'Nothing detected')}</b><small>${cap1(x.zone)}, ${esc(drone(x.drone).name)}</small></div>${x.sev >= 0 ? `<span class="sevb sev-${SEV[Math.max(0, Math.min(3, x.sev))] || 'low'}">Alert</span>` : ''}</button>`).join('') || '<p class="empty">Nothing yet</p>');
  set($('liveal'), openAlerts().slice(0, 4).map(alertRow).join('') || quiet('No open alerts.'));
  const r = f.reports, x = S.crew[f.id] || {};
  set($('lagents'), CREW.map(({ id, name }) => { const [c, t] = agentState(id, f); return `<div class="mag">${sv(AGI[id], '')}<div><b>${name}</b><small>${esc(x[id] && x[id] !== 'wait' && x[id].say ? x[id].say : r[id].tag)}</small></div><span class="st ${c}">${t}</span></div>`; }).join(''));
}
function snapshot() {
  const c = document.createElement('canvas'), el = $('clip').hidden ? $('photo') : $('clip'); c.width = 640; c.height = 384;
  try { c.getContext('2d').drawImage(el, 0, 0, 640, 384); return c.toDataURL('image/jpeg', .8); } catch { return ''; }
}
/** What the Detector agent is shown: a close-up of whatever the object detector boxed, because people are tiny from the air. */
function closeUp() {
  const f = cur(), el = $('clip').hidden ? $('photo') : $('clip'), bs = boxList(f, $('clip').hidden ? 0 : $('clip').currentTime); if (!bs.length) return { image: snapshot(), zoomed: false };
  const u = l => { const x = Math.min(...l.map(q => q.b[0])), y = Math.min(...l.map(q => q.b[1])); return [x, y, Math.max(...l.map(q => q.b[0] + q.b[2])) - x, Math.max(...l.map(q => q.b[1] + q.b[3])) - y]; };
  let b = u(bs); if (b[2] > .6 || b[3] > .8) b = (bs.find(q => q.k === 'Person') || bs[0]).b;
  const W = el.videoWidth || el.naturalWidth, H = el.videoHeight || el.naturalHeight, s = Math.min(H, Math.max(b[2] * W * 1.4, b[3] * H * 1.4, 110)), x = Math.max(0, Math.min(W - s, (b[0] + b[2] / 2) * W - s / 2)), y = Math.max(0, Math.min(H - s, (b[1] + b[3] / 2) * H - s / 2));
  const c = document.createElement('canvas'); c.width = c.height = 512;
  try { c.getContext('2d').drawImage(el, x, y, s, s, 0, 0, 512, 512); return { image: c.toDataURL('image/jpeg', .9), zoomed: true }; } catch { return { image: '', zoomed: false }; }
}
function renderVoice() { const b = $('voice'); b.hidden = !canSpeak; b.innerHTML = S.voice ? I.vol : I.mute; b.title = S.voice ? 'Voice on' : 'Voice off'; b.setAttribute('aria-label', b.title); b.setAttribute('aria-pressed', S.voice); $('vstate').textContent = !canSpeak ? 'This browser cannot speak.' : S.voice ? 'On. New alerts are read aloud.' : 'Off.'; $('vbtn').textContent = S.voice ? 'Turn off' : 'Turn on'; $('vbtn').disabled = !canSpeak; }
function announce() { const r = cur().reports; if (S.voice && r?.output.speak) { chime(r.master.sev); speak(r.output.speak); } }

/* ---------- agent team ---------- */
let crewFrame = null;
const AGI = { detector: 'ag-detector', identifier: 'ag-identifier', tracker: 'ag-tracker', verifier: 'ag-verifier', master: 'ag-master', output: 'ag-output' };
/** [class, label] for one agent on one frame, from the rule reports. A running AI call overrides it. */
function agentState(id, f) {
  const r = f.reports, x = S.crew[f.id] || {}, n = (c, w) => `${c} ${w}`;
  if (S.busy === f.id && x[id] === 'wait') return ['run', 'Running'];
  if (id === 'detector') return r.detector.objects.length ? ['ok', n(r.detector.objects.length, 'found')] : ['idle', 'Nothing seen'];
  if (id === 'identifier') return r.identifier.found.length ? ['ok', n(r.identifier.found.length, 'matched')] : ['idle', 'No match'];
  if (id === 'tracker') return r.tracker.tracks.length ? ['ok', n(r.tracker.tracks.length, 'tracked')] : ['idle', 'No tracks'];
  if (id === 'verifier') return r.verifier.findings.length ? ['flag', n(r.verifier.findings.length, 'flagged')] : ['ok', 'Cleared'];
  if (id === 'master') return /raise/.test(r.master.decision) ? ['alert', 'Raised alert'] : /update/.test(r.master.decision) ? ['flag', 'Updated alert'] : ['ok', 'No alert'];
  return ['ok', 'Reported'];
}
function renderCrew() {
  const f = cur(), r = f.reports, x = S.crew[f.id] || {}, sev = x.master?.severity && x.master.decision === 'raise' ? x.master.severity : /raise|update/.test(r.master.decision) ? r.master.sev : '';
  const arrow = '<div class="arr" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 12h15M13 6l6 6-6 6"/></svg></div>';
  const node = ({ id, name, job }, i) => { const [c, t] = agentState(id, f); return `<div class="node ${id} ${id === 'master' && sev ? (/high|critical/.test(sev) ? 'alert' : 'medium') : ''} ${S.busy === f.id && x[id] === 'wait' ? 'wait' : ''}" title="${esc(x[id]?.say || r[id].say)}"><span class="num">Step ${i + 1}</span>${sv(AGI[id])}<b>${name}</b><span class="st ${c}">${t}${x[id]?.say ? ' · AI' : ''}</span><span class="job">${job}</span><p>${x[id] === 'wait' ? '...' : esc(x[id]?.say || r[id].tag)}</p></div>`; };
  set($('crew'), `<div class="sh"><h2>Workflow for ${clock(f.t)}, ${cap1(f.zone)}</h2><button class="btn icon" data-act="crewsay" data-k="cs" aria-label="Hear report" title="Hear report">${I.vol}</button><button class="btn" data-act="crew" data-k="cr" ${S.busy ? 'disabled' : ''}>${S.busy ? 'Running' : 'Run again'}</button></div><div class="flow">${CREW.map((c, i) => (i ? arrow : '') + node(c, i)).join('')}</div>`);
  if (crewFrame !== f.id) { crewFrame = f.id; pulse(); }
}
function pulse() { if (!still) document.querySelectorAll('.node').forEach((e, i) => e.animate([{ transform: 'translateY(-6px)' }, { transform: 'none' }], { duration: 600, delay: i * 120 })); }
async function runCrew() {
  const f = cur(), r = f.reports; if (S.busy) return;
  if (!isLive()) { pulse(); toast('The AI agents are not connected on this deployment, so the rule-based results stay. Nothing to run.'); return; }
  if (S.playing) pause();
  const x = S.crew[f.id] = {}; S.busy = f.id;
  const frame = `${f.id} ${clock(f.t)} at ${ZONES[f.zone]}, altitude ${f.alt} m, battery ${f.battery}%, drone ${f.dock}. Sensor note: ${f.text}`, ctx = context(st);
  const go = async (role, reports, extra = {}) => {
    x[role] = 'wait'; renderCrew(); const t0 = performance.now(), a = await ai('agent', { role, frame, reports, context: ctx, facts: r[role].say, ...extra });
    x[role] = typeof a?.say === 'string' && grounded(a.say, st, `${frame} ${reports} ${r[role].say}`, r[role].say) ? a : { }; // wording that names something not in the footage is dropped for the rule report (S.ms[f.id] ||= {})[role] = Math.round(performance.now() - t0); renderCrew(); return `${role}: ${x[role].say || r[role].say}`; // an agent that fails hands over its rule report
  };
  try {
    const d = await go('detector', '', { frame: `${f.id} ${clock(f.t)} at ${ZONES[f.zone]}`, context: '', ...(picture(f) ? closeUp() : {}) });
    const [i, t] = await Promise.all([go('identifier', d), go('tracker', d)]);
    const v = await go('verifier', [d, i, t, `rules: ${r.verifier.say}`].join('\n'));
    const m = await go('master', [d, i, t, v].join('\n'));
    await go('output', m);
    if (S.voice) speak(x.output.speak || r.output.speak);
  } finally { S.busy = null; renderCrew(); }
}
function renderMap() {
  const m = $('map'), was = Object.fromEntries([...m.querySelectorAll('.drone')].map(g => [g.dataset.d, g.style.transform]));
  set(m, mapSVG(st, cur(), Math.min(S.sel, S.head), S.focus, S.f.zone, positions()));
  if (!still) m.querySelectorAll('.drone').forEach(g => { const to = g.style.transform, from = was[g.dataset.d]; if (from && from !== to) { g.style.transition = 'none'; g.style.transform = from; g.getBoundingClientRect(); g.style.transition = ''; g.style.transform = to; } });
}
const ago = m => m == null ? 'Not seen yet' : m < 1 ? 'Seen now' : m < 60 ? `Seen ${m} min ago` : `Seen ${Math.round(m / 60)} h ago`;
const dstate = d => !d.f ? ['offline', 'Offline', `Not started. First flight at ${clock(d.t ?? 0)}`, 'No flight yet at this point in the night.'] : d.flying ? ['active', 'Active', 'On patrol', ''] : d.f.battery < 100 ? ['charging', 'Charging', 'Back at the dock', 'Docked with less than a full battery at its last flight. The recording has no charger signal, so this is inferred.'] : ['idle', 'Idle', 'Back at the dock', ''];
function renderFleet() {
  const shots = d => st.frames.filter(f => f.drone === d.id).length, low = S.rules.batteryMin;
  const route = d => (d.route || [...new Set(st.frames.filter(f => f.drone === d.id).map(f => f.zone))]).map(z => `<span>${cap1(z)}</span>`).join('') || '<span>None yet</span>';
  set($('fleet'), positions().map(d => { const [c, t, m, why] = dstate(d), b = d.f ? d.f.battery : 100; return `<article class="dr" style="--c:${d.color}"><div class="dr-h">${sv('il-drone')}<div><h3>${esc(d.name)}</h3><small>${shots(d)} shots</small></div><span class="st ${c}" ${why ? `title="${esc(why)}"` : ''}>${t}</span></div>
    <dl class="dr-g"><div class="wide"><dt>Battery ${b}%</dt><dd><div class="bat-b" role="img" aria-label="Battery ${b}%"><i class="${b <= low ? 'low' : b < 40 ? 'mid' : ''}" style="width:${b}%"></i></div></dd></div><div><dt>Altitude</dt><dd>${d.flying ? d.f.alt + ' m' : 'On the ground'}</dd></div><div><dt>Location</dt><dd>${d.flying ? cap1(d.zone) : d.f ? 'Dock' : 'Dock'}</dd></div><div class="wide"><dt>Mission</dt><dd>${esc(m)}${d.flying ? ', ' + cap1(d.zone) : ''}</dd></div><div class="wide"><dt>Patrol route</dt><dd class="route">${route(d)}</dd></div></dl>
    <div class="dr-f"><button class="thumb" data-act="look" data-v="${d.f?.id || ''}" data-k="fl${d.id}" ${d.f ? '' : 'disabled'} aria-label="Open ${esc(d.name)} camera">${d.pf ? `<img src="${picture(d.pf)}" alt="">` : ''}</button><span class="sp"><small>${ago(d.f ? Math.max(0, S.all[S.sel].t - d.f.t) : null)}</small></span>${d.fixed ? '' : `<button class="btn sm danger" data-act="dropDrone" data-v="${d.id}" data-k="dd${d.id}" aria-label="Remove ${esc(d.name)}">Remove</button>`}</div></article>`; }).join('') + (T.doc.drones.length < 6 ? `<button class="dr add" data-act="addDrone" data-k="ad">${sv('il-drone')}<b>Add a drone</b><small>It replays sample footage on a route you pick.</small></button>` : ''));
  set($('cover'), coverage(st, Object.keys(ZONES)).map(c => `<div><b>${cap1(c.zone)}</b><span class="dots">${c.drones.map(d => `<i style="background:${drone(d).color}" title="${esc(drone(d).name)}">${drone(d).n}</i>`).join('')}</span><small class="${c.ago == null || c.ago > 120 ? 'late' : ''}">${ago(c.ago)}</small></div>`).join(''));
}
function renderCommon() {
  const l = commonPoints(st), side = x => { const f = st.byId[x.id], d = drone(x.drone); return `<button data-act="frame" data-v="${x.id}" data-k="cp${x.id}" style="--c:${d.color}">${picture(f) ? `<img src="${picture(f)}" alt="">` : `<span class="noimg">${esc(f.text)}</span>`}<span>${esc(d.name)}</span></button>`; };
  set($('common'), l.map(c => `<article class="cp"><div class="pair">${side(c.a)}<em>${c.gap < 1 ? 'same minute' : c.gap < 120 ? c.gap + ' min' : Math.round(c.gap / 60) + ' h'}</em>${side(c.b)}</div><div class="cb"><div><h3>${esc(c.label)}</h3><p class="dim">${c.same ? `Both at ${ZONES[c.a.zone]}` : `${cap1(c.a.zone)}, then ${ZONES[c.b.zone]}`}</p></div><button class="btn sm" data-act="path" data-v="${c.id}" data-k="pt${c.id}">${S.focus === c.id ? 'Hide path' : 'Show path'}</button></div></article>`).join('') || `<p class="empty">${sv('il-pin')}Nothing yet. Play on, or add a drone.</p>`);
}
function renderStrip() { drawStrip($('over'), S.all, st, S.head, S.sel, drone); const e = $('strip'); e.setAttribute('aria-valuemax', S.all.length); e.setAttribute('aria-valuenow', S.sel + 1); e.setAttribute('aria-valuetext', describe(cur())); }
const ic = d => `<svg class="i" viewBox="0 0 24 24">${d}</svg>`;
const I = { vol: ic('<path d="M4 10v4h4l5 4V6L8 10zM16 9a4 4 0 0 1 0 6M18.500 6.500a8 8 0 0 1 0 11"/>'), mute: ic('<path d="M4 10v4h4l5 4V6L8 10zM17 10l4 4M21 10l-4 4"/>'), plus: ic('<path d="M12 5v14M5 12h14"/>'), check: ic('<path d="M5 12l5 5 9-10"/>'), play: '<svg viewBox="0 0 16 16"><path d="M4 2l10 6-10 6z"/></svg>', pause: '<svg viewBox="0 0 16 16"><path d="M3 2h4v12H3zM9 2h4v12H9z"/></svg>', step: '<svg viewBox="0 0 16 16"><path d="M3 2l8 6-8 6zM11.5 2H14v12h-2.500z"/></svg>', back: '<svg viewBox="0 0 16 16"><path d="M13 2L5 8l8 6zM2 2h2.500v12H2z"/></svg>' };
function renderTransport() {
  const end = S.head >= S.all.length - 1;
  set($('transport'), `<button class="btn icon" data-act="restart" data-k="rs" aria-label="Back to start" title="Back to start">${I.back}</button><button class="btn icon play" data-act="play" data-k="pl" aria-label="${S.playing ? 'Pause' : 'Play'}" title="${S.playing ? 'Pause' : 'Play'} (space)">${S.playing ? I.pause : I.play}</button><button class="btn icon" data-act="step" data-k="st" aria-label="Next frame" title="Next frame" ${end ? 'disabled' : ''}>${I.step}</button>
  <button class="btn icon txt" data-act="speed" data-v="${{ .5: 1, 1: 2, 2: 4, 4: .5 }[S.speed]}" data-k="sp" aria-label="Speed ${S.speed}x" title="Speed">${S.speed}x</button>
  <span class="pos">${S.sel + 1} / ${S.all.length}</span><button class="btn icon" data-act="inject" data-k="in" aria-label="Add a frame" title="Add a frame">${I.plus}</button>`);
}
const tint = id => PAL[[...String(id)].reduce((h, c) => h + c.charCodeAt(0), 0) % PAL.length], initial = n => (String(n || '?').trim()[0] || '?').toUpperCase();
const people = () => Object.entries(T.doc.people).map(([id, p]) => ({ id, ...p })).filter(online).sort((a, b) => (b.id === T.me.id) - (a.id === T.me.id));
const when = t => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' d ago'; };
function renderTeam() {
  const l = people(), av = p => `<i style="background:${tint(p.id)}" title="${esc(p.name)}">${esc(initial(p.name))}</i>`;
  set($('who'), T.room ? l.slice(0, 4).map(av).join('') : '');
  set($('team'), `<div class="tc"><h3>${T.room ? 'Here now' : 'Just you'}</h3>${T.room ? l.map(p => `<p class="pp">${av(p)}${esc(p.name)}${p.id === T.me.id ? ' (you)' : ''}${T.role === 'owner' && p.id !== T.me.id && p.role !== 'owner' ? ` <button class="link" data-act="kick" data-v="${esc(p.id)}" title="Stop this person's access. They can rejoin with an invite link unless you also cancel all links.">Remove</button>` : ''}</p>`).join('') : '<p class="dim">Invite people to take alerts, add notes, add drones and change rules with you.</p>'}${T.error ? `<p class="late">${esc(T.error)}</p>` : ''}<button class="btn primary sm" data-act="invite" data-k="inv">${T.room ? 'Copy link' : 'Invite people'}</button></div><div class="tc feed"><h3>Activity</h3>${T.doc.feed.slice(0, 8).map(f => `<p><b>${esc(f.by)}</b> ${esc(f.text)}<small>${when(f.at)}</small></p>`).join('') || '<p class="dim">Changes show up here.</p>'}</div>`);
}
const SVT = { ack: 'Acknowledged', res: 'Resolved', fp: 'False positive' };
function renderAlerts() {
  const l = [...st.alerts], done = l.filter(a => isClosed(a.id)), open = l.filter(a => !isClosed(a.id)), base = S.tab === 'open' ? open : done, show = S.sevf ? base.filter(a => a.sev === S.sevf) : base;
  const row = a => {
    const s = S.status[a.id], o = S.opinion[a.id], k = esc(a.id), pic = picture(st.byId[a.frames[0]]), own = T.doc.owner[a.id], nn = T.doc.notes[a.id]?.length, by = T.doc.status[a.id]?.by, v = a.verify || {};
    const line = s === 'fp' ? `<p class="own">False positive${by ? ' by ' + esc(by) : ''}${S.why[a.id] ? ': ' + esc(S.why[a.id]) : ''}</p>` : s ? `<p class="own">${SVT[s]}${by ? ' by ' + esc(by) : ''}</p>` : '';
    const who = own && !isClosed(a.id) ? `<p class="own"><i style="background:${tint(own.id)}">${esc(initial(own.name))}</i>${own.id === T.me.id ? 'You are' : esc(own.name) + ' is'} on it</p>` : '';
    const life = isClosed(a.id) ? `<button class="btn sm" data-act="reopen" data-v="${k}" data-k="r${k}">Reopen</button>` : `${s === 'ack' ? '' : `<button class="btn primary sm" data-act="ack" data-v="${k}" data-k="k${k}">Acknowledge</button>`}<button class="btn success sm" data-act="res" data-v="${k}" data-k="r${k}">Resolve</button><button class="btn sm" data-act="fpOpen" data-v="${k}" data-k="p${k}">False positive</button>`;
    const more = `<button class="btn sm" data-act="why" data-v="${k}" data-k="w${k}">Why was this raised?</button>${isClosed(a.id) ? '' : `<button class="btn sm" data-act="take" data-v="${k}" data-k="a${k}">${!own ? 'Take it' : own.id === T.me.id ? 'Let go' : 'Take over'}</button><button class="btn sm" data-act="notes" data-v="${k}" data-k="n${k}">${nn ? `Notes ${nn}` : 'Note'}</button>${o ? '' : `<button class="btn sm" data-act="opinion" data-v="${k}" data-k="o${k}">Double-check</button>`}`}`;
    return `<article class="al ${a.sev} ${s || ''}"><button class="shot" data-act="alert" data-v="${k}" data-k="h${k}" aria-label="Open in live view">${pic ? `<img src="${pic}" alt="Evidence frame" loading="lazy">` : `<span class="noimg">${esc(st.byId[a.frames[0]].text)}</span>`}</button><div class="alb"><div class="meta"><span class="sevb sev-${a.sev}">${cap(a.sev)}</span><code class="inc" title="Incident ID">${incidentId(a.id)}</code><span class="vf ${v.level || ''}" title="${esc(v.need || 'How well this alert is backed up')}">${esc(v.label || '')}</span></div><h3><span class="t">${RULES[a.rule].name}</span>${a.drones.length > 1 ? `<span class="two2">${a.drones.length} drones agree</span>` : ''}</h3><div class="afacts"><span>Time <b>${clock(a.t)}</b></span><span>Location <b>${cap1(a.zone)}</b></span><span>Drone <b>${a.drones.map(d => esc(drone(d).name)).join(', ') || 'None'}</b></span><span>Rule score <b>${a.conf}</b></span></div>${line}${who}<p class="do"><small>Recommended action</small>${o ? (o === 'wait' ? 'Checking' : `${esc(o.verdict)}. ${esc(o.action)} <small class="dim">${o.by === 'model' ? 'Model opinion' : 'Rule check'}</small>${o.check && o.check.agrees === false ? `<small class="warn">${esc(o.check.note)}</small>` : ''}`) : esc(a.action)}</p>${v.need && !isClosed(a.id) ? `<p class="need">${esc(v.need)}</p>` : ''}<div class="acts">${life}</div><div class="acts sub">${more}</div></div></article>`;
  };
  const ordered = [...show].sort((a, b) => !!S.status[a.id] - !!S.status[b.id] || SEV.indexOf(b.sev) - SEV.indexOf(a.sev) || a.t - b.t);
  const chip = sv_ => `<button class="chip" data-act="sevf" data-v="${sv_}" data-k="sv${sv_}" aria-pressed="${S.sevf === sv_}"><span class="sevb sev-${sv_}" style="margin-right:6px">${cap(sv_)}</span>${base.filter(a => a.sev === sv_).length}</button>`;
  set($('alerts'), `<div class="fbar"><div class="seg"><button data-act="tab" data-v="open" data-k="to" aria-pressed="${S.tab === 'open'}">Open ${open.length}</button><button data-act="tab" data-v="done" data-k="td" aria-pressed="${S.tab === 'done'}">Closed ${done.length}</button></div><span class="sp"></span>${[...SEV].reverse().map(chip).join('')}</div><div class="alist">${ordered.map(row).join('') || quiet(S.tab === 'open' ? (S.sevf ? 'No open ' + S.sevf + ' alerts.' : 'All quiet. No open alerts.') : 'Nothing closed yet.')}</div>`);
}
const srcLabel = k => SOURCES[k]?.label || k;
/** The "why" drawer: everything here was recorded by the agents when the alert was raised. */
/** The Master's reading of an alert: what level of certainty, which agents disagree, and a step-by-step timeline of who said what and what wrote it. */
function decisionHtml(e, o) {
  const d = e.decision, li = l => l.map(x => `<li>${esc(x)}</li>`).join('');
  const steps = e.agents.map(g => `<li class="tl-s"><b>${g.agent}</b><span>${esc(g.said || 'nothing to report')}</span><small>${g.agent === 'Detector' ? 'Input: ' + esc(g.source || 'unknown') : 'Rules (deterministic)'}</small></li>`).join('');
  return `<h3>The Master's decision</h3><p><span class="dlv ${d.level}">${esc(d.label)}</span> <small class="dim">Decided by deterministic rules${d.locked ? ', locked: a model cannot dismiss it' : ''}</small></p><p>${esc(d.why)}</p><p class="dim">Evidence: <b>${esc(d.quality.level)}</b>, ${esc(d.quality.why)}.</p>
  ${(() => { const c = d.context, bits = []; if (c?.history.earlierAlerts.length) bits.push(`Earlier today the same ${c.history.earlierAlerts.length > 1 ? 'parties were' : 'party was'} raised for: ${c.history.earlierAlerts.map(x => esc(RULE_NAME(x.rule)) + ' at ' + clock(x.t)).join(', ')}.`); if (c?.history.priorVisits) bits.push(`${c.history.priorVisits} earlier sighting${c.history.priorVisits > 1 ? 's' : ''} before this alert.`); if (c?.corroboration.drones.length) bits.push(`Also covered by ${c.corroboration.drones.map(x => esc(drone(x).name)).join(' and ')} within ${WINDOW} minutes: ${c.corroboration.frames.map(f => `<button class="link" data-act="frame" data-v="${esc(f)}">${esc(f)}</button>`).join(' ')}${c.corroboration.disputed ? ', described but not boxed: its own detector found none' : c.corroboration.textOnly ? ', from its description only' : ''}.`); if (c?.contradiction?.frames.length) bits.push(`Not confirmed by ${c.contradiction.drones.map(x => esc(drone(x).name)).join(' and ')}: it was in this zone and its frame showed none (${c.contradiction.frames.map(f => `<button class="link" data-act="frame" data-v="${esc(f)}">${esc(f)}</button>`).join(' ')}). ${c.contradiction.textOnly ? 'That rests on its description alone (it has no detector output), and does not prove nobody was there.' : 'That does not prove nobody was there: its view may differ or its detector may have missed them.'}`); if (c?.uncertain?.frames.length && !c?.contradiction?.frames.length) bits.push(`${c.uncertain.drones.map(x => esc(drone(x).name)).join(' and ')} was in this zone too, but its view could not be read (${c.uncertain.frames.map(f => `<button class="link" data-act="frame" data-v="${esc(f)}">${esc(f)}</button>`).join(' ')}), so it counts neither for nor against.`); if (c?.unmatched?.frames.length) bits.push(`${c.unmatched.drones.map(x => esc(drone(x).name)).join(' and ')} boxed one of the same kind here (${c.unmatched.frames.map(f => `<button class="link" data-act="frame" data-v="${esc(f)}">${esc(f)}</button>`).join(' ')}) but it is not linked to this party, so it counts neither for nor against.`); if (c?.incident) bits.push(`One incident, ${c.incident.ids.length} alerts: ${c.incident.rules.map(r => esc(RULE_NAME(r))).join(' → ')}${c.incident.escalating ? ' (getting worse)' : ''}.`); return bits.length ? `<h4>Beyond this alert</h4><ul>${bits.map(b => `<li>${b}</li>`).join('')}</ul>` : ''; })()}
  ${d.conflicts.length ? `<h4>Where agents disagree</h4><ul>${d.conflicts.map(c => `<li><b>${esc(c.between.join(' vs '))}</b>: ${esc(c.text)}${c.frame ? ` <button class="link" data-act="frame" data-v="${esc(c.frame)}">${esc(c.frame)}</button>` : ''}</li>`).join('')}</ul>` : '<p class="dim">No agent disagreed with another on these frames.</p>'}
  ${o && o !== 'wait' && o.by === 'model' ? `<h4>Model-written second opinion</h4><p>${esc(o.verdict)}: ${esc(o.reason)}. <small class="dim">${esc(o.check?.note || '')}</small></p>` : ''}
  <h4>Decision timeline</h4><ol class="tl">${steps}</ol><p class="dim">Each step says what produced it: Rules (deterministic) or, for the Detector, its input source. Nothing in this timeline was written by a language model unless it says so.</p>`;
}
function openWhy(id) {
  const a = st.alerts.find(x => x.id === id); if (!a) return; if (S.playing) pause();
  const e = explain(st, a, S.rules, S.status[id] || ''), li = l => l.map(x => `<li>${esc(x)}</li>`).join('');
  const ev = e.evidence.map(x => `<tr><td><button class="link" data-act="frame" data-v="${esc(x.frame)}">${x.clock}</button></td><td>${esc(drone(x.drone).name)}, ${esc(x.zone)}</td><td>${esc(x.description)}</td><td>${esc(srcLabel(x.origin))}${x.detection ? (x.detection.incomplete ? '<br><small>Detector result attached but incomplete: not used</small>' : `<br><small>${esc(srcLabel(x.detection.source))}: ${x.detection.boxes} ${x.detection.boxes === 1 ? 'box' : 'boxes'}, ${x.detection.scores ? 'with model scores' : 'no scores kept'}</small>`) : ''}</td></tr>`).join('');
  $('dlg').innerHTML = `${X}<div class="rep why"><p class="meta"><code class="inc">${e.incident}</code><span class="sevpill ${e.severity}">${cap(e.severity)}</span><span class="dim">Type: ${esc(e.category)} · Status: ${esc(e.status)}</span></p><h2>${esc(e.rule)}</h2><p>${esc(e.what.summary)}</p><p class="dim">${cap(e.where.zone)}, ${e.when.from}${e.when.minutes ? ' to ' + e.when.to : ''}${e.when.afterHours ? ', after hours' : ''}${e.where.drones.length ? ', ' + e.where.drones.map(d => esc(drone(d).name)).join(' and ') : ''}</p>
  <h3>How well is it backed up?</h3><p><b>${esc(e.verification.label)}.</b>${e.verification.need ? ' ' + esc(e.verification.need) + '.' : ''}</p><p class="dim">Rule score ${e.score.value}. ${esc(e.score.basis)}</p>
  ${decisionHtml(e, S.opinion[id])}
  <h3>Why it was raised</h3><ol>${li(e.why)}</ol><h3>What each agent did</h3><table class="ag-t"><tbody>${e.agents.map(g => `<tr><td><b>${g.agent}</b><br><small>${esc(g.did)}</small></td><td>${esc(g.said)}${g.source ? `<br><small>Input: ${esc(g.source)}</small>` : ''}</td></tr>`).join('')}</tbody></table>
  <h3>History</h3><ul>${li(e.history)}</ul><h3>Evidence</h3><div class="scroll"><table><thead><tr><th>Time</th><th>Where</th><th>Description</th><th>Source</th></tr></thead><tbody>${ev}</tbody></table></div>
  <h3>What to do</h3><ol>${li(e.next)}</ol>${e.limits.length ? `<h3>What this does not prove</h3><ul class="lim">${li(e.limits)}</ul>` : ''}</div>`;
  $('dlg').showModal();
}
function openFp(id) {
  const a = st.alerts.find(x => x.id === id); if (!a) return; const ents = a.entities.map(e => st.entities.find(x => x.id === e)).filter(x => x && !S.trusted.has(x.id) && x.group !== 'hazard' && !x.still);
  $('dlg').innerHTML = `${X}<h2>Mark as false positive</h2><p class="dim" style="margin-bottom:12px">${esc(cap(alabel(id)))}, ${incidentId(id)}. It moves to Closed, with your reason.</p><form id="fp"><label class="f" for="fp-r">Why is it not a threat?</label><input class="full" id="fp-r" type="text" maxlength="120" placeholder="Known courier, scheduled delivery" required style="margin-bottom:12px">${ents.length ? `<label class="pickz" style="margin-bottom:14px"><input type="checkbox" id="fp-t"><span>Also trust ${esc(ents.map(e => e.label).join(', '))}, so it stops raising alerts</span></label>` : ''}<div class="row" style="margin:0"><button class="btn primary">Mark false positive</button></div></form>`;
  $('dlg').showModal(); $('fp-r').focus();
  $('fp').onsubmit = e => { e.preventDefault(); const r = $('fp-r').value.trim(); if (!r) return; if (!T.me.name) rename('You'); const t = $('fp-t')?.checked; act({ op: 'status', id, s: 'fp', reason: r, label: alabel(id) }); if (t) for (const x of ents) act({ op: 'trust', id: x.id, on: true, label: x.label.toLowerCase() }); $('dlg').close(); };
}

/* ---------- scenarios ---------- */
S.scn = 0;
const scenFrames = () => S.local.filter(f => f.origin === 'scenario_text');
function renderScen() {
  set($('scen'), `<div class="card-h"><h2>Try a scenario</h2>${scenFrames().length ? '<button class="btn sm" data-act="scenReset" data-k="sr">Reset</button>' : ''}</div><p class="dim mb">Scripted drone reports replayed through the real rules. Simulated input, not footage. They play after the recorded night, so the rest of that night is included.</p><div class="scens">${SCENARIOS.map(s => `<button class="sc ${s.control ? 'ctl' : ''}" data-act="scen" data-v="${s.id}" data-k="sc${s.id}"><b>${esc(s.title)}</b><small>${s.control ? 'Should stay quiet' : 'Should raise: ' + RULES[s.expect[0].rule].name.toLowerCase()}</small></button>`).join('')}</div>${S.scenMsg ? `<p class="scenmsg ${S.scenMsg.ok ? 'ok' : 'bad'}" role="status">${esc(S.scenMsg.text)}</p>` : ''}`);
}
function playScenario(id) {
  const s = scenarioById(id); if (!s) return; if (S.playing) pause();
  const pre = 'XS' + s.id.replace(/\W/g, '') + 'r' + (++S.scn); S.local.push(...scenarioFrames(s, 'r' + S.scn));
  compose(); const last = S.all.findLastIndex(f => f.id.startsWith(pre)); S.head = Math.max(S.head, last); S.sel = last; render();
  const added = st.alerts.filter(a => a.frames.some(id => id.startsWith(pre))); // only alerts this scenario's frames are part of
  const ok = s.control ? added.length === 0 : s.expect.every(e => st.alerts.some(a => a.rule === e.rule && (!e.zone || a.zone === e.zone)));
  S.scenMsg = { ok, text: `${s.title}: ${added.length ? 'raised ' + added.map(a => RULES[a.rule].name.toLowerCase()).join(', ') : 'raised nothing'}. ${ok ? 'Matches what the rules should do.' : 'Does not match what the rules should do.'}` }; renderScen();
}
function resetScenarios() { S.local = S.local.filter(f => f.origin !== 'scenario_text'); S.scenMsg = null; compose(); render(); }

/* ---------- live detector ---------- */
const mediaEl = () => $('clip').hidden ? $('photo') : $('clip');
/** Boxes the stored detector had for the frame on screen, as {label, box}. */
function storedNow() { const f = cur(), t = $('clip').hidden ? 0 : $('clip').currentTime; return boxList(f, t).map(x => ({ label: x.k, box: x.b, score: x.s ?? null })); }
function drawLive() {
  const f = cur(), D = S.live; const html = D && D.id === f.id && !D.error ? D.boxes.map(b => `<div class="lbox ${b.box[0] > .7 ? 'flip' : ''}" style="left:${b.box[0] * 100}%;top:${b.box[1] * 100}%;width:${b.box[2] * 100}%;height:${b.box[3] * 100}%"><span>${b.label} ${Math.round(b.score * 100)}%</span></div>`).join('') : '';
  if ($('lboxes')._h !== html) $('lboxes').innerHTML = $('lboxes')._h = html;
}
function renderDet() {
  const f = cur(), D = S.live && S.live.id === f.id ? S.live : null, src = f.det ? srcLabel(f.det.source) : (SOURCES[f.origin || 'scenario_text'] ? 'No boxes. Text only: ' + srcLabel(f.origin || 'scenario_text') : 'No boxes');
  const y = YOLO.state, busy = S.detBusy, pic = !!picture(f);
  let body = '';
  if (D?.error) body = `<p class="late">Detector did not run: ${esc(D.error)}. Everything else keeps working on stored boxes and text.</p>`;
  else if (D) {
    const cnt = countBoxes(D.boxes), st0 = D.stored, cmp = compare(D.boxes, st0), sc = meanScore(D.boxes), n = (c, w) => c ? `${c} ${c === 1 ? w : w === 'person' ? 'people' : w + 's'}` : '';
    body = `<div class="detgrid"><div><h4>This browser, ${esc(YOLO.MODEL.name)}</h4><p><b>${D.boxes.length}</b> boxes${D.boxes.length ? ': ' + [n(cnt.person, 'person'), n(cnt.vehicle, 'vehicle'), n(cnt.animal, 'animal')].filter(Boolean).join(', ') : ''}</p><p class="dim">${sc != null ? 'Mean score ' + sc + '. ' : ''}${D.ms} ms for the model, ${D.w}x${D.h} picture. Scores are the model's own.</p></div><div><h4>Stored boxes</h4><p><b>${st0.length}</b> boxes from ${esc(f.det ? srcLabel(f.det.source) : 'nothing')}</p><p class="dim">${f.det?.source === 'dataset_label' ? 'Human labels, so this is a real accuracy check.' : f.det?.source === 'precomputed_yolox' ? 'A larger model, so this is agreement, not accuracy.' : ''}</p></div><div><h4>Agreement (IoU 0.3)</h4><p><b>${cmp.pairs.length}</b> matched, <b>${cmp.onlyLive.length}</b> only here, <b>${cmp.onlyStored.length}</b> only stored</p><p class="dim">${!st0.length ? 'Nothing stored to compare with.' : cmp.onlyStored.length > cmp.pairs.length ? 'The small model misses what the stored detector found. Expected for top-down cars and thermal pictures.' : ''}</p></div></div>`;
  } else body = `<p class="dim">${pic ? 'Runs YOLOX-tiny on the picture on screen, in this browser. Nothing is uploaded.' : 'This frame has no picture, only a description. There is nothing to run the detector on.'}</p>`;
  set($('det'), `<section class="card det"><div class="card-h"><h2>Object detector</h2><span class="dim">Stored: ${esc(src)}</span><button class="btn" data-act="detectNow" data-k="dn" ${busy || !pic ? 'disabled' : ''}>${busy ? (y.status === 'loading' ? 'Loading model (20 MB)' : 'Running') : D ? 'Run again' : 'Run on this frame'}</button></div>${body}<p class="legend"><i class="lg s"></i>Stored boxes <i class="lg l"></i>Live detector</p></section>`);
  drawLive();
}
async function detectNow() {
  const f = cur(), el = mediaEl(); if (S.detBusy || !picture(f)) return; if (!$('clip').hidden) $('clip').pause(); S.detBusy = true; renderDet();
  try { const stored = storedNow(), r = await YOLO.detect(el, { score: .3 }); S.live = { id: f.id, ...r, stored }; } catch (e) { S.live = { id: f.id, error: /wasm|backend|fetch|network|load/i.test(e?.message || '') ? 'The detector files could not be loaded. Check the connection and run it again.' : (e?.message || String(e)) }; }
  S.detBusy = false; renderDet();
}

/* ---------- agents view ---------- */
const AGK = [['detector', 'Detector', 'detector'], ['identifier', 'Identifier', 'identifier'], ['movement', 'Movement', 'tracker'], ['verifier', 'Verifier', 'verifier'], ['master', 'Master', 'master'], ['output', 'Output', 'output']];
function agentTime(rk, f) {
  const ai = S.ms[f.id]?.[rk === 'movement' ? 'tracker' : rk], D = S.live && S.live.id === f.id && !S.live.error ? S.live : null;
  if (rk === 'detector' && D) return `${D.ms} ms, YOLOX-tiny in this browser (measured)`;
  if (ai != null) return `${ai} ms for the AI call (measured). Rules are not timed separately.`;
  return `Rules: ${(S.buildMs / Math.max(1, st.frames.length)).toFixed(2)} ms per frame for all six agents together (measured, averaged).`;
}
function renderTrace() {
  const f = cur(), r = f.reports, t = f.trace; if (!t) return set($('trace'), '');
  const jobs = Object.fromEntries(CREW.map(c => [c.id, c.job])), n0 = r.detector.objects.length;
  const inputs = { detector: `${srcLabel(f.origin || 'operator_text')}: ${esc(f.text)}`, identifier: `${n0} object${n0 === 1 ? '' : 's'} from the Detector`, movement: `${r.identifier.found.length} match${r.identifier.found.length === 1 ? '' : 'es'} from the Identifier, plus frame times`, verifier: `${r.tracker.tracks.length} track${r.tracker.tracks.length === 1 ? '' : 's'} from Movement, plus the alert rules`, master: `${r.verifier.findings.length} finding${r.verifier.findings.length === 1 ? '' : 's'} from the Verifier`, output: `The Master's decision: ${r.master.decision}` };
  set($('trace'), `<div class="sh"><h2>Agent reports for ${clock(f.t)}, ${cap1(f.zone)}</h2><span class="dim">${esc(f.id)}</span><button class="btn" data-act="traceDl" data-k="td2"><svg class="i" aria-hidden="true"><use href="#n-download"/></svg>Download JSON</button></div>${masterRead(f)}<div class="tr">${AGK.map(([k, n, rk], i) => { const id = rk === 'tracker' ? 'tracker' : rk, [c, tx] = agentState(id, f); return `<article class="tc2"><div class="tc2-h">${sv(AGI[id])}<div><h3>${n}</h3><small>Step ${i + 1} of 6</small></div><span class="st ${c}">${tx}</span></div><dl><div><dt>Task</dt><dd>${esc(jobs[id])}</dd></div><div><dt>Input</dt><dd>${inputs[k]}</dd></div><div><dt>Output</dt><dd>${esc(r[rk].say)}</dd></div><div><dt>Processing time</dt><dd>${esc(agentTime(k, f))}</dd></div></dl><details><summary>JSON</summary><pre>${esc(JSON.stringify(t[k], null, 1))}</pre></details></article>`; }).join('')}</div><p class="dim" style="margin-top:12px">Each report is the structured shape the model-backed agents are asked to return too. The rules always run; a model, when configured, adds wording and a second opinion. It does not replace them.</p>`);
}
function masterRead(f) {
  const a = f.assess; if (!a) return '';
  return `<div class="mread"><span class="dlv ${a.level}">${esc(a.label)}</span><span class="dim">${esc(a.why)}</span>${a.conflicts.map(c => `<span class="cf"><b>${esc(c.between.join(' vs '))}</b> ${esc(c.text)}</span>`).join('')}</div>`;
}
const REAL = [
  ['Object detection, day clips', 'Partly real', 'YOLOX-s ran offline on the clips. The boxes are stored in the repo, not computed when you press play.'],
  ['Object detection, night stills', 'Dataset labels', 'Boxes are human annotations from HIT-UAV. They are not a model output.'],
  ['Object detection, on demand', 'Real', 'YOLOX-tiny runs in your browser on the frame you choose, with its own scores. Weak on top-down cars. Grey (thermal) pictures are read twice, as they are and inverted, and the reading with more confident detections is kept: experimental. It found about half the people on the 20 stills it was tuned on, but only about 9% (tiny model) on a separate held-out set of higher, smaller-scale thermal pictures, so a miss means very little. Never rely on it alone.'],
  ['Uploaded photo or video', 'Real, if it loads', 'YOLOX-tiny on each sampled frame. With an API key, a vision model also writes a caption. Without both, motion only.'],
  ['Frame descriptions', 'Simulated', 'The recorded watch and the scenarios use hand-written text next to the pictures.'],
  ['Plates and clothing', 'Rules on text', 'Matched from the description with patterns. There is no plate reader and no face recognition.'],
  ['Tracking and dwell time', 'Rules', 'Computed from frame times and zones, not from video tracking.'],
  ['Verification and alert score', 'Rules', 'The score is a starting value per rule plus small bumps. It is not an accuracy.'],
  ['Wording and second opinions', 'Model, optional', 'Needs an API key on the server. The page works without it.'],
  ['Real-time', 'No', 'It replays recorded frames. Nothing here reads a live drone feed.'],
];
function renderReal() { set($('real'), `<h2 class="mb">Real or simulated</h2><div class="scroll"><table class="realt"><tbody>${REAL.map(([a, b, c]) => `<tr><td><b>${a}</b></td><td><span class="tag ${/^Real/.test(b) ? 'real' : /^Partly|Dataset/.test(b) ? 'part' : 'sim'}">${b}</span></td><td>${c}</td></tr>`).join('')}</tbody></table></div>`); }
let EVAL;
async function loadEval() { if (EVAL !== undefined) return; EVAL = null; try { EVAL = await (await fetch('models/eval.json')).json(); } catch { EVAL = false; } if (S.view === 'agents') renderEval(); }
function renderEval() {
  if (!EVAL) return set($('evalt'), `<h2 class="mb">Detector measured</h2><p class="dim">${EVAL === false ? 'The evaluation file did not load.' : 'Loading'}</p>`);
  const rows = EVAL.results.filter(r => r.model === 'yolox_tiny' || r.score_threshold === .3), pct = v => Math.round(v * 100) + '%';
  set($('evalt'), `<h2 class="mb">Detector measured</h2><div class="scroll"><table class="evt"><thead><tr><th>Model</th><th>Pictures</th><th>Classes</th><th>Score</th><th>Recall</th><th>Precision</th></tr></thead><tbody>${rows.map(r => `<tr><td>${r.model.replace('yolox_', 'YOLOX-')}</td><td>${esc(r.kind)}, ${r.frames}</td><td>${esc(r.classes)}</td><td>${r.score_threshold}</td><td>${pct(r.recall)}</td><td>${pct(r.precision)}</td></tr>`).join('')}</tbody></table></div><p class="dim" style="margin-top:10px">${esc(EVAL.note)} Shipped: ${EVAL.models.filter(m => m.model === 'yolox_tiny').map(m => `YOLOX-tiny, ${m.size_mb} MB, ${m.mean_ms} ms per frame on a server CPU`).join('')}. Matches need IoU of at least ${EVAL.iou_threshold}.</p>`);
}
function renderMlog() {
  const rows = [];
  for (const d of positions()) { const l = st.frames.filter(f => f.drone === d.id), runs = []; l.forEach((f, i) => { if (!i || f.t - l[i - 1].t > 40) runs.push([]); runs.at(-1).push(f); }); runs.forEach((g, i) => rows.push(`<tr style="--c:${d.color}"><td><i class="dotc"></i>${esc(d.name)}</td><td>Flight ${i + 1}</td><td>${clock(g[0].t)} to ${clock(g.at(-1).t)}</td><td>${[...new Set(g.map(f => cap1(f.zone)))].join(', ')}</td><td>${g[0].battery}% to ${g.at(-1).battery}%</td><td>${Math.min(...g.map(f => f.alt))} to ${Math.max(...g.map(f => f.alt))} m</td><td>${g.length}</td></tr>`)); }
  set($('mlog'), rows.length ? `<div class="scroll"><table class="logt"><thead><tr><th>Drone</th><th>Flight</th><th>Time</th><th>Zones</th><th>Battery</th><th>Altitude</th><th>Shots</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>` : '<p class="empty">No flights yet</p>');
}
const OBJ = [['vehicle', 'Vehicles'], ['person', 'People']], TIME = [['day', 'Day'], ['night', 'Night']];
function matches() {
  let l = S.f.q ? search(st, S.f.q) : st.frames;
  if (S.f.object) l = l.filter(f => st.index.object[S.f.object]?.includes(f.id));
  if (S.f.zone) l = l.filter(f => f.zone === S.f.zone);
  if (S.f.alert) l = l.filter(f => f.alerts.length);
  if (S.f.time) l = l.filter(f => { const h = f.t % 1440 / 60, n = isAfterHours(f.t, S.rules); return S.f.time === 'night' ? n : S.f.time === 'eve' ? !n && h >= 17 : !n && h < 17; });
  if (S.focus) l = l.filter(f => f.ents.includes(S.focus));
  return l;
}
function renderIndex() {
  const l = matches(), chip = (act, v, t, on) => `<button class="chip" data-act="${act}" data-v="${v}" data-k="c${act}${v}" aria-pressed="${on}">${t}</button>`;
  $('count').textContent = l.length;
  set($('fmode'), [['grid', 'n-grid', 'Grid'], ['list', 'n-list', 'List']].map(([m, i, t]) => `<button data-act="fmode" data-v="${m}" data-k="fm${m}" aria-pressed="${S.fmode === m}"><svg class="i" aria-hidden="true"><use href="#${i}"/></svg>${t}</button>`).join(''));
  const any = S.f.q || S.f.object || S.f.zone || S.f.time || S.f.alert || S.focus, e = st.entities.find(x => x.id === S.focus);
  set($('filters'), OBJ.map(([v, t]) => chip('fobj', v, t, S.f.object === v)).join('') + TIME.map(([v, t]) => chip('ftime', v, t, S.f.time === v)).join('') + chip('falert', 1, 'Alerts', S.f.alert) + (S.f.zone ? chip('zone', S.f.zone, cap1(S.f.zone), true) : '') + (e ? chip('ent', e.id, esc(e.label), true) : '') + (any ? chip('clear', 1, 'Clear', false) : ''));
  const flights = []; st.frames.forEach((f, i) => { if (!i || f.t - st.frames[i - 1].t > 40) flights.push([]); flights.at(-1).push(f); });
  const card = f => { const p = picture(f), o = [...new Map(f.reports.detector.objects.map(x => [x.label, x])).values()].slice(0, 3);
    return `<button class="fr ${f.sev >= 0 ? 'hit' : ''}" data-act="frame" data-v="${f.id}" data-k="f${f.id}" aria-pressed="${f.id === cur().id}" title="${esc(f.text)}"><span class="th">${p ? `<img src="${p}" alt="" loading="lazy">` : `<span class="noimg">Text only</span>`}<span class="tm">${clock(f.t)}</span></span><span class="fb"><b>${cap1(f.zone)}</b><small>${esc(drone(f.drone).name)}${f.sev >= 0 ? ' <span class="sevb sev-' + (SEV[Math.min(3, f.sev)] || 'low') + '">Alert</span>' : ''}</small><span class="ob">${o.map(x => `<span class="${esc(x.group)}">${esc(x.label)}</span>`).join('')}</span></span></button>`; };
  const part = t => t % 1440 < 360 || t % 1440 >= 1380 ? 'Overnight' : t % 1440 < 780 ? 'Midday' : t % 1440 < 1020 ? 'Afternoon' : t % 1440 < 1200 ? 'Evening' : 'Night';
  set($('frames'), flights.map(g => { const k = g.filter(f => l.includes(f)); return k.length ? `<div class="flhead"><h3>${part(g[0].t)}</h3><span>${clock(g[0].t)} to ${clock(g.at(-1).t)}, ${k.length} shot${k.length === 1 ? '' : 's'}</span><hr></div><div class="${S.fmode === 'list' ? 'fl' : 'fgrid'}">${k.map(card).join('')}</div>` : ''; }).join('') || `<p class="empty">${sv('il-camera')}No match. Clear a filter or try another word.</p>`);
}
function renderEnts() {
  const row = e => { const tr = S.trusted.has(e.id); return `<tr class="${S.focus === e.id ? 'on' : ''}"><td><button class="link" data-act="ent" data-v="${e.id}" data-k="e${e.id}">${esc(e.label)}</button>${look(e) ? `<small class="lk">${esc(cap(look(e)))}</small>` : ''}</td><td>${clock(e.first.t)}</td><td>${clock(e.last.t)}</td><td>${e.visits}</td><td>${[...new Set(e.sightings.map(s => cap1(s.zone)))].join(', ')}</td><td><button class="trust" data-act="trust" data-v="${e.id}" data-k="t${e.id}" aria-pressed="${tr}">${tr ? 'Trusted' : 'Trust'}</button></td></tr>`; };
  const head = '<thead><tr><th>Name</th><th>First seen</th><th>Last seen</th><th>Visits</th><th>Place</th><th></th></tr></thead>';
  set($('ents'), [['People', 'person'], ['Vehicles', 'vehicle']].map(([t, g]) => { const l = st.entities.filter(e => e.group === g && !e.still).sort((a, b) => a.first.t - b.first.t); return `<h3>${t}<span>${l.length}</span></h3>${l.length ? `<div class="scroll"><table class="ent">${head}<tbody>${l.map(row).join('')}</tbody></table></div>` : '<p class="empty">None yet</p>'}`; }).join(''));
}
const RUI = [['afterHours', 'After hours', 'hrs'], ['loiter', 'Loitering', 'loiterMin', 1, 10, v => v + ' min'], ['repeat', 'Repeat visits', 'repeatMin', 2, 6, v => v + ' visits'], ['plate', 'Copied plate'], ['battery', 'Low battery', 'batteryMin', 5, 60, v => v + '%'], ['breach', 'Break-in'], ['link', 'Linked activity'], ['group', 'Group'], ['dock', 'Docking pad'], ['fire', 'Fire and smoke'], ['sound', 'Unusual sounds']];
const RGROUP = [['People', ['afterHours', 'loiter', 'group', 'breach', 'dock']], ['Vehicles', ['repeat', 'link', 'plate']], ['Safety', ['fire', 'sound', 'battery']]];
function buildRules() {
  const hrs = k => `<select data-rule="${k}" aria-label="${k === 'start' ? 'From' : 'Until'}">${[...Array(24)].map((_, h) => `<option value="${h}" ${S.rules[k] === h ? 'selected' : ''}>${String(h).padStart(2, '0')}:00</option>`).join('')}</select>`;
  const row = ([k, t, p, a, b]) => `<tr><td><input type="checkbox" class="sw" id="r-${k}" data-rule="${k}" ${S.rules[k] ? 'checked' : ''}></td><td><label for="r-${k}">${t}</label></td><td>${p === 'hrs' ? `<span class="hrs">${hrs('start')} to ${hrs('end')}</span>` : p ? `<span class="rng"><input type="range" min="${a}" max="${b}" value="${S.rules[p]}" data-rule="${p}" aria-label="${t}"><span id="s-${k}"></span></span>` : '<span class="dim">On or off</span>'}</td><td id="h-${k}" title="Alerts raised by this rule so far"></td></tr>`;
  $('rules').innerHTML = RGROUP.map(([t, ks]) => `<h3>${t}</h3><div class="scroll"><table class="rulet"><thead><tr><th>On</th><th>Rule</th><th>Setting</th><th>Alerts</th></tr></thead><tbody>${ks.map(k => row(RUI.find(r => r[0] === k))).join('')}</tbody></table></div>`).join('');
}
function renderHits() { for (const [k, , p, , , fmt] of RUI) { const n = st.alerts.filter(a => a.rule === k || k === 'breach' && a.rule === 'tamper').length, h = $('h-' + k); h.textContent = n; if (fmt) $('s-' + k).textContent = fmt(S.rules[p]); } }
let dTimer;
function reRule(fn) { const before = st.alerts.length; fn(); render(); const d = st.alerts.length - before; if (d) { $('delta').textContent = `${Math.abs(d)} ${d > 0 ? 'more' : 'fewer'} alert${Math.abs(d) > 1 ? 's' : ''}`; clearTimeout(dTimer); dTimer = setTimeout(() => $('delta').textContent = '', 3500); } }
function renderLog() { set($('log'), st.logs.length ? `<div class="scroll"><table class="logt"><thead><tr><th>Time</th><th>Place</th><th>Event</th><th>Visit</th></tr></thead><tbody>${st.logs.map(l => `<tr><td><button class="link" data-act="frame" data-v="${l.frame}" data-k="l${l.frame}${l.entity}">${clock(l.t)}</button></td><td>${cap1(l.zone)}</td><td>${esc(l.text)}</td><td>${l.group === 'person' || l.group === 'vehicle' ? l.visits : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">Nothing yet</p>'); }

/* ---------- ask ---------- */
const PROMPTS = [['What objects were in the video?', 'What was seen?'], ['What did both drones see in common?', 'Seen by both drones?'], ['Any midnight alerts?', 'Midnight alerts?'], ['What should I do now?', 'What now?']];
$('prompts').innerHTML = PROMPTS.map(([q, t]) => `<button type="button" data-act="prompt" data-v="${q}">${t}</button>`).join('');
let askN = 0;
async function ask(q, aloud) {
  q = q.trim(); const box = $('reply'); if (!q) { box.hidden = false; box.innerHTML = '<p>Type a question first, for example "Who was at the gate?"</p>'; $('askq').focus(); return; } const n = ++askN; box.hidden = false; box.innerHTML = '<p>Looking through the frames</p>';
  const base = answer(st, q), known = !/^Nothing in the index/.test(base.text); // the rules answer first; the model puts it into words
  let r = await ai('ask', { question: q, context: context(st), facts: known ? base.text : '' });
  const g = typeof r?.text === 'string' ? groundAnswer(st, r, { question: q, facts: base.text }) : null; // every claim is checked against the frames; the model may only put the evidence into words
  if (g && g.level !== 'verified') r = { ...base, note: `The AI answer was not used: ${explainProblems(g)}. The rule answer is shown instead.` };
  else if (!g) r = base; else r = { text: r.text, words: true, groups: known ? base.groups : null, frames: known && base.frames.length ? base.frames : g.frames, note: 'AI wording. Each fact in it was checked against the cited frames.' };
  if (n !== askN) return;
  const ids = [...new Set(Array.isArray(r.frames) ? r.frames : [])].filter(id => st.byId[id]).slice(0, 8).sort((a, b) => st.byId[a].t - st.byId[b].t); // only frames that exist
  box.innerHTML = `<button class="x" data-act="closeReply" aria-label="Close answer">&times;</button>${r.words ? `<p class="lead">${esc(r.text)}</p>` : ''}${Array.isArray(r.groups) ? r.groups.map(g => `<h3>${esc(g.title)}</h3><${g.ordered ? 'ol' : 'ul'}>${g.items.slice(0, 12).map(x => `<li>${esc(x)}</li>`).join('')}</${g.ordered ? 'ol' : 'ul'}>`).join('') : ''}<p ${r.words || Array.isArray(r.groups) ? 'hidden' : ''}>${esc(r.text)}</p>${r.note ? `<p class="dim">${esc(r.note)}</p>` : ''}<div class="cite"><span>Frames</span>${canSpeak ? `<button data-act="say" aria-label="Read aloud">${I.vol}</button>` : ''}${ids.map(id => `<button data-act="frame" data-v="${id}" title="Frame ${id}">${clock(st.byId[id].t)} <small>${id}</small></button>`).join('')}</div>`;
  if (aloud || S.voice) speak(r.text);
}
$('askform').onsubmit = e => { e.preventDefault(); const v = $('askq').value, a = S.spoken; S.spoken = false; $('askq').value = ''; ask(v, a); document.activeElement.blur(); };

/* ---------- add frames ---------- */
const X = '<button class="close" data-act="close" aria-label="Close">&times;</button>';
function openInject() {
  if (S.playing) pause(); const f = S.all[S.head]; S.clip = undefined;
  $('dlg').innerHTML = `${X}<h2>Add a frame</h2><div class="row">${PRESETS.map((p, i) => `<button class="chip" data-act="preset" data-v="${i}">${p.name}</button>`).join('')}</div>
  <form id="inj"><label class="f" for="i-t">What the drone sees</label><input class="full" id="i-t" type="text" maxlength="160" placeholder="Red van parked at main gate" style="margin-bottom:8px"><div class="row"><button type="button" class="btn sm" data-act="say-it">Say it</button><button type="button" class="btn sm" data-act="rec">Record sound</button><span id="lvl" class="lvl" hidden><i></i></span><span id="a-msg" class="hint" role="status"></span></div>
  <div class="grid2 g4"><div><label class="f" for="i-d">Drone</label><select id="i-d" class="full">${fleet().map(d => `<option value="${d.id}" ${d.id === f.drone ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</select></div><div><label class="f" for="i-z">Zone</label><select id="i-z" class="full">${Object.entries(ZONES).map(([k, v]) => `<option value="${k}" ${k === f.zone ? 'selected' : ''}>${cap(v)}</option>`).join('')}</select></div><div><label class="f" for="i-h">Time</label><input id="i-h" type="time" class="full" value="${clock(f.t + 1)}"></div><div><label class="f" for="i-b">Battery %</label><input id="i-b" type="text" inputmode="numeric" class="full" value="${f.battery}"></div></div>
  <label class="f" for="i-f">Photo or short video (optional)</label><input id="i-f" type="file" accept="image/*,video/*" class="full"><p class="hint" style="margin:6px 0 14px">${isLive() ? 'It will be described for you.' : 'Please also type what it shows.'}${T.room ? ' Photos and sound stay on your device.' : ''}</p>
  <div class="row" style="margin:0"><button class="btn primary">Add frame</button><span id="i-msg" class="hint" role="status"></span></div></form>`;
  $('dlg').showModal();
  $('inj').onsubmit = async e => { e.preventDefault(); const msg = t => { const m = $('i-msg'); if (m) m.textContent = t; }, btn = e.submitter; if (btn) btn.disabled = true; try { await inject(msg); } catch (x) { msg(x.message || 'Could not read that file. Try a JPG or MP4.'); } finally { if (btn) btn.disabled = false; } };
}
const shrink = (src, w, h) => { const k = Math.min(1, 640 / w), c = document.createElement('canvas'); c.width = w * k; c.height = h * k; c.getContext('2d').drawImage(src, 0, 0, c.width, c.height); return c; };
async function readImage(file) { const im = new Image(), u = URL.createObjectURL(file); im.src = u; await im.decode(); const c = shrink(im, im.naturalWidth, im.naturalHeight); URL.revokeObjectURL(u); return [{ url: c.toDataURL('image/jpeg', .72), canvas: c }]; }
async function readVideo(file, msg) {
  const v = document.createElement('video'), u = URL.createObjectURL(file); v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = u;
  const on = (ev, ms = 8000) => new Promise((ok, no) => { const t = setTimeout(() => no(new Error('Could not read that video. Try an MP4.')), ms); v.addEventListener(ev, () => { clearTimeout(t); ok(); }, { once: true }); v.addEventListener('error', () => { clearTimeout(t); no(new Error('Could not read that video. Try an MP4.')); }, { once: true }); });
  await on('loadeddata'); const n = 8, out = []; let prev;
  const dur = Number.isFinite(v.duration) ? v.duration : 8;
  const t = document.createElement('canvas'); t.width = 64; t.height = 40; const tc = t.getContext('2d', { willReadFrequently: true });
  for (let i = 0; i < n; i++) {
    msg(`Reading frame ${i + 1} of ${n}`); const at = on('seeked'); v.currentTime = Math.min(dur - .05, dur * (i + .5) / n); await at;
    const c = shrink(v, v.videoWidth, v.videoHeight); tc.drawImage(v, 0, 0, 64, 40); const d = tc.getImageData(0, 0, 64, 40).data; let diff = 0;
    if (prev) for (let p = 0; p < d.length; p += 4) if (Math.abs(d[p] + d[p + 1] + d[p + 2] - prev[p] - prev[p + 1] - prev[p + 2]) > 70) diff++;
    out.push({ url: c.toDataURL('image/jpeg', .68), canvas: c, moved: prev ? Math.round(diff / 25.6) : 0 }); prev = d;
  }
  URL.revokeObjectURL(u); return out;
}
const yoloText = sh => textFromBoxes(sh.det?.boxes);
async function inject(msg) {
  const text = $('i-t').value.trim(), zone = $('i-z').value, file = $('i-f').files[0], battery = Math.max(0, Math.min(100, +$('i-b').value || 0));
  const h = S.all[S.head], [hh, mm] = ($('i-h').value || clock(h.t + 1)).split(':').map(Number);
  let t = hh * 60 + mm; while (t < h.t - 720) t += 1440; // pick the day nearest the playhead
  let shots = [{}];
  if (file) {
    msg('Reading file'); shots = file.type.startsWith('video') ? await readVideo(file, msg) : await readImage(file);
    let derr = ''; // real object detection, in this browser. A failure is said out loud, never hidden.
    for (let i = 0; i < shots.length && !derr; i++) { msg(`Running the object detector, frame ${i + 1} of ${shots.length}`); try { shots[i].det = await YOLO.detect(shots[i].canvas, { score: .3 }); } catch (e) { derr = e?.message || 'could not load'; } }
    if (derr) msg(`Object detector unavailable (${derr}). Falling back to the description or motion.`);
  }
  const clip = S.clip; if (!file && !text) return msg('Type what the drone sees, or pick a preset.');
  let texts = shots.map(() => text), origins = shots.map(() => 'operator_text');
  if (file && !text) {
    const got = [];
    for (let i = 0; i < shots.length; i += 4) { if (isLive()) msg('AI is describing the frames'); const r = isLive() && await ai('vision', { zone: ZONES[zone], time: clock(t), images: shots.slice(i, i + 4).map(s => s.url) }); for (let j = i; j < Math.min(i + 4, shots.length); j++) { const d = Array.isArray(r?.frames) ? r.frames[j - i] : null; got.push(typeof d === 'string' ? d : d?.description); } }
    if (shots.length === 1 && !got[0] && !yoloText(shots[0])) return msg('Nothing found in the picture. Please type what it shows.');
    texts = got.map((g, i) => g || yoloText(shots[i]) || (shots[i].moved > 4 ? `Motion detected, ${shots[i].moved}% of view changed` : 'No activity, view unchanged'));
    origins = got.map((g, i) => g ? 'vlm_caption' : yoloText(shots[i]) ? 'yolox_upload' : 'motion_only');
  }
  const alt = h.alt > 10 ? h.alt : 28, dr = $('i-d').value; let last;
  texts.forEach((d, i) => {
    const f = { id: 'X' + Math.random().toString(36).slice(2, 8), t: t + i, drone: dr, zone, alt, battery, dock: 'airborne', text: String(d).slice(0, 160), image: shots[i]?.url, audio: i === texts.length - 1 ? clip : undefined, origin: origins[i] }; if (shots[i]?.det) f.det = { source: 'yolox_upload', at: null, boxes: shots[i].det.boxes.map(b => ({ label: b.label, box: b.box, score: b.score })) }; last = f.id;
    if (f.image || f.audio) S.local.push(f); else { const err = act({ op: 'frame', ...f }); if (err) throw new Error('Too many added frames.'); }
  });
  clearFilters(); $('dlg').close(); compose(); const i = S.all.findIndex(f => f.id === last); S.head = Math.max(S.head, i); S.sel = i; render(); renderTeam();
}

/* ---------- dialogs ---------- */
const alabel = id => { const a = st.alerts.find(x => x.id === id); return a ? `${RULES[a.rule].name.toLowerCase()} at ${ZONES[a.zone]}` : 'an alert'; };
function noteList() { const e = $('notelist'); if (e && S.noting) e.innerHTML = (T.doc.notes[S.noting] || []).map(n => `<p class="nt"><b>${esc(n.by)}</b> ${esc(n.text)}<small>${when(n.at)}</small></p>`).join('') || '<p class="dim" style="margin-bottom:14px">No notes yet.</p>'; }
function named(then) { // ask for a name once, the first time it matters
  if (T.me.name) return then();
  $('dlg').innerHTML = `${X}<h2>Your name</h2><form id="nm" class="row"><input id="nm-t" type="text" maxlength="24" placeholder="So your team knows who did what" aria-label="Your name" style="flex:1" required><button class="btn primary">Continue</button></form>`;
  if (!$('dlg').open) $('dlg').showModal(); $('nm-t').focus();
  $('nm').onsubmit = e => { e.preventDefault(); const n = $('nm-t').value.trim(); if (!n) return; rename(n); $('dlg').close(); if (T.room) act({ op: 'here' }); then(); };
}
function openDrone() {
  const n = fleet().length + 1, t = S.all[S.head].t + 1;
  $('dlg').innerHTML = `${X}<h2>Add a drone</h2><form id="df"><div class="grid2"><div><label class="f" for="d-n">Name</label><input id="d-n" type="text" class="full" maxlength="24" value="Drone ${n}"></div><div><label class="f" for="d-t">Starts</label><input id="d-t" type="time" class="full" value="${clock(t)}"></div></div><label class="f">Patrols</label><div class="row">${Object.entries(ZONES).map(([k, v]) => `<label class="pickz"><input type="checkbox" value="${k}" ${k === 'dock' ? '' : 'checked'}><span>${cap(v)}</span></label>`).join('')}</div><p class="hint" style="margin:4px 0 16px">It replays sample footage on this route.</p><div class="row" style="margin:0"><button class="btn primary">Add drone</button><span id="d-m" class="hint" role="status"></span></div></form>`;
  $('dlg').showModal();
  $('df').onsubmit = e => {
    e.preventDefault(); const route = [...document.querySelectorAll('.pickz input:checked')].map(x => x.value); if (!route.length) return $('d-m').textContent = 'Pick at least one place.';
    const [hh, mm] = ($('d-t').value || clock(t)).split(':').map(Number); let at = hh * 60 + mm; while (at < t - 720) at += 1440;
    const id = 'd' + Math.random().toString(36).slice(2, 8), err = act({ op: 'addDrone', id, name: $('d-n').value.trim() || `Drone ${n}`, route, t: at, seed: Math.random() * 90 | 0 }); if (err) return $('d-m').textContent = 'That did not work. Six added drones is the limit.';
    $('dlg').close(); const i = S.all.findLastIndex(f => f.drone === id); S.head = Math.max(S.head, i); S.sel = i; render();
  };
}
function renderReport() {
  const l = [...st.alerts].sort((a, b) => a.t - b.t), c = commonPoints(st), f0 = st.frames[0], f1 = st.frames.at(-1), open = l.filter(a => S.status[a.id] !== 'res');
  const acts = [...new Map([...open].sort((a, b) => SEV.indexOf(b.sev) - SEV.indexOf(a.sev)).map(a => [a.rule, a])).values()].slice(0, 4);
  const crit = open.filter(a => a.sev === 'critical' && !isClosed(a.id)).length;
  set($('report'), `<h2>Shift report</h2><p class="dim">${clock(f0.t)} to ${clock(f1.t)}, ${fleet().length} drones, ${st.frames.length} shots. Replay of a recorded night.</p><div class="kv"><div><b>${fleet().length}</b><small>Drones</small></div><div><b>${st.frames.length}</b><small>Shots</small></div><div><b>${l.length}</b><small>Alerts raised</small></div><div><b>${crit}</b><small>Critical, still open</small></div></div><h3>Summary</h3><p>${esc($('summary').textContent)}</p>${acts.length ? `<h3>Do next</h3><ol>${acts.map(a => `<li>${esc(a.action)} <span class="dim">${RULES[a.rule].name}, ${ZONES[a.zone]}</span></li>`).join('')}</ol>` : ''}<h3>Alerts</h3>${l.length ? `<div class="scroll"><table><thead><tr><th>Incident</th><th>Time</th><th>Alert</th><th>Severity</th><th>Place</th><th>Status</th></tr></thead><tbody>${l.map(a => `<tr><td><code class="inc">${incidentId(a.id)}</code></td><td>${clock(a.t)}</td><td>${RULES[a.rule].name}</td><td><span class="sevb sev-${a.sev}">${cap(a.sev)}</span></td><td>${cap1(a.zone)}</td><td>${S.status[a.id] ? SVT[S.status[a.id]] : T.doc.owner[a.id] ? esc(T.doc.owner[a.id].name) + ' is on it' : 'Open'}</td></tr>`).join('')}</tbody></table></div>` : '<p>None.</p>'}<h3>Seen by more than one drone</h3>${c.length ? `<ul>${c.map(x => `<li>${esc(x.label)}: ${ZONES[x.a.zone]} ${clock(x.a.t)}, ${ZONES[x.b.zone]} ${clock(x.b.t)}</li>`).join('')}</ul>` : '<p>Nothing yet.</p>'}`);
}
/* ---------- events ---------- */
function clearFilters() { S.f = { q: '', object: '', zone: '', time: '', alert: false }; S.focus = null; $('q').value = ''; }
const toggle = (k, v) => { S.f[k] = S.f[k] === v ? '' : v; renderIndex(); renderMap(); };
const ACT = {
  play: () => S.playing ? pause() : play(), step: () => { if (S.playing) pause(); S.sel < S.head ? go(S.sel + 1) : step(); },
  restart: () => { clearInterval(timer); S.playing = false; S.head = S.sel = 0; render(); }, speed: v => { S.speed = +v; S.playing ? play() : renderTransport(); },
  tab: v => { S.tab = v; renderAlerts(); }, sevf: v => { S.sevf = S.sevf === v ? '' : v; renderAlerts(); }, fmode: v => { S.fmode = v; renderIndex(); }, menu: () => menu(!$('side').classList.contains('open')), frame: v => { if ($('dlg').open) $('dlg').close(); goId(v); page('live'); },
  alert: v => { const a = st.alerts.find(x => x.id === v); if (a) { goId(a.frames[0]); page('live'); } },
  view: v => showView(v), ack: v => named(() => act({ op: 'status', id: v, s: 'ack', label: alabel(v) })), why: openWhy, fpOpen: openFp, scen: playScenario, scenReset: resetScenarios, detectNow,
  traceDl: () => { const f = cur(), a = document.createElement('a'), u = URL.createObjectURL(new Blob([JSON.stringify({ frame: f.id, time: clock(f.t), zone: f.zone, drone: f.drone, input: f.origin || 'operator_text', description: f.text, detections: f.det || null, agents: f.trace }, null, 2)], { type: 'application/json' })); a.href = u; a.download = `nightjar-agents-${f.id}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(u), 1000); },
  res: v => act({ op: 'status', id: v, s: 'res', label: alabel(v) }), reopen: v => act({ op: 'status', id: v, s: '', label: alabel(v) }),
  take: v => named(() => act({ op: 'take', id: v, on: T.doc.owner[v]?.id !== T.me.id, label: alabel(v) })),
  notes: v => { S.noting = v; $('dlg').innerHTML = `${X}<h2>${esc(cap(alabel(v)))}</h2><div id="notelist"></div><form id="nf" class="row"><input id="n-t" type="text" maxlength="200" placeholder="Write a note" aria-label="Note" style="flex:1"><button class="btn primary">Add</button></form>`; noteList(); $('dlg').showModal(); $('nf').onsubmit = e => { e.preventDefault(); const t = $('n-t').value.trim(); if (!t) return; if (!T.me.name) rename('You'); act({ op: 'note', id: v, text: t, label: alabel(v) }); if ($('n-t')) $('n-t').value = ''; }; },
  kick: v => { const p = T.doc.people[v]; if (p && confirm(`Remove ${p.name}? Their access stops now. If they still have an invite link they can join again; cancel all links to stop that.`)) act({ op: 'kick', uid: v }); },
  revokeLinks: () => named(() => { const m = revoke(); $('dlg').innerHTML = `${X}<h2>Links cancelled</h2><p>${m ? esc(m) : 'Every earlier link and every other person\'s access has stopped working. Share the watch again to make new links.'}</p>`; }),
  invite: () => named(async () => { const d = $('dlg'); try { const link = await invite(); try { await navigator.clipboard.writeText(link); } catch {} const view = await viewLink().catch(() => ''); d.innerHTML = `${X}<h2>Share this watch</h2><p style="margin-bottom:6px"><b>Can edit.</b> Anyone with this link can take alerts, add notes and typed frames.</p><input class="full" type="text" readonly value="${esc(link)}" aria-label="Edit link" onfocus="this.select()">${view ? `<p style="margin:12px 0 6px"><b>View only.</b> Can read everything, change nothing.</p><input class="full" type="text" readonly value="${esc(view)}" aria-label="View-only link" onfocus="this.select()">` : ''}<p class="dim" style="margin-top:12px">Rules, drones and these links can only be changed by you, the owner. Names are labels people type; the server decides who is who.</p><button class="btn sm" data-act="revokeLinks" data-k="rv">Cancel every link</button>`; } catch (e) { d.innerHTML = `${X}<h2>Invite people</h2><p>${esc(e.message)}</p>`; } if (!d.open) d.showModal(); renderTeam(); }),
  addDrone: openDrone, dropDrone: v => act({ op: 'dropDrone', id: v }), look: v => goId(v), path: v => { S.focus = S.focus === v ? null : v; renderMap(); renderCommon(); renderIndex(); if (S.focus) page('live'); }, report: () => showView('reports'), print: () => { document.body.classList.toggle('print-dlg', $('dlg').open); window.print(); },
  opinion: async v => { const a = st.alerts.find(x => x.id === v); if (!a) return; S.opinion[v] = 'wait'; renderAlerts(); const r = await ai('triage', { context: context(st), alert: `${a.text} (${a.rule}; ${a.reasons.join(', ')}; frames ${a.frames.join(' ')})` }); const x = ['Likely real', 'Likely false', 'Needs a look'].includes(r?.verdict) ? r : triage(st, a), cl = s => String(s || '').replace(/\.+$/, ''); const ac = x === r ? checkTriage(a, x) : { ok: true }; // a model action the incident category does not support is replaced by the rule action
    S.opinion[v] = { verdict: cl(x.verdict), reason: cl(x.reason), action: ac.ok ? cl(x.action) : a.action, by: x === r ? 'model' : 'rules', check: x === r ? (ac.ok ? reconcile(a, x) : { ...reconcile(a, x), note: `${reconcile(a, x).note} The model's suggested action was not used: ${ac.why}.` }) : null }; renderAlerts(); },
  zone: v => { const on = S.f.zone !== v; clearFilters(); if (on) S.f.zone = v; renderIndex(); renderMap(); renderEnts(); if (on) page('frames'); }, fobj: v => toggle('object', v), ftime: v => toggle('time', v), falert: () => { S.f.alert = !S.f.alert; renderIndex(); }, clear: () => { clearFilters(); renderIndex(); renderMap(); renderEnts(); },
  ent: v => { S.focus = S.focus === v ? null : v; renderEnts(); renderMap(); renderIndex(); if (S.focus) page('frames'); }, trust: v => reRule(() => act({ op: 'trust', id: v, on: !S.trusted.has(v), label: st.entities.find(e => e.id === v)?.label.toLowerCase() })),
  inject: openInject, preset: v => { const p = PRESETS[v]; $('i-t').value = p.text; $('i-z').value = p.zone; }, page: v => page(v), watch: () => { page('live'); if (!S.playing) play(); }, credits: () => { $('dlg').innerHTML = `${X}<h2>Footage credits</h2><ul class="cred"><li>Day clips: Intel sample-videos, CC BY 4.0</li><li>Night stills: HIT-UAV, Suo et al., CC BY 4.0</li><li>Aerial photos: OpenDroneMap Aukerman, CC0</li></ul><p class="hint">Cropped and adapted. Filmed at different places, shown as one site.</p>`; $('dlg').showModal(); },
  close: () => $('dlg').close(),
  voice: () => { if (!canSpeak) return toast('This browser cannot read aloud.'); S.voice = !S.voice; renderVoice(); if (S.voice) speak('Voice alerts on. ' + $('summary').textContent); else hush(); },
  say: () => canSpeak ? speak($('reply').querySelector('p').textContent) : toast('This browser cannot read aloud.'), clip: () => cur().audio && new Audio(cur().audio).play().catch(() => {}),
  crew: runCrew, crewsay: () => { const t = S.crew[cur().id]?.output?.speak || cur().reports.output.speak || cur().reports.output.say; if (!canSpeak) toast('This browser cannot read aloud.'); else if (!t) toast('There is no report to read for this frame.'); else speak(t); },
  undo,
  mic: () => { const b = $('mic'), q = $('askq'); b.classList.add('on'); q.placeholder = 'Listening'; S.spoken = true; dictate({ onText: (t, done) => { q.value = t; if (done) $('askform').requestSubmit(); }, onEnd: err => { b.classList.remove('on'); q.placeholder = 'Who was at the gate?'; if (err) { S.spoken = false; $('reply').hidden = false; $('reply').innerHTML = `<button class="x" data-act="closeReply" aria-label="Close">&times;</button><p>${esc(err)}</p>`; } }, transcribe: async u => isLive() ? (await ai('listen', { mode: 'question', audio: u }))?.text : '' }); },
  'say-it': () => { const m = $('a-msg'); m.textContent = 'Listening'; dictate({ onText: t => { if ($('i-t')) $('i-t').value = t; }, onEnd: err => { if ($('a-msg')) $('a-msg').textContent = err; }, transcribe: async u => isLive() ? (await ai('listen', { mode: 'question', audio: u }))?.text : '' }); },
  rec: async (_, b) => { if (b.dataset.on) return stopMic(); const m = $('a-msg'), lv = $('lvl'); m.textContent = 'Recording'; lv.hidden = false; b.dataset.on = 1; b.textContent = 'Stop'; const c = await record({ seconds: 6, onLevel: l => { const i = lv.firstChild; if (i) i.style.width = Math.min(100, l * 160) + '%'; } }); delete b.dataset.on; b.textContent = 'Record sound'; lv.hidden = true; if (c.error !== undefined) { m.textContent = c.error; return; } S.clip = c.url; m.textContent = 'Sound added'; const t = isLive() && (await ai('listen', { mode: 'scene', audio: c.url }))?.text, heard = t || (c.peak > .35 ? 'Loud sound heard' : ''); const box = $('i-t'); if (box && heard && !/^no unusual/i.test(heard)) box.value = box.value ? `${box.value}, ${heard.toLowerCase()}` : `${heard} at ${ZONES[$('i-z').value]}`; }, prompt: v => { document.activeElement.blur(); ask(v); }, closeReply: () => { askN++; hush(); $('reply').hidden = true; },
  export: () => { const a = document.createElement('a'), u = URL.createObjectURL(new Blob([JSON.stringify({ frames: st.frames.map(({ image, ...f }) => f), index: st.index, entities: st.entities, alerts: st.alerts, logs: st.logs }, null, 2)], { type: 'application/json' })); a.href = u; a.download = 'nightjar-index.json'; a.click(); setTimeout(() => URL.revokeObjectURL(u), 1000); },
};
document.addEventListener('click', e => { const t = e.target.closest('[data-act]'); if (t && ACT[t.dataset.act]) ACT[t.dataset.act](t.dataset.v, t); if (e.target === $('dlg')) $('dlg').close(); });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && $('side').classList.contains('open')) return menu(false);
  const t = e.target, typing = /INPUT|SELECT|TEXTAREA/.test(t.tagName);
  if ((e.key === 'Enter' || e.key === ' ') && t.getAttribute?.('role') === 'button') { e.preventDefault(); return ACT[t.dataset.act]?.(t.dataset.v); }
  if (typing || $('dlg').open || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === ' ' && t.tagName !== 'BUTTON') { e.preventDefault(); ACT.play(); } else if (e.key === 'ArrowRight') { e.preventDefault(); if (S.playing) pause(); go(S.sel + 1); } else if (e.key === 'ArrowLeft') { e.preventDefault(); if (S.playing) pause(); go(S.sel - 1); } else if (e.key === '/') { e.preventDefault(); $('q').focus(); }
});
$('q').oninput = e => { S.f.q = e.target.value.trim(); renderIndex(); };
const rv = t => t.type === 'checkbox' ? t.checked : +t.value;
$('rules').addEventListener('input', e => { const k = e.target.dataset.rule; if (k) reRule(() => S.rules[k] = rv(e.target)); }); // instant here
$('rules').addEventListener('change', e => { const k = e.target.dataset.rule; if (k) act({ op: 'rule', k, v: rv(e.target), label: (RUI.find(r => r[0] === k || r[2] === k) || [, 'after hours'])[1].toLowerCase() }); }); // then for everyone
const strip = $('strip'), colAt = e => { const r = strip.getBoundingClientRect(); return Math.max(0, Math.min(S.all.length - 1, (e.clientX - r.left) / r.width * S.all.length | 0)); };
let drag = false;
strip.onpointerdown = e => { drag = e.pointerType === 'mouse'; if (S.playing) pause(); go(colAt(e)); if (drag) strip.setPointerCapture(e.pointerId); };
strip.onpointermove = e => { const i = colAt(e); if (drag && i !== S.sel && i <= S.head) go(i); const tip = $('tip'), f = S.all[i]; tip.hidden = false; tip.textContent = i <= S.head ? `${clock(f.t)}  ${f.text}` : `${clock(f.t)}, not flown yet`; const w = strip.clientWidth, x = (i + .5) / S.all.length * w, half = tip.offsetWidth / 2; tip.style.left = Math.max(half, Math.min(w - half, x)) + 'px'; };
strip.onpointerup = () => drag = false; strip.onpointerleave = () => $('tip').hidden = true;
new ResizeObserver(() => st && renderStrip()).observe(strip);

FL = Object.fromEntries(fleet().map(x => [x.id, x]));
S.head = S.all.findIndex(f => f.id === 'G06'); S.sel = S.all.findIndex(f => f.id === 'F20');
const hv = () => location.hash.replace(/^#\/?/, ''); // '#/fleet', not '#fleet': a bare hash would scroll to the element with that id
const first = parseRoute(location.hash, VIEWS); S.view = first.view;
rebuild(); buildRules(); renderVoice(); onChange(sync); sync(); showView(S.view, false); checkLive();
if (location.hash !== routeHash(first.view)) { history.replaceState(null, '', routeHash(first.view)); if (!first.valid) toast(`There is no page called "${first.raw.slice(0, 30)}". Showing Overview.`); } // an empty or unknown address is corrected in place, so Back does not land on it
// Back, Forward and a hand-edited address all arrive here. An unknown page never leaves the app: it is replaced by Overview with a message.
const onRoute = () => { const r = parseRoute(location.hash, VIEWS); if (location.hash !== routeHash(r.view)) { history.replaceState(null, '', routeHash(r.view)); if (!r.valid) toast(`There is no page called "${r.raw.slice(0, 30)}". Showing Overview.`); } showView(r.view, false); };
addEventListener('hashchange', onRoute); addEventListener('popstate', onRoute);
join().then(ok => { if (ok) named(() => act({ op: 'here' })); else if (T.error) renderTeam(); });
setInterval(renderTeam, 30000); setInterval(() => st && renderWelcome(), 30000);
$('dlg').addEventListener('close', stopMic);
