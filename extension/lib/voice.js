// Speech in and out.
//   STT: Sarvam (best for Indian languages) -> Groq Whisper -> browser Web Speech (no key).
//   TTS: Sarvam Bulbul -> ElevenLabs -> browser speechSynthesis (no key).
// Plus short earcons so a blind user always knows when Bolo is listening.

const SARVAM_TTS_LANGS = new Set(["bn-IN", "en-IN", "gu-IN", "hi-IN", "kn-IN", "ml-IN", "mr-IN", "od-IN", "pa-IN", "ta-IN", "te-IN"]);

// Whisper returns language names; map the ones we care about to BCP-47 codes.
const WHISPER_LANGS = {
  hindi: "hi-IN", english: "en-IN", bengali: "bn-IN", telugu: "te-IN", tamil: "ta-IN", marathi: "mr-IN",
  gujarati: "gu-IN", kannada: "kn-IN", malayalam: "ml-IN", punjabi: "pa-IN", urdu: "ur-IN", assamese: "as-IN",
  odia: "od-IN", oriya: "od-IN", nepali: "ne-IN",
};

export const LANG_NAMES = {
  "hi-IN": "Hindi", "en-IN": "English", "bn-IN": "Bengali", "te-IN": "Telugu", "ta-IN": "Tamil", "mr-IN": "Marathi",
  "gu-IN": "Gujarati", "kn-IN": "Kannada", "ml-IN": "Malayalam", "pa-IN": "Punjabi", "od-IN": "Odia", "ur-IN": "Urdu",
  "as-IN": "Assamese", "ne-IN": "Nepali",
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Which STT/TTS will actually be used with these settings. */
// Providers that ran out of credits or rejected the key are skipped for the rest of the session,
// so Bolo keeps working on the next one instead of failing (e.g. Sarvam "402 No credits available").
const dead = new Set();
const isQuotaOrAuth = (e) => [401, 402, 403].includes(e?.status) || /quota|credit|insufficient/i.test(e?.message || "");

/** Speech-to-text providers in the order Bolo will try them (the chosen one first, then the others). */
function sttOrder(s) {
  const all = [s.sarvamKey && "sarvam", s.groqKey && "groq"].filter(Boolean);
  const pref = s.stt === "groq" ? ["groq", "sarvam"] : ["sarvam", "groq"];
  return s.stt === "browser" ? [] : pref.filter((p) => all.includes(p) && !dead.has(p));
}
function ttsOrder(s) {
  const all = [s.sarvamKey && "sarvam", s.elevenKey && "elevenlabs"].filter(Boolean);
  const pref = s.tts === "elevenlabs" ? ["elevenlabs", "sarvam"] : ["sarvam", "elevenlabs"];
  return s.tts === "browser" ? [] : pref.filter((p) => all.includes(p) && !dead.has(p));
}
export function sttProvider(s) { return sttOrder(s)[0] || "browser"; }
export function ttsProvider(s) { return ttsOrder(s)[0] || "browser"; }

// ---------------------------------------------------------------------------
// Earcons: rising tone = "I'm listening", falling tone = "got it".
// ---------------------------------------------------------------------------
let earCtx = null;
export function earcon(kind) {
  try {
    earCtx ||= new AudioContext();
    const [a, b] = kind === "listen" ? [520, 780] : kind === "done" ? [780, 520] : kind === "tick" ? [440, 440] : [300, 300];
    const o = earCtx.createOscillator();
    const g = earCtx.createGain();
    const t = earCtx.currentTime;
    o.frequency.setValueAtTime(a, t);
    o.frequency.linearRampToValueAtTime(b, t + 0.12);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(kind === "tick" ? 0.04 : 0.15, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
    o.connect(g).connect(earCtx.destination);
    o.start(t);
    o.stop(t + 0.18);
  } catch {}
}

// ---------------------------------------------------------------------------
// Recorder: records one utterance, ending it after a pause in speech.
// ---------------------------------------------------------------------------
export class Recorder {
  constructor({ onLevel } = {}) {
    this.onLevel = onLevel;
    this.stream = null;
    this.ctx = null;
    this.analyser = null;
  }

  async open() {
    if (this.stream) return;
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    this.ctx = new AudioContext();
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.ctx.createMediaStreamSource(this.stream).connect(this.analyser);
  }

  level() {
    const buf = new Float32Array(this.analyser.fftSize);
    this.analyser.getFloatTimeDomainData(buf);
    let sum = 0;
    for (const x of buf) sum += x * x;
    return Math.sqrt(sum / buf.length);
  }

  /**
   * Resolve with a Blob holding one utterance, or null if cancelled.
   * Waits for speech, then stops after `silenceMs` of quiet (max 25 s; Sarvam REST takes < 30 s).
   */
  async capture({ isCancelled, silenceMs = 1300, maxMs = 25000 } = {}) {
    await this.open();
    if (this.ctx.state === "suspended") await this.ctx.resume();
    // Calibrate to the room for 300 ms.
    let floor = 0;
    for (let i = 0; i < 6; i++) { floor = Math.max(floor, this.level()); await sleep(50); }
    const threshold = Math.max(0.012, floor * 2.5);

    for (;;) {
      if (isCancelled?.()) return null;
      const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "audio/webm";
      const rec = new MediaRecorder(this.stream, { mimeType: mime });
      const chunks = [];
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      const stopped = new Promise((r) => (rec.onstop = r));
      rec.start(250);

      const t0 = Date.now();
      let spokeAt = 0, loudMs = 0, lastLoud = 0;
      let outcome = "restart";
      while (true) {
        await sleep(50);
        if (isCancelled?.()) { outcome = "cancel"; break; }
        const l = this.level();
        this.onLevel?.(Math.min(1, l * 8));
        const now = Date.now();
        if (l > threshold) {
          loudMs += 50;
          lastLoud = now;
          if (!spokeAt && loudMs >= 150) spokeAt = now;
        } else if (!spokeAt) {
          loudMs = 0;
        }
        if (spokeAt && now - lastLoud > silenceMs) { outcome = "done"; break; }
        if (spokeAt && now - t0 > maxMs) { outcome = "done"; break; }
        if (!spokeAt && now - t0 > 10000) break; // no speech yet: restart so leading silence stays short
      }
      rec.stop();
      await stopped;
      this.onLevel?.(0);
      if (outcome === "cancel") return null;
      if (outcome === "done") return new Blob(chunks, { type: "audio/webm" });
    }
  }

  close() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.ctx?.close().catch(() => {});
    this.stream = this.ctx = this.analyser = null;
  }
}

// ---------------------------------------------------------------------------
// Speech to text
// ---------------------------------------------------------------------------
async function apiError(res, who) {
  let detail = "";
  try { detail = (await res.text()).slice(0, 300); } catch {}
  return Object.assign(new Error(`${who} error ${res.status}: ${detail}`), { status: res.status });
}

/** Transcribe a recorded Blob with the first provider that works. Returns { text, lang, provider }. */
export async function transcribe(blob, s, onError) {
  let lastErr;
  for (const p of sttOrder(s)) {
    try {
      return { ...(await transcribeWith(p, blob, s)), provider: p };
    } catch (e) {
      lastErr = e;
      if (isQuotaOrAuth(e)) dead.add(p);
      onError?.(e);
    }
  }
  throw lastErr || new Error("Recorded audio needs a Sarvam or Groq key; the browser recogniser only works live.");
}

async function transcribeWith(provider, blob, s) {
  const ext = /wav/.test(blob.type) ? "wav" : /mpeg|mp3/.test(blob.type) ? "mp3" : "webm";
  if (provider === "sarvam") {
    const fd = new FormData();
    fd.append("file", blob, `speech.${ext}`);
    fd.append("language_code", s.language === "auto" ? "unknown" : s.language);
    const res = await fetch("https://api.sarvam.ai/speech-to-text", {
      method: "POST",
      headers: { "api-subscription-key": s.sarvamKey },
      body: fd,
    });
    if (!res.ok) throw await apiError(res, "Sarvam speech-to-text");
    const j = await res.json();
    return { text: j.transcript || "", lang: j.language_code || null };
  }
  if (provider === "groq") {
    const fd = new FormData();
    fd.append("file", blob, `speech.${ext}`);
    fd.append("model", "whisper-large-v3");
    fd.append("response_format", "verbose_json");
    if (s.language !== "auto") fd.append("language", s.language.slice(0, 2));
    const res = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${s.groqKey}` },
      body: fd,
    });
    if (!res.ok) throw await apiError(res, "Groq speech-to-text");
    const j = await res.json();
    return { text: (j.text || "").trim(), lang: WHISPER_LANGS[String(j.language || "").toLowerCase()] || null };
  }
  throw new Error("Recorded audio needs a Sarvam or Groq key; the browser recogniser only works live.");
}

/** Live browser recognition (no key). Resolves with { text, lang } or null when cancelled/silent. */
export function browserListen(lang, isCancelled) {
  const SR = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
  if (!SR) return Promise.reject(new Error("This browser has no built-in speech recognition. Add a Sarvam or Groq key."));
  return new Promise((resolve, reject) => {
    const r = new SR();
    r.lang = lang;
    r.interimResults = false;
    r.maxAlternatives = 1;
    let text = "";
    const poll = setInterval(() => { if (isCancelled?.()) r.abort(); }, 200);
    r.onresult = (e) => { text = e.results[0][0].transcript; };
    r.onerror = (e) => { if (e.error !== "no-speech" && e.error !== "aborted") { clearInterval(poll); reject(new Error(`Browser speech: ${e.error}`)); } };
    r.onend = () => { clearInterval(poll); resolve(text ? { text, lang } : null); };
    r.start();
  });
}

// ---------------------------------------------------------------------------
// Text to speech
// ---------------------------------------------------------------------------
let current = null; // { audio | synth, done }
let clipHook = null;
/** Get every clip Bolo speaks (used to put Bolo's real voice into the demo video). */
export function onClip(fn) { clipHook = fn; }

export function stopSpeaking() {
  if (current?.audio) { current.audio.pause(); current.audio.removeAttribute("src"); }
  if (current?.synth) speechSynthesis.cancel();
  const done = current?.done;
  current = null;
  done?.();
}

function play(src, rate, blob) {
  clipHook?.({ src, blob, at: Date.now(), rate: rate || 1 });
  return new Promise((resolve) => {
    const audio = new Audio(src);
    audio.playbackRate = rate || 1;
    current = { audio, done: resolve };
    audio.onended = audio.onerror = () => { current = null; resolve(); };
    audio.play().catch(() => { current = null; resolve(); });
  });
}

/** Speak text in lang with the first voice that works (browser voice last). Resolves with the voice used. */
export async function speak(text, lang, s, onError) {
  text = String(text || "").trim().slice(0, 2400);
  if (!text) return;
  for (const p of ttsOrder(s)) {
    try {
      return await speakWith(p, text, lang, s);
    } catch (e) {
      if (isQuotaOrAuth(e)) dead.add(p);
      onError?.(e);
    }
  }
  await browserSpeak(text, lang, Number(s.speechRate) || 1);
  return "browser";
}

async function speakWith(provider, text, lang, s) {
  {
    if (provider === "sarvam") {
      const res = await fetch("https://api.sarvam.ai/text-to-speech", {
        method: "POST",
        headers: { "api-subscription-key": s.sarvamKey, "Content-Type": "application/json" },
        body: JSON.stringify({
          text,
          language_code: SARVAM_TTS_LANGS.has(lang) ? lang : "hi-IN",
          model: "bulbul:v3",
          speaker: s.sarvamSpeaker || "priya",
          pace: Number(s.speechRate) || 1.0,
        }),
      });
      if (!res.ok) throw await apiError(res, "Sarvam text-to-speech");
      const j = await res.json();
      for (const b64 of j.audios || []) await play(`data:audio/wav;base64,${b64}`);
      return "sarvam";
    }
    if (provider === "elevenlabs") {
      const model = /^(hi|ta|en)/.test(lang) ? "eleven_flash_v2_5" : "eleven_v3";
      const voice = s.elevenVoice || "JBFqnCBsd6RMkjVDRZzb";
      const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_128`, {
        method: "POST",
        headers: { "xi-api-key": s.elevenKey, "Content-Type": "application/json" },
        body: JSON.stringify({ text, model_id: model }),
      });
      if (!res.ok) throw await apiError(res, "ElevenLabs");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      await play(url, Number(s.speechRate) || 1, blob);
      URL.revokeObjectURL(url);
      return "elevenlabs";
    }
  }
  throw new Error(`Unknown voice provider ${provider}`);
}

function browserSpeak(text, lang, rate) {
  return new Promise((resolve) => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    u.rate = rate;
    const voices = speechSynthesis.getVoices();
    const v = voices.find((x) => x.lang === lang) || voices.find((x) => x.lang.startsWith(lang.slice(0, 2)));
    if (v) u.voice = v;
    current = { synth: true, done: resolve };
    u.onend = u.onerror = () => { current = null; resolve(); };
    speechSynthesis.speak(u);
    setTimeout(() => { if (current?.synth && !speechSynthesis.speaking) { current = null; resolve(); } }, 15000);
  });
}
