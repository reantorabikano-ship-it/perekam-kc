// Perekam Forum KC: rekam, salin ucapan, tandai bunyi, dan olah rekaman panjang.
{
const $ = i => document.getElementById(i);
const pad = n => String(n).padStart(2, '0');
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dur = ms => { const s = Math.floor(ms / 1000); return pad(Math.floor(s / 3600)) + ':' + pad(Math.floor(s / 60) % 60) + ':' + pad(s % 60); };
const jam = ts => { const d = new Date(ts); return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const PART_MS = 10 * 60 * 1000;

/* ================= tab ================= */
const tab = which => {
  $('tabRekam').setAttribute('aria-selected', which === 'rekam'); $('tabOlah').setAttribute('aria-selected', which === 'olah');
  $('paneRekam').hidden = which !== 'rekam'; $('paneOlah').hidden = which !== 'olah';
  if (which === 'olah') drawSrc();
};
$('tabRekam').onclick = () => tab('rekam'); $('tabOlah').onclick = () => tab('olah');

/* ================= penyimpanan audio (IndexedDB) ================= */
const store = (() => {
  let p;
  const open = () => p || (p = new Promise((res, rej) => {
    const r = indexedDB.open('perekam-kc', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('parts', { keyPath: 'id' });
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
  const run = (mode, fn) => open().then(d => new Promise((res, rej) => {
    const t = d.transaction('parts', mode); const req = fn(t.objectStore('parts'));
    t.oncomplete = () => res(req ? req.result : undefined); t.onerror = () => rej(t.error);
  }));
  return {
    put: o => run('readwrite', s => s.put(o)),
    all: () => run('readonly', s => s.getAll()).then(a => (a || []).sort((x, y) => x.start - y.start)),
    del: id => run('readwrite', s => s.delete(id)),
    clear: () => run('readwrite', s => s.clear())
  };
})();
const extOf = t => /mp4|m4a|aac/.test(t) ? 'm4a' : /ogg/.test(t) ? 'ogg' : /wav/.test(t) ? 'wav' : /mpeg|mp3/.test(t) ? 'mp3' : 'webm';
function saveBlob(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 3000); }
const stamp = ts => { const d = new Date(ts); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + '.' + pad(d.getMinutes()); };

async function drawParts() {
  let parts = []; try { parts = await store.all(); } catch (e) {}
  $('parts').innerHTML = parts.length ? parts.map(p => '<li><span>' + esc(stamp(p.start)) + ' – ' + esc(jam(p.end).slice(0, 5)) + ' · ' + esc(dur(p.end - p.start)) + ' · ' + (p.blob.size / 1048576).toFixed(1) + ' MB</span><button data-dl="' + p.id + '">Unduh</button><button data-del="' + p.id + '">Hapus</button></li>').join('') : '<li>Belum ada audio.</li>';
}
$('parts').onclick = async e => {
  const dl = e.target.dataset.dl, del = e.target.dataset.del;
  const parts = await store.all();
  if (dl) { const p = parts.find(x => x.id === dl); if (p) saveBlob(p.blob, 'Forum KC ' + stamp(p.start) + '.' + extOf(p.mime)); }
  if (del) { if (e.target.textContent !== 'Yakin?') { e.target.textContent = 'Yakin?'; setTimeout(() => { if (e.target.isConnected) e.target.textContent = 'Hapus'; }, 4000); return; } await store.del(del); drawParts(); }
};
$('dlAll').onclick = async () => { const parts = await store.all(); parts.forEach((p, i) => setTimeout(() => saveBlob(p.blob, 'Forum KC ' + stamp(p.start) + '.' + extOf(p.mime)), i * 800)); };
let armAll = 0;
$('delAll').onclick = async () => {
  if (st.on) return status('Hentikan rekaman dulu.');
  if (Date.now() - armAll > 4000) { armAll = Date.now(); $('delAll').textContent = 'Yakin? Klik lagi'; setTimeout(() => $('delAll').textContent = 'Hapus semua audio', 4000); return; }
  await store.clear(); $('delAll').textContent = 'Hapus semua audio'; drawParts();
};

/* ================= pendeteksi bunyi (YAMNet) ================= */
const GROUPS = [
  { label: 'tawa jamaah', mode: 'sesaat', cls: ['Laughter', 'Giggle', 'Snicker', 'Belly laugh', 'Chuckle, chortle', 'Baby laughter'] },
  { label: 'tepuk tangan', mode: 'sesaat', cls: ['Applause', 'Clapping'] },
  { label: 'sorak jamaah', mode: 'sesaat', cls: ['Cheering', 'Yell', 'Shout'] },
  { label: 'lantunan bersama', mode: 'lama', cls: ['Chant', 'Choir', 'Mantra'] },
  { label: 'nyanyian', mode: 'lama', cls: ['Singing', 'Male singing', 'Female singing'] },
  { label: 'musik', mode: 'lama', cls: ['Music', 'Musical instrument', 'Guitar', 'Drum', 'Percussion', 'Keyboard (musical)', 'Flute', 'Violin, fiddle', 'Gamelan'] },
  { label: 'hujan', mode: 'lama', cls: ['Rain', 'Raindrop', 'Rain on surface'] },
  { label: 'guntur', mode: 'sesaat', cls: ['Thunder', 'Thunderstorm'] },
  { label: 'tangis bayi', mode: 'sesaat', cls: ['Baby cry, infant cry'] },
  { label: 'sirene', mode: 'sesaat', cls: ['Siren', 'Emergency vehicle', 'Police car (siren)', 'Ambulance (siren)'] }
];
let clf = null, clfLoading = null;
function loadClf(say) {
  if (clf) return Promise.resolve(clf);
  if (clfLoading) return clfLoading;
  const V = '0.10.0', BASE = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-audio@' + V;
  clfLoading = (async () => {
    say && say('Memuat pendeteksi bunyi…');
    let m; try { m = await import(BASE); } catch (e) { m = await import(BASE + '/audio_bundle.mjs'); }
    const fs = await m.FilesetResolver.forAudioTasks(BASE + '/wasm');
    clf = await m.AudioClassifier.createFromOptions(fs, { baseOptions: { modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/audio_classifier/yamnet/float32/1/yamnet.tflite' }, maxResults: 12, scoreThreshold: 0.08 });
    return clf;
  })().catch(e => { clfLoading = null; say && say('Pendeteksi bunyi gagal dimuat (perlu internet saat pertama).'); return null; });
  return clfLoading;
}
// detektor dengan status sendiri; add(label, ts) dipanggil saat bunyi terdeteksi
function makeDetector(add, onChip) {
  const gs = GROUPS.map(() => ({ hits: 0, last: -1e15, active: false, miss: 0 }));
  return {
    feed(buf, rate, at, thr) {
      if (!clf) return;
      let res; try { res = clf.classify(buf, rate) || []; } catch (e) { return; }
      const scores = {};
      for (const r of res) for (const c of (r.classifications && r.classifications[0] ? r.classifications[0].categories : [])) {
        const n = c.categoryName || c.displayName; if (n) scores[n] = Math.max(scores[n] || 0, c.score);
      }
      GROUPS.forEach((g, i) => {
        const s = Math.max(0, ...g.cls.map(c => scores[c] || 0)); const q = gs[i];
        if (g.mode === 'sesaat') { if (s >= thr && at - q.last > 8000) { q.last = at; add(g.label, at); onChip && onChip(g.label); } }
        else if (s >= thr) { q.hits++; q.miss = 0; if (!q.active && q.hits >= 3) { q.active = true; add(g.label + ' mulai', at - 2000); onChip && onChip(g.label); } }
        else { q.hits = 0; if (q.active && ++q.miss >= 15) { q.active = false; add(g.label + ' berhenti', at - 15000); } }
      });
    },
    end(at) { GROUPS.forEach((g, i) => { const q = gs[i]; if (q.active) { q.active = false; add(g.label + ' berhenti', at); } q.hits = 0; q.miss = 0; }); }
  };
}

/* ================= format transkrip ================= */
function asText(E) { return E.map(e => e.k === 'sesi' ? '\n=== ' + e.x + ' (' + jam(e.ts).slice(0, 5) + ') ===' : '[' + jam(e.ts) + '] ' + (e.k === 'bunyi' ? '[suara: ' + e.x + ']' : e.x)).join('\n').trim(); }
function srtTime(ms) { ms = Math.max(0, Math.round(ms)); return pad(Math.floor(ms / 3600000)) + ':' + pad(Math.floor(ms / 60000) % 60) + ':' + pad(Math.floor(ms / 1000) % 60) + ',' + String(ms % 1000).padStart(3, '0'); }
function asSrt(E) {
  const L = E.filter(e => e.k !== 'sesi'); if (!L.length) return ''; const t0 = L[0].ts;
  return L.map((e, i) => { const a = e.ts - t0; const nx = i + 1 < L.length ? L[i + 1].ts - t0 : a + 4000; const b = Math.max(a + 800, Math.min(e.te ? e.te - t0 : nx, a + 8000)); return (i + 1) + '\n' + srtTime(a) + ' --> ' + srtTime(b) + '\n' + (e.k === 'bunyi' ? '[' + e.x + ']' : e.x) + '\n'; }).join('\n');
}
function drawList(el, E, empty) {
  if (!E.length) { el.innerHTML = '<li class="empty">' + empty + '</li>'; return; }
  const near = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  el.innerHTML = E.map(e => '<li class="' + e.k + '"><time>' + jam(e.ts) + '</time><span>' + (e.k === 'bunyi' ? '[' + esc(e.x) + ']' : e.k === 'sesi' ? '=== ' + esc(e.x) + ' ===' : esc(e.x)) + '</span></li>').join('');
  if (near) el.scrollTop = el.scrollHeight;
}
function insertSorted(E, e) { let i = E.length; while (i > 0 && E[i - 1].ts > e.ts) i--; E.splice(i, 0, e); }
const fileName = ext => 'Forum KC ' + stamp(Date.now()) + '.' + ext;
function exporter(getE, say) {
  return {
    copy: () => { const t = asText(getE()); if (!t) return say('Transkrip masih kosong.'); navigator.clipboard.writeText(t).then(() => say('Transkrip disalin. Tempel di kolom Transkrip pada Juru Tulis.'), () => { saveBlob(new Blob([t], { type: 'text/plain' }), fileName('txt')); say('Salin otomatis ditolak; transkrip diunduh sebagai .txt.'); }); },
    txt: () => { const t = asText(getE()); if (!t) return say('Transkrip masih kosong.'); saveBlob(new Blob([t], { type: 'text/plain;charset=utf-8' }), fileName('txt')); },
    srt: () => { const t = asSrt(getE()); if (!t) return say('Transkrip masih kosong.'); saveBlob(new Blob([t], { type: 'text/plain;charset=utf-8' }), fileName('srt')); }
  };
}

/* ================= perekam ================= */
const KEY = 'perekam-kc.v1';
const st = { on: false, t0: 0, base: 0, entries: [], mr: null, partStart: 0, chunks: [], rotate: null, stream: null, ctx: null, proc: null, sr: null, srWant: false, wake: null, tick: null, utterAt: null, det: null };
try { const s = JSON.parse(localStorage.getItem(KEY) || 'null'); if (s && Array.isArray(s.entries)) { st.entries = s.entries; st.base = s.base || 0; } } catch (e) {}
let saveT; const persist = () => { clearTimeout(saveT); saveT = setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify({ entries: st.entries, base: st.base })); } catch (e) {} }, 500); };
const status = s => $('status').textContent = s;
const elapsed = () => st.base + (st.on ? Date.now() - st.t0 : 0);
const draw = () => drawList($('list'), st.entries, 'Belum ada rekaman.');
function add(k, x, at) { if (!x) return; insertSorted(st.entries, { k, x, ts: at || Date.now() }); draw(); persist(); }
function chip(label) { const c = document.createElement('span'); c.className = 'chip new'; c.textContent = label; $('chips').prepend(c); setTimeout(() => c.classList.remove('new'), 2500); while ($('chips').children.length > 8) $('chips').lastChild.remove(); }

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
if (!SR) { $('optSpeech').checked = false; $('optSpeech').disabled = true; }
function startSR() {
  if (!SR || !$('optSpeech').checked) return;
  st.srWant = true; const r = new SR(); st.sr = r;
  r.lang = $('lang').value; r.continuous = true; r.interimResults = true;
  r.onresult = ev => {
    let interim = '';
    for (let i = ev.resultIndex; i < ev.results.length; i++) {
      const res = ev.results[i]; if (!st.utterAt) st.utterAt = Date.now();
      if (res.isFinal) { add('ucap', res[0].transcript.trim(), st.utterAt); st.utterAt = null; } else interim += res[0].transcript;
    }
    $('partial').textContent = interim;
  };
  r.onerror = ev => {
    if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') { st.srWant = false; status('Penyalinan ucapan langsung ditolak peramban. Audio tetap direkam; salin belakangan di tab Olah rekaman.'); }
    else if (ev.error === 'network') status('Penyalinan ucapan langsung butuh internet. Mencoba menyambung lagi…');
    else if (ev.error === 'audio-capture') { st.srWant = false; status('Mikrofon tidak bisa dipakai bersamaan untuk salin langsung. Audio tetap direkam; salin belakangan di tab Olah rekaman.'); }
  };
  r.onend = () => { $('partial').textContent = ''; if (st.on && st.srWant && st.sr === r) setTimeout(() => { if (st.on && st.sr === r) { try { r.start(); } catch (e) {} } }, 250); };
  try { r.start(); } catch (e) {}
}
function stopSR() { st.srWant = false; const r = st.sr; st.sr = null; if (r) { try { r.stop(); } catch (e) {} } const p = $('partial').textContent.trim(); if (st.utterAt && p) add('ucap', p, st.utterAt); st.utterAt = null; $('partial').textContent = ''; }
$('lang').onchange = () => { if (st.on && st.sr) { stopSR(); startSR(); } };

function setupAudio(stream) {
  const ctx = new (window.AudioContext || window.webkitAudioContext)(); st.ctx = ctx;
  const src = ctx.createMediaStreamSource(stream);
  const proc = ctx.createScriptProcessor(4096, 1, 1); st.proc = proc;
  const mute = ctx.createGain(); mute.gain.value = 0;
  st.det = makeDetector((x, at) => add('bunyi', x, at), chip);
  let parts = [], n = 0;
  proc.onaudioprocess = ev => {
    const d = ev.inputBuffer.getChannelData(0);
    let sum = 0; for (let i = 0; i < d.length; i += 4) sum += d[i] * d[i];
    $('lvl').style.width = Math.min(100, Math.sqrt(sum / (d.length / 4)) * 400) + '%';
    if (!clf || !$('optSound').checked) { parts = []; n = 0; return; }
    parts.push(new Float32Array(d)); n += d.length;
    if (n >= ctx.sampleRate) { const all = new Float32Array(n); let o = 0; for (const p of parts) { all.set(p, o); o += p.length; } parts = []; n = 0; st.det.feed(all, ctx.sampleRate, Date.now() - 500, parseFloat($('sens').value)); }
  };
  src.connect(proc); proc.connect(mute); mute.connect(ctx.destination);
}
function pickMime() { for (const t of ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']) if (window.MediaRecorder && MediaRecorder.isTypeSupported(t)) return t; return ''; }
function startPart() {
  if (!window.MediaRecorder || !st.stream) return;
  const mime = pickMime(); let mr;
  try { mr = new MediaRecorder(st.stream, mime ? { mimeType: mime, audioBitsPerSecond: 32000 } : undefined); } catch (e) { status('Audio tidak bisa disimpan di peramban ini.'); return; }
  const chunks = [], start = Date.now();
  mr.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
  mr.onstop = async () => {
    if (!chunks.length) return;
    const type = mr.mimeType || mime || 'audio/webm';
    try { await store.put({ id: 'p' + start, start, end: Date.now(), mime: type, blob: new Blob(chunks, { type }) }); } catch (e) { status('Gagal menyimpan audio ke perangkat (memori penuh?). Segera unduh audio yang ada.'); }
    drawParts();
  };
  mr.start(5000); st.mr = mr;
}
function rotatePart() { const old = st.mr; startPart(); if (old && old.state !== 'inactive') old.stop(); }

async function start() {
  if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { status('Mikrofon diblokir: buka halaman lewat alamat https di Chrome atau Edge.'); return; }
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true } }); }
  catch (e) { status(e && e.name === 'NotAllowedError' ? 'Izin mikrofon ditolak. Ketuk ikon gembok di bilah alamat → Izin → Mikrofon: Izinkan. Cek juga Setelan Android → Aplikasi → Chrome → Izin → Mikrofon.' : e && e.name === 'NotReadableError' ? 'Mikrofon sedang dipakai aplikasi lain. Tutup aplikasi itu lalu coba lagi.' : 'Mikrofon tidak bisa dipakai (' + ((e && e.name) || 'galat') + ').'); return; }
  st.stream = stream; st.on = true; st.t0 = Date.now();
  startPart(); st.rotate = setInterval(rotatePart, PART_MS);
  setupAudio(stream);
  if ($('optSound').checked) loadClf(status);
  startSR();
  try { st.wake = await navigator.wakeLock.request('screen'); } catch (e) { st.wake = null; }
  $('rec').classList.add('on'); $('rec').textContent = 'Berhenti'; $('rec').setAttribute('aria-label', 'Berhenti merekam');
  status('Merekam. Audio disimpan per 10 menit.' + (SR && $('optSpeech').checked ? ' Salin ucapan langsung aktif.' : ''));
  st.tick = setInterval(() => { $('clock').textContent = dur(elapsed()); }, 500);
}
function stop() {
  stopSR();
  st.base = elapsed(); st.on = false; clearInterval(st.tick); clearInterval(st.rotate);
  const mr = st.mr; st.mr = null; if (mr && mr.state !== 'inactive') mr.stop();
  if (st.det) st.det.end(Date.now());
  if (st.proc) { st.proc.onaudioprocess = null; st.proc = null; }
  if (st.ctx) { st.ctx.close().catch(() => {}); st.ctx = null; }
  if (st.stream) { st.stream.getTracks().forEach(t => t.stop()); st.stream = null; }
  if (st.wake) { st.wake.release().catch(() => {}); st.wake = null; }
  $('lvl').style.width = '0';
  $('rec').classList.remove('on'); $('rec').textContent = 'Lanjut'; $('rec').setAttribute('aria-label', 'Lanjutkan merekam');
  status('Berhenti. Audio tersimpan di bagian "Audio tersimpan". Olah di tab Olah rekaman.');
  persist();
}
$('rec').onclick = () => st.on ? stop() : start();
document.addEventListener('visibilitychange', async () => {
  if (!st.on) return;
  if (document.visibilityState === 'visible' && !st.wake) { try { st.wake = await navigator.wakeLock.request('screen'); } catch (e) {} }
  if (document.visibilityState === 'hidden' && st.mr) { try { st.mr.requestData(); } catch (e) {} }
});
window.addEventListener('beforeunload', e => { if (st.on) { e.preventDefault(); e.returnValue = ''; } });
$('sesiBtn').onclick = () => { const s = $('sesi'); add('sesi', 'SESI: ' + s.value); if (s.selectedIndex < s.options.length - 1) s.selectedIndex++; };
$('optSound').onchange = () => { if ($('optSound').checked && st.on) loadClf(status); };
$('optSpeech').onchange = () => { if (!st.on) return; if ($('optSpeech').checked) startSR(); else stopSR(); };
const ex1 = exporter(() => st.entries, status);
$('copy').onclick = ex1.copy; $('dlTxt').onclick = ex1.txt; $('dlSrt').onclick = ex1.srt;
let armed = 0;
$('clear').onclick = () => {
  if (st.on) return status('Hentikan rekaman dulu sebelum menghapus.');
  if (Date.now() - armed > 4000) { armed = Date.now(); $('clear').textContent = 'Yakin? Klik lagi'; setTimeout(() => $('clear').textContent = 'Hapus transkrip', 4000); return; }
  st.entries = []; st.base = 0; $('clock').textContent = '00:00:00'; $('clear').textContent = 'Hapus transkrip'; $('rec').textContent = 'Mulai'; draw(); persist(); status('Transkrip langsung dihapus. Audio tersimpan tidak ikut terhapus.');
};

/* ================= olah rekaman ================= */
const ost = { entries: [], running: false, abort: false, worker: null };
const OKEY = 'perekam-kc.olah.v1';
try { const s = JSON.parse(localStorage.getItem(OKEY) || 'null'); if (s) { if (Array.isArray(s.entries)) ost.entries = s.entries; if (s.prompt) $('prompt').value = s.prompt; if (s.key) { $('groqKey').value = s.key; $('rememberKey').checked = true; } } } catch (e) {}
const opersist = () => { try { localStorage.setItem(OKEY, JSON.stringify({ entries: ost.entries, prompt: $('prompt').value, key: $('rememberKey').checked ? $('groqKey').value : '' })); } catch (e) {} };
$('prompt').addEventListener('input', opersist); $('rememberKey').onchange = opersist; $('groqKey').addEventListener('change', opersist);
const osay = s => $('ostatus').textContent = s;
const odraw = () => drawList($('olist'), ost.entries, 'Hasil olahan muncul di sini.');
const ex2 = exporter(() => ost.entries, osay);
$('ocopy').onclick = ex2.copy; $('odlTxt').onclick = ex2.txt; $('odlSrt').onclick = ex2.srt;
const engine = () => $('engGroq').checked ? 'groq' : 'local';
const engUI = () => { $('groqBox').hidden = engine() !== 'groq'; $('localBox').hidden = engine() !== 'local'; };
$('engGroq').onchange = engUI; $('engLocal').onchange = engUI; engUI();

async function drawSrc() {
  let parts = []; try { parts = await store.all(); } catch (e) {}
  $('srcParts').innerHTML = parts.length ? parts.map(p => '<li><label style="display:flex;gap:10px;align-items:center;flex:1"><input type="checkbox" data-src="' + p.id + '" checked><span>' + esc(stamp(p.start)) + ' – ' + esc(jam(p.end).slice(0, 5)) + ' · ' + esc(dur(p.end - p.start)) + '</span></label></li>').join('') : '<li>Belum ada audio tersimpan dari perekam.</li>';
}

// dekode ke 16 kHz mono
async function decode16k(blob) {
  const buf = await blob.arrayBuffer();
  const Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const ab = await new Ctx(1, 16000, 16000).decodeAudioData(buf);
  if (ab.numberOfChannels === 1) return ab.getChannelData(0);
  const out = new Float32Array(ab.length);
  for (let c = 0; c < ab.numberOfChannels; c++) { const d = ab.getChannelData(c); for (let i = 0; i < d.length; i++) out[i] += d[i] / ab.numberOfChannels; }
  return out;
}
// potong ±10 menit di titik paling hening dalam 20 detik terakhir
function cuts(pcm, rate = 16000, target = 600) {
  const out = []; let s = 0; const T = target * rate, W = 20 * rate, F = rate / 2;
  while (pcm.length - s > T + 30 * rate) {
    let best = s + T, bestE = Infinity;
    for (let p = s + T - W; p <= s + T - F; p += F / 2) { let e = 0; for (let i = p; i < p + F; i += 8) e += pcm[i] * pcm[i]; if (e < bestE) { bestE = e; best = p + F / 2; } }
    out.push([s, best]); s = best;
  }
  out.push([s, pcm.length]);
  return out;
}
function wav16(pcm) {
  const b = new ArrayBuffer(44 + pcm.length * 2), v = new DataView(b);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + pcm.length * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 16000, true); v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) { const x = Math.max(-1, Math.min(1, pcm[i])); v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true); }
  return new Blob([b], { type: 'audio/wav' });
}
const HALU = /(terima kasih (telah|sudah|atas) (menonton|mendengarkan)|jangan lupa (like|subscribe)|subtitle|amara\.org|sub(s|titles)? by|terjemahan oleh|ditranskripsi oleh)/i;
function cleanText(t) { t = String(t || '').replace(/\s+/g, ' ').trim(); if (!t || HALU.test(t) || /^[\W\d_]+$/.test(t)) return ''; return t; }

async function groq(pcm) {
  const key = $('groqKey').value.trim(); if (!key) throw new Error('Isi kunci API Groq dulu.');
  const fd = new FormData();
  fd.append('file', wav16(pcm), 'potongan.wav'); fd.append('model', $('groqModel').value); fd.append('language', 'id');
  fd.append('response_format', 'verbose_json'); fd.append('temperature', '0'); fd.append('prompt', $('prompt').value.slice(0, 600));
  for (let i = 0; i < 4; i++) {
    let r;
    try { r = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', { method: 'POST', headers: { Authorization: 'Bearer ' + key }, body: fd }); }
    catch (e) { if (i < 3) { osay('Koneksi ke Groq terputus, mencoba lagi…'); await sleep(5000 * (i + 1)); continue; } throw new Error('Tidak bisa menghubungi Groq. Periksa internet.'); }
    if (r.status === 429 || r.status >= 500) { const ra = parseFloat(r.headers.get('retry-after')) || 20 * (i + 1); osay('Groq meminta jeda ' + Math.round(ra) + ' detik…'); await sleep(ra * 1000); continue; }
    if (r.status === 401) throw new Error('Kunci API Groq ditolak. Periksa kembali kuncinya.');
    if (!r.ok) { let m = ''; try { m = (await r.json()).error.message; } catch (e) {} throw new Error('Groq menolak permintaan (' + r.status + ')' + (m ? ': ' + m : '')); }
    const j = await r.json();
    return (j.segments || [{ start: 0, end: null, text: j.text }]).filter(s => !(s.no_speech_prob > 0.6 && (s.avg_logprob || 0) < -0.8)).map(s => ({ start: s.start || 0, end: s.end, text: s.text }));
  }
  throw new Error('Groq terus sibuk. Coba lagi nanti.');
}
function local(pcm) {
  if (!ost.worker) {
    ost.worker = new Worker('whisper-worker.js', { type: 'module' });
  }
  const id = Math.random().toString(36).slice(2);
  return new Promise((res, rej) => {
    const w = ost.worker;
    const on = ({ data }) => {
      if (data.type === 'dl') { const pct = data.total ? Math.round(data.loaded / data.total * 100) : 0; osay('Mengunduh model ' + (data.file || '') + ' ' + pct + '%…'); return; }
      if (data.type === 'ready') { osay('Model siap (' + (data.device === 'webgpu' ? 'WebGPU' : 'prosesor') + '). Menyalin…'); return; }
      if (data.id !== id) return;
      w.removeEventListener('message', on);
      data.type === 'done' ? res(data.chunks) : rej(new Error('Mesin di perangkat gagal: ' + data.message));
    };
    w.addEventListener('message', on);
    w.onerror = e => { w.removeEventListener('message', on); rej(new Error('Mesin di perangkat gagal dimuat.')); };
    const copy = pcm.slice();
    w.postMessage({ id, model: $('localModel').value, device: navigator.gpu ? 'webgpu' : 'wasm', audio: copy }, [copy.buffer]);
  });
}

$('go').onclick = async () => {
  if (ost.running) return;
  const ids = [...document.querySelectorAll('[data-src]')].filter(c => c.checked).map(c => c.dataset.src);
  const files = [...$('files').files];
  if (!ids.length && !files.length) return osay('Pilih audio tersimpan atau unggah file dulu.');
  if (engine() === 'groq' && !$('groqKey').value.trim()) return osay('Isi kunci API Groq dulu, atau pilih mesin di perangkat.');
  const all = await store.all();
  const [hh, mm] = ($('startTime').value || '20:00').split(':').map(Number);
  const base = new Date(); base.setHours(hh, mm, 0, 0);
  const srcs = [...all.filter(p => ids.includes(p.id)).map(p => ({ name: stamp(p.start), blob: p.blob, start: p.start, known: true })), ...files.map(f => ({ name: f.name, blob: f, start: null, known: false }))];
  ost.entries = []; odraw(); ost.running = true; ost.abort = false;
  $('go').disabled = true; $('halt').hidden = false; $('bar').hidden = false;
  const doSound = $('olahSound').checked; if (doSound) await loadClf(osay);
  const t0 = Date.now(); let doneSec = 0, fileClock = base.getTime();
  let totalSec = all.filter(p => ids.includes(p.id)).reduce((t, p) => t + (p.end - p.start) / 1000, 0);
  const prog = (extra) => { $('bar').firstElementChild.style.width = (totalSec ? Math.min(100, doneSec / totalSec * 100) : 0) + '%'; const spent = (Date.now() - t0) / 1000; const eta = doneSec > 0 ? (totalSec - doneSec) * spent / doneSec : 0; osay((extra || '') + (doneSec > 0 ? ' · sisa ±' + dur(eta * 1000) : '')); };
  try {
    for (let si = 0; si < srcs.length && !ost.abort; si++) {
      const s = srcs[si];
      osay('Membaca ' + s.name + ' (' + (si + 1) + '/' + srcs.length + ')…');
      let pcm;
      try { pcm = await decode16k(s.blob); } catch (e) { osay('Gagal membaca ' + s.name + ': format tidak didukung atau file terlalu besar untuk memori. Lewati.'); await sleep(2500); continue; }
      const startTs = s.known ? s.start : fileClock;
      if (!s.known) fileClock += pcm.length / 16 | 0;
      if (!s.known) totalSec += pcm.length / 16000;
      if (doSound && clf) {
        const det = makeDetector((x, at) => { insertSorted(ost.entries, { k: 'bunyi', x, ts: at }); });
        for (let i = 0; i + 16000 <= pcm.length && !ost.abort; i += 16000) { det.feed(pcm.subarray(i, i + 16000), 16000, startTs + i / 16, 0.3); if (i % (16000 * 120) === 0) { odraw(); await sleep(0); } }
        det.end(startTs + pcm.length / 16);
        odraw();
      }
      const segs = cuts(pcm);
      for (let ci = 0; ci < segs.length && !ost.abort; ci++) {
        const [a, b] = segs[ci]; const piece = pcm.subarray(a, b);
        prog('Menyalin ' + s.name + ' potongan ' + (ci + 1) + '/' + segs.length);
        const res = engine() === 'groq' ? await groq(piece) : await local(piece);
        for (const r of res) { const x = cleanText(r.text); if (!x) continue; const ts = startTs + a / 16 + r.start * 1000; insertSorted(ost.entries, { k: 'ucap', x, ts, te: r.end != null ? startTs + a / 16 + r.end * 1000 : undefined }); }
        odraw(); opersist();
        doneSec += (b - a) / 16000;
      }
      pcm = null;
    }
    $('bar').firstElementChild.style.width = '100%';
    osay(ost.abort ? 'Dihentikan. Hasil yang sudah jadi tetap tersimpan di bawah.' : 'Selesai dalam ' + dur(Date.now() - t0) + '. Tekan "Salin untuk Juru Tulis".');
  } catch (e) {
    osay('Berhenti: ' + ((e && e.message) || 'kesalahan tak dikenal') + ' Hasil yang sudah jadi tetap tersimpan.');
  } finally {
    ost.running = false; $('go').disabled = false; $('halt').hidden = true; opersist();
  }
};
$('halt').onclick = () => { ost.abort = true; osay('Menghentikan setelah potongan ini selesai…'); };

/* ================= awal ================= */
draw(); odraw(); drawParts(); $('clock').textContent = dur(st.base);
if (st.entries.length) $('rec').textContent = 'Lanjut';
if (!window.isSecureContext || !navigator.mediaDevices) { status('Mikrofon diblokir karena halaman dibuka dari alamat yang tidak aman. Buka lewat alamat https.'); $('rec').disabled = true; }
else if (!SR) status('Peramban ini tidak mendukung salin ucapan langsung. Rekam saja, lalu salin di tab Olah rekaman.');
}
