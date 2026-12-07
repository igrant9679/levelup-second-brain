import { z } from "zod";
import { protectedProcedure, router } from "../_core/trpc";
import { resolveRequestAI } from "../_core/workspaceAI";
import { spendQuota } from "../_core/quota";

// ─── Provider types ────────────────────────────────────────────────────────────
type AIProvider = "manus" | "openai" | "claude" | "gemini" | "openrouter";
const PROVIDER_IDS = ["manus", "openai", "claude", "gemini", "openrouter"] as const;

// Every call goes through the shared dispatch in _core/aiProviders.ts
// (callAIProvider / callAIProviderChat): one place for the provider requests,
// the fallback to the built-in model, and the AI spending record (-305).
// ai.assist had its own copy of the four provider calls until -305.

// ─── Router ────────────────────────────────────────────────────────────────────

export const aiRouter = router({
  /**
   * General-purpose AI assist endpoint used by the rich text editors
   * in Journal, Notes, and Ideas forms.
   *
   * The browser sends no key (-214): the server uses the workspace's provider
   * + key from Settings → AI Features (resolveRequestAI). An explicit
   * `provider` + `apiKey` is still accepted (deploy skew, the Settings "Test"
   * button). Falls back to the Manus built-in LLM when nothing is configured.
   */
  // Signed-in users only (was publicProcedure until -214: anyone could spend
  // the workspace AI quota through it).
  assist: protectedProcedure
    .input(
      z.object({
        systemPrompt: z.string().max(4000),
        userContent: z.string().max(8000),
        provider: z
          .enum(PROVIDER_IDS)
          .optional()
          .default("manus"),
        apiKey: z.string().max(512).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      // Calls on the workspace AI key count against the daily AI quota.
      const { systemPrompt, userContent } = input;
      const { provider, apiKey, model, keySource } = await resolveRequestAI(input, ctx.user);

      let result: string;
      try {
        const { callAIProvider } = await import("../_core/aiProviders");
        const r = await callAIProvider({ provider, apiKey, model, keySource, systemPrompt, userContent, maxTokens: 1024 });
        result = r.text || "No response generated.";
      } catch (err) {
        // the chosen provider failed AND the built-in model could not answer either
        console.error(`[ai.assist] Provider "${provider}" failed:`, err);
        throw new Error(`AI request failed: ${err instanceof Error ? err.message : String(err)}`);
      }

      return { result, provider };
    }),

  /**
   * Multi-turn endpoint for the in-app agent (build -196). Unlike `assist`
   * this takes a real messages[] array, so the model sees its own proposed
   * actions and the tool results that followed. Caps are wider than assist's
   * because the system prompt now carries a tool catalog, but they are still
   * hard caps — a runaway transcript is the client's problem to budget.
   */
  agent: protectedProcedure
    .input(
      z.object({
        system: z.string().max(16000),
        messages: z
          .array(
            z.object({
              role: z.enum(["user", "assistant"]),
              content: z.string().max(6000),
            })
          )
          .min(1)
          .max(30),
        provider: z
          .enum(PROVIDER_IDS)
          .optional()
          .default("manus"),
        apiKey: z.string().max(512).optional(),
        jsonMode: z.boolean().optional().default(true),
        maxTokens: z.number().int().min(256).max(4000).optional().default(2000),
      })
    )
    .mutation(async ({ ctx, input }) => {
      // Calls on the workspace AI key count against the daily AI quota.
      const total =
        input.system.length +
        input.messages.reduce((n, m) => n + m.content.length, 0);
      if (total > 60000) {
        throw new Error(`agent payload too large (${total} chars; max 60000)`);
      }
      const { callAIProviderChat } = await import("../_core/aiProviders");
      const { provider, apiKey, model, keySource } = await resolveRequestAI(input, ctx.user);
      try {
        const { text, providerUsed } = await callAIProviderChat({
          provider,
          apiKey,
          model,
          keySource,
          system: input.system,
          messages: input.messages,
          jsonMode: input.jsonMode,
          maxTokens: input.maxTokens,
        });
        return { result: text, provider: providerUsed };
      } catch (err) {
        console.error(`[ai.agent] provider "${provider}" failed:`, err);
        throw new Error(
          `AI request failed: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }),
});
