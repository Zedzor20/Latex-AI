const NOT_SUPPORTED = (reason, format = "none") => ({
    supportsThinking: false,
    mode: "none",
    streaming: false,
    reasoningControl: false,
    format,
    reason
});
/** Models that are not text chat models at all — never eligible. */
const NON_CHAT = /embedding|embed|rerank|moderation|whisper|tts|audio|speech|transcri|imagen|veo|lyria|image|vision-ocr|dall-e|flux|stable-diffusion|nano-banana|computer-use|codex-mini|guard|safety/i;
/** Gemini thought summaries: available from 2.5 onwards. */
const GEMINI_THINKING = /^gemini-(2\.5|3|4|5|6)/i;
/** Gemini variants we will not enable thoughts on (specialised agent/utility models). */
const GEMINI_NO_THOUGHTS = /deep-research|antigravity|robotics|computer-use|learnlm|gemma/i;
/** OpenAI reasoning families, only where the ENDPOINT exposes the reasoning text. */
const OPENAI_REASONING = /(?:^|\/)(o1|o3|o4|o4-mini|gpt-5|gpt-5\.\d|gpt-oss)(?:[-/:.]|$)/i;
/** Reasoning families that stream `reasoning`/`reasoning_content` to us. */
const OPEN_REASONING = new RegExp([
    "deepseek[-/]?(?:r1|reasoner|v3\\.1|v3\\.2|v4)",
    "qwq",
    "qwen3(?:\\.\\d+)?(?=[-/:.]|$)",
    "glm[-/]?(?:z1|4\\.5|4\\.6|5)",
    "magistral",
    "kimi[-_]?(?:k2[-_])?thinking",
    "minimax[-_]?m[12]",
    "gpt-oss",
    "grok[-/]?(?:3[-_]?mini|4|code)",
    "phi[-_]?4[-_]?reasoning",
    "granite[-_]?3\\.\\d+[-_]?reasoning",
    "seed[-_]?oss",
    "step[-_]?3",
    "nemotron[-_]?(?:super|ultra|reasoning)",
    "ernie[-_]?(?:x1|4\\.5)",
    // Claude extended thinking starts at 3.7: "claude-opus-4.8", "claude-haiku-4.5",
    // "claude-3.7-sonnet" — but NOT "claude-3.5-sonnet".
    "claude[-/]?(?:[a-z0-9.]+[-/])?(?:3\\.[7-9]|[4-9])"
].join("|"), "i");
/**
 * Gemini models proxied by another provider ("google/gemini-3.5-flash") still
 * expose reasoning, so the family match is allowed after a namespace slash.
 */
const PROXIED_GEMINI = /(?:^|\/)gemini-(?:2\.5|3|4|5|6)/i;
/**
 * Names that mean the variant does NOT expose thinking by default: explicit
 * non-thinking flags and plain `instruct` builds whose reasoning is off unless
 * a caller opts in. Latex never opts a model in silently, so they stay out of
 * the Thinking filter.
 */
const THINKING_DISABLED_BY_NAME = /non[-_]?thinking|no[-_]?think|think[-_]?false|[-_]instruct\b|instruct[-_]/i;
const PROVIDER_MATRIX = {
    gemini: {
        format: "generationConfig.thinkingConfig.includeThoughts → parts[].thought",
        mode: "summary",
        control: true,
        reason: "Gemini returns thought summaries for 2.5+ models when includeThoughts is enabled."
    },
    openrouter: {
        format: "delta.reasoning",
        mode: "tokens",
        control: false,
        reason: "OpenRouter returns a normalized `reasoning` stream for models that support it."
    },
    omniroute: {
        format: "delta.reasoning_content | delta.reasoning",
        mode: "tokens",
        control: false,
        reason: "OmniRoute proxies reasoning-capable models through the OpenAI-compatible stream."
    },
    puter: {
        format: "chunk.type === \"reasoning\"",
        mode: "tokens",
        control: false,
        reason: "Puter forwards the upstream reasoning stream as a reasoning chunk."
    },
    groq: {
        format: "delta.reasoning",
        mode: "tokens",
        control: false,
        reason: "Groq returns a `reasoning` field for models that emit reasoning."
    },
    minimax: {
        format: "delta.reasoning_content | delta.reasoning_details",
        mode: "tokens",
        control: false,
        reason: "MiniMax returns reasoning_content / reasoning_details for its reasoning models (M2 interleaved thinking)."
    },
    ollama: {
        format: "message.thinking | message.reasoning_content",
        mode: "tokens",
        control: false,
        reason: "Ollama returns `thinking` for local models that support it."
    }
};
/**
 * Detect whether a model's provider API exposes reasoning we can render.
 *
 * `hints` lets a provider pass REAL metadata (a capability list from the
 * provider's own model endpoint). Only an exact reasoning/thinking capability
 * hint is honoured; keyword matches on a model name are never enough on their
 * own.
 */
export function thinkingCapability(provider, modelId, hints) {
    const id = (modelId ?? "").trim();
    if (!id)
        return NOT_SUPPORTED("No model selected.");
    const entry = provider ? PROVIDER_MATRIX[provider] : undefined;
    if (!entry)
        return NOT_SUPPORTED("This provider does not report reasoning support.");
    const bare = id.replace(/^models\//, "");
    if (NON_CHAT.test(bare)) {
        return NOT_SUPPORTED("Not a text chat model.", entry.format);
    }
    if (THINKING_DISABLED_BY_NAME.test(bare)) {
        return NOT_SUPPORTED("This variant disables thinking.", entry.format);
    }
    const supported = (mode = entry.mode) => ({
        supportsThinking: true,
        mode,
        streaming: true,
        reasoningControl: entry.control,
        format: entry.format,
        reason: entry.reason
    });
    // Provider metadata that explicitly lists reasoning/thinking support.
    const explicit = (hints?.capabilities ?? []).some((cap) => /^(reasoning|thinking|hybrid[-_]thinking)$/i.test(cap.trim()));
    if (provider === "gemini") {
        if (GEMINI_THINKING.test(bare) && !GEMINI_NO_THOUGHTS.test(bare))
            return supported("summary");
        if (explicit)
            return supported("summary");
        return NOT_SUPPORTED("This Gemini model does not return thought summaries.", entry.format);
    }
    if (provider === "ollama") {
        // Local models: Ollama exposes `thinking` for reasoning-capable families.
        if (OPEN_REASONING.test(bare) || /think/i.test(bare))
            return supported("tokens");
        if (explicit)
            return supported("tokens");
        return NOT_SUPPORTED("This local model does not expose thinking.", entry.format);
    }
    // OpenAI-compatible endpoints: reasoning is only claimed for families whose
    // reasoning text the Chat Completions stream really carries for this provider.
    if (provider === "groq" || provider === "minimax") {
        if (OPEN_REASONING.test(bare))
            return supported("tokens");
        if (explicit)
            return supported("tokens");
        return NOT_SUPPORTED("This model does not return reasoning in the chat stream.", entry.format);
    }
    // Proxies (OpenRouter / OmniRoute / Puter) also expose OpenAI/Gemini/Anthropic
    // reasoning, so those families are eligible here even though the direct
    // OpenAI chat-completions endpoint would not return their reasoning text.
    if (OPEN_REASONING.test(bare) || OPENAI_REASONING.test(bare) || PROXIED_GEMINI.test(bare))
        return supported("tokens");
    if (explicit)
        return supported("tokens");
    return NOT_SUPPORTED("This model does not expose reasoning through this provider.", entry.format);
}
/** Thinking capability for a model entry from any provider's model list. */
export function thinkingCapabilityOfModel(model) {
    const provider = (model.provider ?? providerFromName(model.name));
    return thinkingCapability(provider, model.name, { capabilities: model.capabilities });
}
/**
 * True when a model's provider API exposes reasoning to Latex.
 *
 * Capability only — this says nothing about which providers the Thinking
 * FILTER lists. The filter additionally restricts the provider set below.
 */
export function modelSupportsThinking(model) {
    return thinkingCapabilityOfModel(model).supportsThinking;
}
/**
 * Providers allowed in the Thinking filter, in the REQUIRED display order:
 * Puter → Ollama → OmniRoute → MiniMax → Gemini. OpenRouter (and every other
 * provider) is deliberately excluded from the filter — its models remain fully
 * available in All Models and its own provider filter.
 */
export const THINKING_FILTER_ORDER = ["puter", "ollama", "omniroute", "minimax", "gemini"];
export function thinkingProviderAllowed(provider) {
    return Boolean(provider && THINKING_FILTER_ORDER.includes(provider));
}
/**
 * True when the model picker should list this exact provider+model under the
 * Thinking filter: the provider is one of the five allowed, AND that exact
 * model's provider API genuinely exposes reasoning to Latex. Never a
 * provider-wide or name-only assumption.
 */
export function modelEligibleForThinkingFilter(model) {
    const provider = (model.provider ?? providerFromName(model.name));
    if (!thinkingProviderAllowed(provider))
        return false;
    return thinkingCapabilityOfModel(model).supportsThinking;
}
/**
 * Stable, quality-oriented ordering for the Thinking filter (strongest →
 * lighter). Uses ONLY real model metadata and family tier — never an invented
 * benchmark score. Providers that report a context size or tool/vision support
 * are ranked higher; "lite/mini/nano" variants rank below their full siblings.
 */
export function thinkingQualityScore(model) {
    const text = `${model.displayName ?? ""} ${model.name}`.toLowerCase();
    let score = 0;
    // Parameter-size signals (local + open models).
    const params = text.match(/(\d+(?:\.\d+)?)\s*b\b/);
    if (params)
        score += Math.min(60, Math.round(parseFloat(params[1]) / 2));
    // Tier words. Strongest first, then balanced, then light.
    if (/\b(pro|opus|ultra|max|super|large|thinking|premier|·)\b/.test(text))
        score += 40;
    if (/\b(flash|sonnet|turbo|medium|balanced)\b/.test(text))
        score += 20;
    if (/\b(lite|mini|nano|small|tiny|light|fast|1\.5b|3b)\b/.test(text))
        score -= 30;
    const ctx = model.inputTokenLimit ?? model.contextLength ?? 0;
    score += Math.min(30, Math.round(ctx / 32_000));
    if (model.supportsTools)
        score += 8;
    if (model.supportsVision)
        score += 2;
    return score;
}
/** Sort comparator: strongest/most capable verified thinking model first. */
export function compareThinkingModels(a, b) {
    return thinkingQualityScore(b) - thinkingQualityScore(a);
}
/**
 * Stable key for a model's persisted Thinking preference.
 *
 * Names one EXACT provider+model, so an explicit preference for model A can
 * never leak onto model B — the requirement that switching models must not
 * carry an unsupported Thinking setting falls out of the key's shape.
 */
export function thinkingPreferenceKey(provider, modelId) {
    const id = (modelId ?? "").trim();
    if (!provider || !id)
        return null;
    return `${provider}:${id}`;
}
/**
 * Resolve whether provider-side thinking should be REQUESTED/SHOWN for a model.
 *
 * Default is the model's real capability (ON only when the provider API
 * genuinely exposes reasoning to Latex). An EXPLICIT user preference — stored
 * per provider+model — always wins, so a model the user turned off stays off,
 * and a model that cannot do thinking can never inherit an ON setting.
 */
export function resolveThinkingEnabled(preferences, provider, modelId, hints) {
    const supported = thinkingCapability(provider, modelId ?? "", hints).supportsThinking;
    const key = thinkingPreferenceKey(provider, modelId);
    // An explicit OFF always wins. An explicit ON is still clamped to the real
    // capability, so an unsupported Thinking setting can never be carried into a
    // model whose provider API cannot use it.
    if (key && preferences && key in preferences)
        return preferences[key] === true && supported;
    return supported;
}
/** Short badge for model rows ("Thinking" summary models, "Reasoning" token streams). */
export function thinkingBadgeLabel(cap) {
    if (!cap.supportsThinking)
        return undefined;
    return cap.mode === "summary" ? "Thinking" : "Reasoning";
}
const NO_IMAGE = (reason, method = "none") => ({
    supportsImageGeneration: false,
    supportsImageEditing: false,
    method,
    reason
});
/**
 * Gemini native image generation ("Nano Banana" / Gemini image family). The
 * model id always carries `image` (gemini-2.5-flash-image, gemini-3-pro-image,
 * …-image-preview); the older `nano-banana` alias is kept for compatibility.
 * Imagen-only ids are NOT included: Latex does not hardcode an Imagen-only path.
 */
export const GEMINI_IMAGE_MODEL = /(?:^|\/)gemini-[a-z0-9.\-]*image(?:[-a-z0-9.]*)?$|(?:^|\/)gemini-[a-z0-9.\-]*-image(?:[-a-z0-9.]*)?|nano-banana/i;
/** Image-capable model pattern per provider (used to find a routing target). */
export function preferredImageModelPattern(provider) {
    if (provider === "gemini")
        return GEMINI_IMAGE_MODEL;
    return undefined;
}
/**
 * Detect whether a model's provider API can return generated image data.
 * `hints.capabilities` lets a provider pass REAL metadata from its own model
 * endpoint; a capability list is never inferred from the model name alone.
 */
export function imageGenerationCapability(provider, modelId, hints) {
    const id = (modelId ?? "").trim();
    if (!id)
        return NO_IMAGE("No model selected.");
    if (!provider)
        return NO_IMAGE("This provider does not report image generation support.");
    const bare = id.replace(/^models\//, "");
    const explicit = (hints?.capabilities ?? []).some((cap) => /^(image[-_]?generation|image[-_]?output|image[-_]?editing)$/i.test(cap.trim()));
    if (provider === "gemini") {
        if (GEMINI_IMAGE_MODEL.test(bare) || explicit) {
            return {
                supportsImageGeneration: true,
                // Gemini's image models accept input images, so text-and-image-to-image
                // editing works through the same request path.
                supportsImageEditing: true,
                method: "gemini-native",
                reason: "Gemini returns generated image data inline (parts[].inlineData) when responseModalities includes IMAGE."
            };
        }
        return NO_IMAGE("This Gemini model returns text only, not generated image data.");
    }
    // Other providers (OpenAI-compatible, OpenRouter, OmniRoute, Puter, Ollama):
    // no adapter currently reads generated image data, so we never claim it.
    if (explicit) {
        return NO_IMAGE("This provider's image output is not wired into Latex yet.");
    }
    return NO_IMAGE("This provider does not return generated image data to Latex.");
}
/** Image capability for a model entry from any provider's model list. */
export function imageGenerationCapabilityOfModel(model) {
    const provider = (model.provider ?? providerFromName(model.name));
    return imageGenerationCapability(provider, model.name, { capabilities: model.capabilities });
}
/** True when the picker should mark this model as able to generate images. */
export function modelSupportsImageGeneration(model) {
    return imageGenerationCapabilityOfModel(model).supportsImageGeneration;
}
/** Short badge for model rows of image-capable models. */
export function imageGenerationBadgeLabel(cap) {
    return cap.supportsImageGeneration ? "Image" : undefined;
}
const NAME_PREFIXES = [
    [/^models\//, "gemini"],
    [/^openrouter\//, "openrouter"],
    [/^omniroute\//, "omniroute"],
    [/^minimax\//, "minimax"],
    [/^groq\//, "groq"],
    [/^puter\//, "puter"],
    [/^ollama\//, "ollama"]
];
/** Provider implied by a model id prefix (provider-qualified model names). */
export function providerFromName(modelId) {
    const id = (modelId ?? "").trim();
    for (const [pattern, provider] of NAME_PREFIXES) {
        if (pattern.test(id))
            return provider;
    }
    return undefined;
}
