// OpenAI-compatible chat completions with tool calling.
// Free tiers are small (Groq: 8K tokens/minute per model), so instead of waiting out a rate limit
// Bolo moves to the next available brain: Groq gpt-oss-120b -> Sarvam 105B -> Groq Qwen -> Groq gpt-oss-20b -> OpenRouter.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cooldown = new Map(); // candidate id -> time it may be used again

function candidates(s) {
  const out = [];
  const groq = (model) => ({ id: `groq:${model}`, url: "https://api.groq.com/openai/v1/chat/completions", headers: { Authorization: `Bearer ${s.groqKey}` }, model });
  const sarvam = { id: "sarvam:sarvam-105b", url: "https://api.sarvam.ai/v1/chat/completions", headers: { "api-subscription-key": s.sarvamKey, Authorization: `Bearer ${s.sarvamKey}` }, model: "sarvam-105b" };
  const openrouter = { id: `openrouter:${s.openrouterModel}`, url: "https://openrouter.ai/api/v1/chat/completions", headers: { Authorization: `Bearer ${s.openrouterKey}` }, model: s.openrouterModel };
  if (s.llm === "openrouter" && s.openrouterKey) out.push(openrouter);
  if (s.llm === "sarvam" && s.sarvamKey) out.push(sarvam);
  if (s.groqKey) out.push(groq(s.groqModel || "openai/gpt-oss-120b"));
  if (s.sarvamKey && !out.includes(sarvam)) out.push(sarvam);
  if (s.groqKey) for (const m of ["qwen/qwen3.8-27b", "openai/gpt-oss-20b"]) if (m !== s.groqModel) out.push(groq(m));
  if (s.openrouterKey && !out.includes(openrouter)) out.push(openrouter);
  return out;
}

export function llmProvider(s) {
  const c = candidates(s)[0];
  return c ? c.id.split(":")[0] : null;
}

/** One model turn. Returns { content, tool_calls, via }. */
export async function chat({ settings, messages, tools, isCancelled }) {
  const list = candidates(settings);
  if (!list.length) throw new Error("Add a Groq, Sarvam or OpenRouter key in settings.");
  let lastErr;
  for (let attempt = 0; attempt < 12; attempt++) {
    if (isCancelled?.()) throw new Error("Stopped");
    const now = Date.now();
    const c = list.find((x) => (cooldown.get(x.id) || 0) <= now);
    if (!c) {
      // Everyone is rate-limited: wait for the first one to come back.
      const next = Math.min(...list.map((x) => cooldown.get(x.id) || 0));
      await sleep(Math.min(20000, Math.max(500, next - now)));
      continue;
    }
    const body = { model: c.model, messages, tools, tool_choice: "auto", temperature: 0.2, max_tokens: 1500 };
    if (/gpt-oss/.test(c.model)) body.reasoning_effort = "low";
    let res;
    try {
      res = await fetch(c.url, { method: "POST", headers: { ...c.headers, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    } catch (e) {
      lastErr = e;
      cooldown.set(c.id, Date.now() + 5000);
      continue;
    }
    if (res.ok) {
      const j = await res.json();
      const m = j.choices?.[0]?.message;
      if (!m) { lastErr = new Error(`${c.id}: no message`); cooldown.set(c.id, Date.now() + 3000); continue; }
      // Some models put a JSON-ish thinking preamble in content; keep only what is meant to be spoken.
      const content = String(m.content || "").replace(/<think>[\s\S]*?<\/think>/g, "").trim();
      return { content, tool_calls: m.tool_calls || [], via: c.id };
    }
    const text = (await res.text().catch(() => "")).slice(0, 400);
    lastErr = new Error(`${c.id} error ${res.status}: ${text}`);
    if (res.status === 429 || res.status >= 500) {
      const after = Number(res.headers.get("retry-after"));
      cooldown.set(c.id, Date.now() + (after > 0 ? after * 1000 : 15000));
      continue;
    }
    // Groq returns 400 "tool_use_failed" when a model emits a malformed tool call: retry once, then move on.
    if (/tool_use_failed|failed_generation/.test(text)) {
      cooldown.set(c.id, Date.now() + (attempt % 2 ? 10000 : 0));
      continue;
    }
    // Bad key / unknown model on this provider: skip it for this session.
    if (res.status === 401 || res.status === 402 || res.status === 403 || res.status === 404 || /model/i.test(text)) {
      cooldown.set(c.id, Date.now() + 3600_000);
      continue;
    }
    throw lastErr;
  }
  throw lastErr || new Error("No model available");
}
