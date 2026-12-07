// Shared AI provider dispatch. Used by ai.assist, bookmarks.suggestTags, and any
// other server-side feature that wants to honor the user's chosen provider + key.
//
// Falls back to the built-in Manus LLM when no provider key is supplied.
//
// OpenRouter (2026-11-27) is one more provider beside these: OpenAI's request
// shape at openrouter.ai, one key for many models. It lives in ./openRouter.ts
// (model list, model choice, retries, OpenRouter's own error messages).

import { invokeLLM } from "./llm";
import { openRouterChat, type OpenRouterUsage } from "./openRouter";
import { recordAIUsage, type KeySource } from "./aiUsage";

/** Tokens one answer used (build -305: recorded in ai_usage). */
type Tok = { input: number; output: number } | null;
type Answer = { text: string; tok: Tok; model: string };
const MODEL = { openai: "gpt-4o-mini", claude: "claude-haiku-4-5", gemini: "gemini-2.5-flash" } as const;
const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const tokOpenAI = (u: any): Tok => (u ? { input: num(u.prompt_tokens), output: num(u.completion_tokens) } : null);
const tokClaude = (u: any): Tok => (u ? { input: num(u.input_tokens) + num(u.cache_creation_input_tokens) + num(u.cache_read_input_tokens), output: num(u.output_tokens) } : null);
// Gemini bills its "thinking" tokens as output.
const tokGemini = (u: any): Tok => (u ? { input: num(u.promptTokenCount), output: num(u.candidatesTokenCount) + num(u.thoughtsTokenCount) } : null);

export type AIProvider = "manus" | "openai" | "claude" | "gemini" | "openrouter";

/** The providers a workspace (or LevelUp) can hold a key for. */
export const KEYED_PROVIDERS = ["openai", "claude", "gemini", "openrouter"] as const;
export type KeyedProvider = typeof KEYED_PROVIDERS[number];
export function isKeyedProvider(p: unknown): p is KeyedProvider {
  return typeof p === "string" && (KEYED_PROVIDERS as readonly string[]).includes(p);
}

export interface CallProviderOptions {
  provider: AIProvider;
  apiKey?: string;
  systemPrompt: string;
  userContent: string;
  /** When set, ask the model to return strict JSON. */
  jsonMode?: boolean;
  maxTokens?: number;
  /** OpenRouter only: the model chosen in Settings (none → OpenRouter's default for LevelUp). */
  model?: string;
  /** Whose key this is, for AI spending (-305): LevelUp's own (platform), the workspace's, or typed in the browser. */
  keySource?: KeySource;
}

async function callOpenAI(opts: CallProviderOptions): Promise<Answer> {
  const resp = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${opts.apiKey}`,
    },
    body: JSON.stringify({
      model: MODEL.openai,
      messages: [
        { role: "system", content: opts.systemPrompt },
        { role: "user", content: opts.userContent },
      ],
      max_tokens: opts.maxTokens ?? 1024,
      ...(opts.jsonMode ? { response_format: { type: "json_object" } } : {}),
    }),
  });
  if (!resp.ok) {
    const err = await resp.text();
    throw new Error(`OpenAI error ${resp.status}: ${err.slice(0, 200)}`);
  }
  const data = (await resp.json()) as {
    choices: Array<{ message: { content: string } }>;
    usage?: any;
  };
  return { text: data.choices?.[0]?.message?.content ?? "", tok: tokOpenAI(data.usage), model: MODEL.openai };
}

async function callClaude(opts: CallProviderOptions): Promise<Answer> {
  // Anthropic does not have a strict JSON mode like OpenAI; we instruct in the prompt.
  const sys = opts.jsonMode
    ? `${opts.systemPrompt}\n\nReturn ONLY a valid JSON object, no commentary.`
    : opts.systemPrompt;
  const resp = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": opts.apiKey ?? "",
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: MODEL.claude,
      system: sys,
      messages: [{ role: "user", content: opts.userContent }],
      max_tokens: opts.maxTokens ?? 1024,
    }),
  });
  if (!resp.ok) {
    const err = await resp.text();
    throw new Error(`Claude error ${resp.status}: ${err.slice(0, 200)}`);
  }
  const data = (await resp.json()) as {
    content: Array<{ type: string; text: string }>;
    usage?: any;
  };
  return { text: data.content?.find((c) => c.type === "text")?.text ?? "", tok: tokClaude(data.usage), model: MODEL.claude };
}

async function callGemini(opts: CallProviderOptions): Promise<Answer> {
  const model = MODEL.gemini;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${opts.apiKey}`;
  const resp = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      system_instruction: { parts: [{ text: opts.systemPrompt }] },
      contents: [{ role: "user", parts: [{ text: opts.userContent }] }],
      generationConfig: {
        maxOutputTokens: opts.maxTokens ?? 1024,
        ...(opts.jsonMode ? { responseMimeType: "application/json" } : {}),
      },
    }),
  });
  if (!resp.ok) {
    const err = await resp.text();
    throw new Error(`Gemini error ${resp.status}: ${err.slice(0, 200)}`);
  }
  const data = (await resp.json()) as {
    candidates: Array<{ content: { parts: Array<{ text: string }> } }>;
    usageMetadata?: any;
  };
  return { text: data.candidates?.[0]?.content?.parts?.[0]?.text ?? "", tok: tokGemini(data.usageMetadata), model };
}

async function callOpenRouter(opts: CallProviderOptions): Promise<{ text: string; usage: OpenRouterUsage | null; model: string }> {
  return openRouterChat({
    apiKey: opts.apiKey ?? "",
    model: opts.model,
    system: opts.systemPrompt,
    messages: [{ role: "user", content: opts.userContent }],
    jsonMode: opts.jsonMode,
    maxTokens: opts.maxTokens ?? 1024,
  });
}

async function callManus(opts: CallProviderOptions): Promise<Answer> {
  const response = await invokeLLM({
    messages: [
      { role: "system", content: opts.systemPrompt },
      { role: "user", content: opts.userContent },
    ],
    ...(opts.jsonMode
      ? { response_format: { type: "json_object" as const } }
      : {}),
  });
  const content = response?.choices?.[0]?.message?.content;
  return { text: typeof content === "string" ? content : "", tok: tokOpenAI(response?.usage), model: "builtin" };
}

// ─── Multi-turn chat (build -196, the in-app agent) ─────────────────────────
// callAIProvider() is single-turn (system + one user string), which forced the
// chat to paste its transcript INTO the system prompt and budget it under the
// 4000-char cap. The agent needs real turns — the model has to see its own
// proposed actions and the tool results that followed — so this is the same
// provider dispatch with a proper messages[] array.

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export interface CallProviderChatOptions {
  provider: AIProvider;
  apiKey?: string;
  system: string;
  messages: ChatTurn[];
  /** Ask the model for a single JSON object. */
  jsonMode?: boolean;
  maxTokens?: number;
  /** Whose key this is, for AI spending (-305). */
  keySource?: KeySource;
  /** OpenRouter only: the model chosen in Settings. */
  model?: string;
}

/**
 * Anthropic rejects transcripts that do not start with a user turn or that
 * repeat a role back-to-back; Gemini is lenient but behaves better with the
 * same shape. Merge adjacent same-role turns and drop a leading assistant turn.
 */
export function normalizeTurns(turns: ChatTurn[]): ChatTurn[] {
  const out: ChatTurn[] = [];
  for (const t of turns) {
    if (!t || typeof t.content !== "string") continue;
    const content = t.content.trim();
    if (!content) continue;
    const role = t.role === "assistant" ? "assistant" : "user";
    if (!out.length && role === "assistant") continue;
    const last = out[out.length - 1];
    if (last && last.role === role) last.content += "\n\n" + content;
    else out.push({ role, content });
  }
  if (!out.length) out.push({ role: "user", content: "(continue)" });
  // Providers want the LAST turn to be the user's — if the transcript ends on
  // the assistant, give the model an explicit prompt to continue.
  if (out[out.length - 1].role === "assistant") out.push({ role: "user", content: "(continue)" });
  return out;
}

const JSON_ONLY = "\n\nRespond with ONLY one valid JSON object. No prose before or after it, no markdown fences.";

async function chatOpenAI(o: CallProviderChatOptions): Promise<Answer> {
  const resp = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${o.apiKey}` },
    body: JSON.stringify({
      model: MODEL.openai,
      messages: [{ role: "system", content: o.system }, ...normalizeTurns(o.messages)],
      max_tokens: o.maxTokens ?? 2000,
      ...(o.jsonMode ? { response_format: { type: "json_object" } } : {}),
    }),
  });
  if (!resp.ok) throw new Error(`OpenAI error ${resp.status}: ${(await resp.text()).slice(0, 200)}`);
  const data = (await resp.json()) as { choices: Array<{ message: { content: string } }>; usage?: any };
  return { text: data.choices?.[0]?.message?.content ?? "", tok: tokOpenAI(data.usage), model: MODEL.openai };
}

async function chatClaude(o: CallProviderChatOptions): Promise<Answer> {
  const resp = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": o.apiKey ?? "",
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: MODEL.claude,
      system: o.jsonMode ? o.system + JSON_ONLY : o.system,
      messages: normalizeTurns(o.messages),
      max_tokens: o.maxTokens ?? 2000,
    }),
  });
  if (!resp.ok) throw new Error(`Claude error ${resp.status}: ${(await resp.text()).slice(0, 200)}`);
  const data = (await resp.json()) as { content: Array<{ type: string; text: string }>; usage?: any };
  return { text: data.content?.find((c) => c.type === "text")?.text ?? "", tok: tokClaude(data.usage), model: MODEL.claude };
}

async function chatGemini(o: CallProviderChatOptions): Promise<Answer> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${o.apiKey}`;
  const resp = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      system_instruction: { parts: [{ text: o.system }] },
      contents: normalizeTurns(o.messages).map((m) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }],
      })),
      generationConfig: {
        maxOutputTokens: o.maxTokens ?? 2000,
        ...(o.jsonMode ? { responseMimeType: "application/json" } : {}),
      },
    }),
  });
  if (!resp.ok) throw new Error(`Gemini error ${resp.status}: ${(await resp.text()).slice(0, 200)}`);
  const data = (await resp.json()) as { candidates: Array<{ content: { parts: Array<{ text: string }> } }>; usageMetadata?: any };
  return { text: data.candidates?.[0]?.content?.parts?.map((p) => p.text).join("") ?? "", tok: tokGemini(data.usageMetadata), model: MODEL.gemini };
}

async function chatOpenRouter(o: CallProviderChatOptions): Promise<{ text: string; usage: OpenRouterUsage | null; model: string }> {
  return openRouterChat({
    apiKey: o.apiKey ?? "",
    model: o.model,
    system: o.system,
    messages: normalizeTurns(o.messages),
    jsonMode: o.jsonMode,
    maxTokens: o.maxTokens ?? 2000,
  });
}

async function chatManus(o: CallProviderChatOptions): Promise<Answer> {
  const response = await invokeLLM({
    messages: [{ role: "system", content: o.system }, ...normalizeTurns(o.messages)],
    maxTokens: o.maxTokens ?? 2000,
    ...(o.jsonMode ? { response_format: { type: "json_object" as const } } : {}),
  });
  const content = response?.choices?.[0]?.message?.content;
  return { text: typeof content === "string" ? content : "", tok: tokOpenAI(response?.usage), model: "builtin" };
}

/**
 * Record what an answer used (-305). Not awaited: spending is bookkeeping and
 * must never slow down or break an answer.
 */
function note(provider: AIProvider, a: { model?: string; tok?: Tok; usage?: OpenRouterUsage | null }, keySource: KeySource | undefined): void {
  const src: KeySource = provider === "manus" ? "builtin" : (keySource || "unknown");
  const u = a.usage;
  void recordAIUsage(u
    ? { provider, model: a.model, keySource: src, inputTokens: u.promptTokens, outputTokens: u.completionTokens, costUsd: u.cost }
    : { provider, model: a.model, keySource: src, inputTokens: a.tok?.input ?? 0, outputTokens: a.tok?.output ?? 0 });
}

/** Multi-turn twin of callAIProvider, same fallback semantics. */
export async function callAIProviderChat(o: CallProviderChatOptions): Promise<{
  text: string;
  providerUsed: AIProvider;
  /** The model that answered (OpenRouter: the one it picked; others: LevelUp's fixed model). */
  model?: string;
  usage?: OpenRouterUsage | null;
}> {
  const wantCustom = isKeyedProvider(o.provider) && !!o.apiKey;
  try {
    if (wantCustom) {
      if (o.provider === "openrouter") {
        const r = await chatOpenRouter(o);
        note("openrouter", r, o.keySource);
        return { text: r.text, providerUsed: "openrouter", model: r.model, usage: r.usage };
      }
      let a: Answer = { text: "", tok: null, model: "" };
      if (o.provider === "openai") a = await chatOpenAI(o);
      else if (o.provider === "claude") a = await chatClaude(o);
      else if (o.provider === "gemini") a = await chatGemini(o);
      note(o.provider, a, o.keySource);
      return { text: a.text, providerUsed: o.provider, model: a.model };
    }
    const m = await chatManus(o);
    note("manus", m, o.keySource);
    return { text: m.text, providerUsed: "manus" };
  } catch (err) {
    if (wantCustom) {
      try {
        const m = await chatManus(o);
        note("manus", m, o.keySource);
        return { text: m.text, providerUsed: "manus" };
      } catch {
        throw err;
      }
    }
    throw err;
  }
}

/**
 * Call an AI provider with automatic fallback to Manus on failure.
 * Returns the raw text content (caller can JSON.parse if jsonMode was true).
 */
export async function callAIProvider(opts: CallProviderOptions): Promise<{
  text: string;
  providerUsed: AIProvider;
  /** The model that answered (OpenRouter: the one it picked; others: LevelUp's fixed model). */
  model?: string;
  usage?: OpenRouterUsage | null;
}> {
  const wantCustom = isKeyedProvider(opts.provider) && !!opts.apiKey;

  try {
    if (wantCustom) {
      if (opts.provider === "openrouter") {
        const r = await callOpenRouter(opts);
        note("openrouter", r, opts.keySource);
        return { text: r.text, providerUsed: "openrouter", model: r.model, usage: r.usage };
      }
      let a: Answer = { text: "", tok: null, model: "" };
      if (opts.provider === "openai") a = await callOpenAI(opts);
      else if (opts.provider === "claude") a = await callClaude(opts);
      else if (opts.provider === "gemini") a = await callGemini(opts);
      note(opts.provider, a, opts.keySource);
      return { text: a.text, providerUsed: opts.provider, model: a.model };
    }
    const m = await callManus(opts);
    note("manus", m, opts.keySource);
    return { text: m.text, providerUsed: "manus" };
  } catch (err) {
    // If the user-chosen provider failed, try Manus as a fallback.
    if (wantCustom) {
      try {
        const m = await callManus(opts);
        note("manus", m, opts.keySource);
        return { text: m.text, providerUsed: "manus" };
      } catch {
        // Re-throw the ORIGINAL provider error so the user sees what their key did.
        throw err;
      }
    }
    throw err;
  }
}
