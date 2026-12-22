// Voice in and out. Speech recognition and speech are built into the browser; recording is the fallback.
const SR = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
let active = null;
export const canSpeak = 'speechSynthesis' in globalThis;
export function speak(text) {
  if (!canSpeak || !text) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text.replace(/\bF150\b/g, 'F one fifty').replace(/(\d+)x\b/g, '$1 times'));
  u.lang = 'en-US'; u.rate = 1.02;
  const v = speechSynthesis.getVoices().filter(v => v.lang.startsWith('en')); u.voice = v.find(x => /natural|google|samantha|aria/i.test(x.name)) || v[0] || null;
  speechSynthesis.speak(u);
}
export const hush = () => canSpeak && speechSynthesis.cancel();
export function chime(sev) { // short alert tone
  try {
    const c = chime.c ||= new AudioContext(); if (c.state === 'suspended') c.resume();
    (sev === 'critical' ? [880, 660, 880] : [620, 740]).forEach((hz, i) => { const o = c.createOscillator(), g = c.createGain(), t = c.currentTime + i * .16; o.frequency.value = hz; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.1, t + .02); g.gain.exponentialRampToValueAtTime(.001, t + .15); o.connect(g).connect(c.destination); o.start(t); o.stop(t + .16); });
  } catch {}
}
const WHY = e => /NotAllowed|not-allowed|service-not-allowed|Permission/.test(e) ? 'Microphone is blocked. Allow it in the browser, or open the deployed site.' : /NotFound|audio-capture/.test(e) ? 'No microphone found.' : /no-speech/.test(e) ? 'Nothing heard. Try again.' : /network|language/.test(e) ? 'Speech service not reachable. Try Chrome or Edge.' : 'Could not use the microphone.';
export const stop = () => active?.();

/** Dictate one sentence. onText(text, final), onEnd(errorMessage). Falls back to recording + transcribe(dataURL). */
export async function dictate({ onText, onEnd, transcribe }) {
  if (active) return stop(); hush();
  if (SR) {
    const r = new SR(); let err = '', got = ''; r.lang = 'en-US'; r.interimResults = true; r.continuous = false;
    r.onresult = e => { got = [...e.results].map(x => x[0].transcript).join(''); onText(got, false); };
    r.onerror = e => { if (e.error !== 'aborted') err = WHY(e.error); };
    r.onend = () => { active = null; if (got && !err) onText(got, true); onEnd(err); };
    active = () => r.stop();
    try { r.start(); } catch (e) { active = null; onEnd(WHY(e.name)); }
    return;
  }
  const c = await record({ seconds: 7, onLevel() {} });
  if (c.error) return onEnd(c.error);
  const t = await transcribe(c.url); if (t) onText(t, true); onEnd(t ? '' : 'This browser needs Live AI to understand speech. Try Chrome or Edge.');
}
/** Record a clip. Resolves { url, peak } or { error }. */
export async function record({ seconds = 6, onLevel }) {
  if (active) { stop(); return { error: '' }; }
  let s; try { s = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch (e) { return { error: WHY(e.name || '') }; }
  hush();
  const ctx = new AudioContext(), an = ctx.createAnalyser(), buf = new Float32Array(an.fftSize = 1024); ctx.createMediaStreamSource(s).connect(an);
  const type = ['audio/webm', 'audio/mp4', 'audio/ogg'].find(t => MediaRecorder.isTypeSupported(t)), m = new MediaRecorder(s, type ? { mimeType: type, audioBitsPerSecond: 32000 } : {}), parts = []; let peak = 0;
  const meter = setInterval(() => { an.getFloatTimeDomainData(buf); const l = Math.max(...buf.map(Math.abs)); peak = Math.max(peak, l); onLevel(l); }, 80);
  return new Promise(ok => {
    m.ondataavailable = e => e.data.size && parts.push(e.data);
    m.onstop = () => { active = null; clearInterval(meter); clearTimeout(cut); s.getTracks().forEach(t => t.stop()); ctx.close(); const f = new FileReader(); f.onload = () => ok({ url: f.result, peak }); f.readAsDataURL(new Blob(parts, { type: m.mimeType })); };
    active = () => m.state !== 'inactive' && m.stop(); m.start(); const cut = setTimeout(stop, seconds * 1000);
  });
}
