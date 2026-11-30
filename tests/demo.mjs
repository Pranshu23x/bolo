// Records the demo: a spoken Hindi request -> Bolo fills the pension form -> read-back catches the
// portal's PIN-code bug -> spoken "हाँ" -> submitted. Output: demo/bolo-demo.mp4 (with both voices and
// captions) and demo/bolo-demo.gif (sped up, for the README).   Usage: node tests/demo.mjs
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { servePortal } from "../scripts/serve-portal.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXT = path.join(ROOT, "extension");
const OUT = path.join(ROOT, "demo");
const WORK = path.join(ROOT, "test-results", `demo-${Date.now()}`); // fresh folder per recording
const PORTAL = "http://localhost:8080";
fs.mkdirSync(WORK, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });

const KEYS = {};
for (const line of fs.readFileSync(path.join(ROOT, ".env.local"), "utf8").split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(\S+)\s*$/);
  if (m) KEYS[m[1]] = m[2];
}
if (!KEYS.GROQ_API_KEY || !(KEYS.SARVAM_API_KEY || KEYS.ELEVENLABS_API_KEY)) throw new Error("The demo needs GROQ_API_KEY and a Sarvam or ElevenLabs key in .env.local");

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const W_PORTAL = 860, W_PANEL = 420, H = 760;

// Which demo to record: a real website (read-only, nothing is booked or submitted) or the practice portal.
const SCENARIO = process.argv[2] || "pension";
const GAVE_UP = /नहीं दिख|नहीं मिल|नहीं पा|could not|couldn't|unable|अनुमान|शायद|guess|probably/i;
const SCENARIOS = {
  pension: {
    start: PORTAL + "/",
    say: "नमस्ते। मेरा नाम रमेश कुमार है। मेरे लिए डेमो सेवा पोर्टल पर वृद्धावस्था पेंशन का फ़ॉर्म भर दो।",
    real: false,
  },
  irctc: {
    start: "https://www.irctc.co.in/nget/train-search",
    say: "आईआरसीटीसी की वेबसाइट पर परसों नई दिल्ली से पटना जाने वाली ट्रेनें ढूंढो और पहली तीन ट्रेनों के नाम और छूटने का समय बताओ।",
    real: true,
    clarify: "परसों की, यानी दो दिन बाद की। नई दिल्ली से पटना। जो भी पॉपअप आए उसे बंद कर दो और ट्रेनें खोजो।",
    success: (t) => /एक्सप्रेस|express|राजधानी|rajdhani|संपूर्ण|sampoorna|\b\d{5}\b/i.test(t),
  },
  wikipedia: {
    start: "https://hi.wikipedia.org/",
    say: "विकिपीडिया पर कल्पना चावला को खोजो और बताओ कि वो कहाँ पैदा हुई थीं और उनका जन्म कब हुआ था।",
    real: true,
    clarify: "हिंदी विकिपीडिया के सर्च बॉक्स में कल्पना चावला लिखकर खोजो।",
    success: (t) => /करनाल|Karnal/.test(t) && /1962|१९६२/.test(t),
  },
  indiapost: {
    start: "https://www.indiapost.gov.in/",
    say: "इंडिया पोस्ट की वेबसाइट पर पटना के गांधी मैदान डाकघर का पिन कोड ढूंढकर बताओ।",
    real: true,
    clarify: "पटना, बिहार का गांधी मैदान डाकघर। पिन कोड खोजने वाली सेवा इस्तेमाल करो।",
    success: (t) => /\b8000\d\d\b|8 0 0 0 \d \d/.test(t),
  },
};
const SC = SCENARIOS[SCENARIO];
if (!SC) throw new Error(`Unknown scenario ${SCENARIO}. Use: ${Object.keys(SCENARIOS).join(", ")}`);

let sarvamDead = false;
function pcmToWav(pcm, rate = 16000) {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + pcm.length, 4); h.write("WAVE", 8); h.write("fmt ", 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}
// The simulated user's voice: Sarvam if it has credits, otherwise ElevenLabs. Returns a 16-bit PCM WAV.
async function userVoiceWav(text, lang = "hi-IN") {
  if (KEYS.SARVAM_API_KEY && !sarvamDead) {
    const res = await fetch("https://api.sarvam.ai/text-to-speech", {
      method: "POST",
      headers: { "api-subscription-key": KEYS.SARVAM_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ text, language_code: lang, model: "bulbul:v3", speaker: "shubh", speech_sample_rate: 16000 }),
    });
    if (res.ok) return Buffer.from((await res.json()).audios[0], "base64");
    if ([401, 402, 403].includes(res.status)) sarvamDead = true;
    else throw new Error(`Sarvam TTS ${res.status}`);
  }
  if (!KEYS.ELEVENLABS_API_KEY) throw new Error("No Sarvam credits and no ElevenLabs key for the simulated user's voice");
  const res = await fetch("https://api.elevenlabs.io/v1/text-to-speech/pNInz6obpgDQGcFmaJgB?output_format=pcm_16000", {
    method: "POST",
    headers: { "xi-api-key": KEYS.ELEVENLABS_API_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ text, model_id: /^(hi|ta|en)/.test(lang) ? "eleven_flash_v2_5" : "eleven_v3" }),
  });
  if (!res.ok) throw new Error(`ElevenLabs ${res.status}: ${(await res.text()).slice(0, 150)}`);
  return pcmToWav(Buffer.from(await res.arrayBuffer()));
}
const sarvamWav = (text) => userVoiceWav(text);

const PROFILE_ANSWERS = [
  [/भेज दूँ|भेजूँ|भेज दूं|भेजूं|send/i, "हाँ, भेज दो।"],
  [/कैप्चा|captcha|अक्षर|चित्र/i, "captcha"],
  [/otp|ओटीपी/i, "otp"],
  [/पता|ज़िला|जिला|पिन|बैंक|खाता|ifsc/i, "मेरा पता हाउस 14, गांधी नगर है। ज़िला खोरधा है। पिन कोड 751001 है। बैंक खाता संख्या 123456789012 है और IFSC कोड SBIN0001234 है।"],
  [/जन्म|मोबाइल|आधार|लिंग/i, "मेरी जन्म तिथि 12 मार्च 1958 है। मोबाइल नंबर 9876543210 है। मैं पुरुष हूँ। आधार नंबर 234567890123 है।"],
];


// A real user answers what is still missing: the captcha (if not typed yet), the OTP (if one was sent), or both.
async function humanAnswer(page, q) {
  const st = await page.evaluate(() => ({ c: window.__demoCaptcha || "", o: window.__demoOtp || "", typed: document.querySelector("#captcha")?.value || "" }));
  const askC = /कैप्चा|captcha|अक्षर|चित्र|तस्वीर|picture|letters/i.test(q), askO = /otp|ओटीपी|one.time/i.test(q);
  const parts = [];
  if (askC && st.c && st.typed.replace(/\s/g, "").toUpperCase() !== st.c) parts.push(`कैप्चा के अक्षर ${st.c.split("").join(" ")} हैं`);
  if (askO && st.o) parts.push(`ओटीपी ${st.o} है`);
  if (!parts.length && askO && !st.o) parts.push("अभी कोई ओटीपी नहीं आया, पहले ओटीपी भेजिए");
  return parts.length ? parts.join("। ") : null;
}

const server = await servePortal(8080);
const ctx = await chromium.launchPersistentContext(path.join(WORK, "profile"), {
  headless: false,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required", "--mute-audio", "--window-position=0,0", `--window-size=${W_PORTAL},${H + 120}`],
  viewport: { width: W_PORTAL, height: H },
  recordVideo: { dir: WORK, size: { width: W_PORTAL, height: H } },
});
let [sw] = ctx.serviceWorkers();
if (!sw) sw = await ctx.waitForEvent("serviceworker");
const extId = new URL(sw.url()).host;

const portal = ctx.pages()[0] || (await ctx.newPage());
const t0Portal = Date.now();
await portal.goto(SC.start, { waitUntil: "domcontentloaded", timeout: 45000 }).catch((e) => log("start page slow:", e.message.slice(0, 80)));

// Bolo's panel in its own window on the right, so both stay visible (and recorded) side by side.
const popupPromise = ctx.waitForEvent("page");
await sw.evaluate(([url, left, w, h]) => chrome.windows.create({ url, type: "popup", left, top: 0, width: w, height: h }), [`chrome-extension://${extId}/sidepanel.html?autostart=0`, W_PORTAL + 10, W_PANEL, H + 40]);
const panel = await popupPromise;
const t0Panel = Date.now();
await panel.setViewportSize({ width: W_PANEL, height: H });
await panel.waitForFunction(() => !!globalThis.__bolo);
await panel.evaluate(async (k) => {
  await chrome.storage.local.set({ settings: { groqKey: k.GROQ_API_KEY, sarvamKey: k.SARVAM_API_KEY, elevenKey: k.ELEVENLABS_API_KEY || "", handsFree: false, portalUrl: "http://localhost:8080", language: "auto", tts: "auto" } });
  await globalThis.__bolo.reloadSettings();
  globalThis.__bolo.captureAudio = true;
  document.querySelectorAll(".line.note").forEach((n) => n.remove()); // the "add your key" hint from before the keys were set
}, KEYS);
await portal.bringToFront();
await sleep(1500);

const userClips = []; // { at, file }
const speakToBolo = async (text) => {
  const wav = await sarvamWav(text);
  const file = path.join(WORK, `user-${userClips.length}.wav`);
  fs.writeFileSync(file, wav);
  userClips.push({ at: Date.now(), file });
  await panel.evaluate(([b64]) => globalThis.__bolo.hear(b64, "audio/wav"), [wav.toString("base64")]);
};
const typeToBolo = (text) => panel.evaluate((t) => globalThis.__bolo.say(t), text);
const site = () => ctx.pages().filter((p) => !p.url().startsWith("chrome-extension://")).pop() || portal;

log("Demo: speaking the request");
await speakToBolo(SC.say);
let answeredDone = -1, turns = 0;
const tStart = Date.now();
while (Date.now() - tStart < 8 * 60000) {
  await sleep(600);
  const st = await panel.evaluate(() => globalThis.__bolo.state());
  const ev = await panel.evaluate(() => globalThis.__bolo.events.slice());
  const submitted = SC.real ? false : await site().evaluate(() => !!window.__lastApplication).catch(() => false);
  const lastDone = ev.map((e, i) => (e.type === "done" ? i : -1)).filter((i) => i >= 0).pop() ?? -1;
  const idle = !st.running && !st.thinking && !st.speaking && !st.asking && !st.pendingApproval;
  // On a real website we never submit anything: any approval request gets a spoken "no".
  if (st.pendingApproval && !st.speaking) { await sleep(800); await speakToBolo(SC.real ? "नहीं, कुछ भी जमा मत करो।" : "हाँ, जमा कर दो।"); continue; }
  if (SC.real) {
    if (st.asking && !st.speaking) { await sleep(800); await speakToBolo(SC.clarify); continue; }
    // Bolo may end its turn with a question instead of using ask_user: a person simply answers it.
    if (idle && lastDone > answeredDone && turns < 4 && /[?？]|बताइए|बताएं|बताएँ|करूँ|करूं/.test(ev[lastDone].text || "")) {
      answeredDone = lastDone; turns++;
      await sleep(800); await speakToBolo(SC.clarify); continue;
    }
    if (idle && lastDone >= 0 && lastDone >= answeredDone) break;
    if (Date.now() - tStart > 5 * 60000) break;
    continue;
  }
  const open = (st.asking && !st.speaking) || (idle && lastDone > answeredDone && !submitted && turns < 8);
  if (open) {
    if (idle) { answeredDone = lastDone; turns++; }
    const q = idle ? ev[lastDone].text : ev.filter((e) => e.type === "ask").pop()?.text || "";
    await sleep(800);
    const human = await humanAnswer(site(), q);
    const hit = PROFILE_ANSWERS.find(([re]) => re.test(q) && typeof re === "object");
    if (human && !/भेज दूँ|भेजूँ|भेज दूं|भेजूं/.test(q)) await typeToBolo(human); // captcha/OTP read off the screen/phone (typed so letters are exact)
    else {
      // Answer everything that was asked (personal details and/or address), like a person would.
      const parts = [PROFILE_ANSWERS[4], PROFILE_ANSWERS[3], PROFILE_ANSWERS[0]].filter(([re]) => re.test(q)).map(([, t]) => t);
      await speakToBolo(parts.length ? parts.join(" ") : `${PROFILE_ANSWERS[4][1]} ${PROFILE_ANSWERS[3][1]}`);
    }
    continue;
  }
  if (idle && submitted && lastDone >= 0) break;
}
await sleep(2500);
const events = await panel.evaluate(() => globalThis.__bolo.events.slice());
const clips = await panel.evaluate(() => globalThis.__bolo.clips.slice());
const app = SC.real ? null : await site().evaluate(() => window.__lastApplication || null).catch(() => null);
const finalText = events.filter((e) => e.type === "say").map((e) => e.text).pop() || "";
const ok = SC.real ? SC.success(finalText) && !GAVE_UP.test(finalText) : !!app && app.pincode === "751001";
log(SC.real ? `Final answer: ${finalText.slice(0, 200)}` : `Application: ${app?.no || "NOT SUBMITTED"} · PIN ${app?.pincode}`, "· Bolo lines:", clips.length);
if (!ok) {
  // Keep the last good demo; save this run's captions for debugging instead.
  fs.writeFileSync(path.join(WORK, "failed-run-events.json"), JSON.stringify(events, null, 1));
  log("Run did not submit; demo/ left unchanged. Events:", path.join(WORK, "failed-run-events.json"));
  await ctx.close(); server.close(); process.exit(1);
}
const portalVideo = await site().video().path();
const panelVideo = await panel.video().path();
await ctx.close();
server.close();

// ---------------------------------------------------------------------------
// Compose: portal | panel side by side, both voices, captions.
// ---------------------------------------------------------------------------
const T0 = t0Portal;
const secs = (t) => Math.max(0, (t - T0) / 1000);
const end = secs(Math.max(...events.map((e) => e.at)) + 3000);

const audio = [];
for (const [i, c] of clips.entries()) {
  const m = c.dataUrl.match(/^data:([^;]+);base64,(.*)$/);
  if (!m) continue;
  const file = path.join(WORK, `bolo-${i}.${/mpeg|mp3/.test(m[1]) ? "mp3" : "wav"}`);
  fs.writeFileSync(file, Buffer.from(m[2], "base64"));
  audio.push({ at: c.at, file });
}
for (const u of userClips) audio.push(u);

const fmt = (s) => {
  const ms = Math.round(s * 1000);
  const p = (n, l = 2) => String(n).padStart(l, "0");
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
};
const cues = [];
for (const e of events) {
  if (e.type === "heard") cues.push({ at: e.at, text: `User: ${e.text}` });
  if (e.type === "say") cues.push({ at: e.at, text: `Bolo: ${e.text}` });
  if (e.type === "approval") cues.push({ at: e.at, text: "Read-back from the page. Waiting for a spoken yes." });
  if (e.type === "result" && /Read-back check failed/.test(e.error || "")) cues.push({ at: e.at, text: "Read-back caught it: the site changed the PIN code. Fixing before submit." });
  if (e.type === "result" && /human check/.test(e.error || "")) cues.push({ at: e.at, text: "Captcha/OTP is human-only: Bolo must hear it from the user." });
}
cues.sort((a, b) => a.at - b.at);
const srt = cues.map((c, i) => {
  const start = secs(c.at);
  const next = cues[i + 1] ? secs(cues[i + 1].at) : start + 4;
  const stop = Math.min(start + 8, Math.max(start + 3, next - 0.05));
  const text = c.text.length > 140 ? c.text.slice(0, 137) + "…" : c.text;
  return `${i + 1}\n${fmt(start)} --> ${fmt(stop)}\n${text}\n`;
}).join("\n");
fs.writeFileSync(path.join(WORK, "captions.srt"), srt);

const panelOffset = ((t0Panel - T0) / 1000).toFixed(2);
const args = ["-y", "-i", portalVideo, "-itsoffset", panelOffset, "-i", panelVideo];
for (const a of audio) args.push("-i", a.file);
const filters = [
  `[0:v]scale=${W_PORTAL}:${H},setpts=PTS-STARTPTS[pv]`,
  `[1:v]crop=${W_PANEL}:${H}:0:0[bv]`, // the panel page is drawn 1:1 in the top-left of the recorded frame
  `color=c=0x0b4f8a:s=${W_PORTAL + W_PANEL}x${H}:d=${end.toFixed(2)}[bg]`,
  `[bg][pv]overlay=0:0:eof_action=repeat[t1]`,
  `[t1][bv]overlay=${W_PORTAL}:0:eof_action=repeat,subtitles=captions.srt:force_style='FontName=Nirmala UI,FontSize=15,PrimaryColour=&H00FFFFFF,BackColour=&HA0000000,BorderStyle=4,Outline=0,MarginV=18'[v]`,
];
audio.forEach((a, i) => {
  const d = Math.round(Math.max(0, a.at - T0));
  filters.push(`[${i + 2}:a]aresample=44100,adelay=${d}|${d}[a${i}]`);
});
filters.push(`${audio.map((_, i) => `[a${i}]`).join("")}amix=inputs=${audio.length}:normalize=0:duration=longest,apad[a]`);
const full = path.join(WORK, "full.mp4");
args.push("-filter_complex", filters.join(";"), "-map", "[v]", "-map", "[a]", "-t", end.toFixed(2), "-r", "25", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "veryfast", "-crf", "23", "-c:a", "aac", "-b:a", "128k", full);
log("Composing video…");
execFileSync("ffmpeg", args, { cwd: WORK, stdio: ["ignore", "ignore", "pipe"] });

// YouTube cut: at most ~3 minutes, sped up evenly if needed.
const speed = Math.max(1, end / 175);
const mp4 = path.join(OUT, `bolo-demo-${SCENARIO}.mp4`);
execFileSync("ffmpeg", ["-y", "-i", full, "-filter_complex", `[0:v]setpts=PTS/${speed.toFixed(3)}[v];[0:a]atempo=${Math.min(2, speed).toFixed(3)}[a]`, "-map", "[v]", "-map", "[a]", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "veryfast", "-crf", "23", "-c:a", "aac", mp4], { stdio: ["ignore", "ignore", "pipe"] });

// README GIF: 6x speed, 10 fps, 960 px wide.
const gif = path.join(OUT, `bolo-demo-${SCENARIO}.gif`);
execFileSync("ffmpeg", ["-y", "-i", full, "-vf", "setpts=PTS/6,fps=10,scale=960:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=128[p];[s1][p]paletteuse=dither=bayer:bayer_scale=4", gif], { stdio: ["ignore", "ignore", "pipe"] });

fs.writeFileSync(path.join(OUT, `bolo-demo-${SCENARIO}.srt`), srt);
log(`Done. ${mp4} (${(fs.statSync(mp4).size / 1e6).toFixed(1)} MB, ${(end / speed).toFixed(0)} s, speed ${speed.toFixed(2)}x)`);
log(`      ${gif} (${(fs.statSync(gif).size / 1e6).toFixed(1)} MB)`);
log(`Application ${app?.no || "NOT SUBMITTED"} · PIN ${app?.pincode}`);
