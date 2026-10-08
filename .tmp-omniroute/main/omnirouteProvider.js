import { thinkingCapability } from "../shared/modelCapabilities.js";
import { classifyHttpStatus, classifyNetworkError } from "../shared/types.js";
import { safeExtractMessage } from "../shared/safeMessage.js";
import { attachmentBlock, filesOf, imageBytes, imageDataUrl, imagesOf, logVision } from "../shared/vision.js";
import { toolsToOpenAi } from "./openaiProvider.js";
/**
 * OmniRoute provider — connects to a local OmniRoute server
 * (http://localhost:20128) using its OpenAI-compatible API.
 *
 * OmniRoute is a local AI gateway that proxies requests to various providers.
 * It exposes an OpenAI-compatible chat completions endpoint.
 */
/**
 * OmniRoute endpoint. Defaults to the local gateway; LATEX_OMNIROUTE_BASE_URL
 * points every OmniRoute call — status probes, model discovery AND completions —
 * at another port or host (a remote gateway, or an isolated one in tests).
 * Resolved here, in the provider, so no code path can talk to a different
 * gateway than the one being probed.
 */
const DEFAULT_BASE_URL = process.env.LATEX_OMNIROUTE_BASE_URL?.trim() || "http://127.0.0.1:20128";
const DEFAULT_MAX_TOKENS = 8192;
/** Fast liveness probes — never the heavy monitoring endpoint alone. */
const LIVENESS_TIMEOUT_MS = 1500;
const STATUS_TIMEOUT_MS = 3000;
const MODELS_TIMEOUT_MS = 8000;
/** The monitoring endpoint may aggregate provider/credential health. */
const MONITORING_TIMEOUT_MS = 2500;
/**
 * Normalize a base URL for OmniRoute.
 * Prevents double /v1 when the base URL already ends with /v1.
 * Examples:
 *   http://127.0.0.1:20128      → http://127.0.0.1:20128
 *   http://127.0.0.1:20128/v1   → http://127.0.0.1:20128/v1
 *   http://127.0.0.1:20128/v1/  → http://127.0.0.1:20128/v1
 */
function normalizeBaseUrl(url) {
    // Remove trailing slash
    let normalized = url.replace(/\/+$/, "");
    // If it already ends with /v1, keep it as-is (don't append another /v1)
    // The /v1 is appended by the callers (fetchOmniRouteModels, checkOmniRouteStatus)
    return normalized;
}
/**
 * Build the models endpoint URL.
 * If base URL already contains /v1, just append /models.
 * Otherwise append /v1/models.
 */
function modelsUrl(baseUrl) {
    const normalized = normalizeBaseUrl(baseUrl);
    if (/\/v1$/.test(normalized)) {
        return `${normalized}/models`;
    }
    return `${normalized}/v1/models`;
}
/**
 * The gateway ORIGIN, with any `/v1` API suffix stripped. The monitoring and
 * health routes live beside the API, not inside it — `…/v1/api/monitoring/health`
 * does not exist, so a base URL saved as `http://127.0.0.1:20128/v1` must not
 * have the health path appended naively.
 */
function originUrl(baseUrl) {
    return normalizeBaseUrl(baseUrl).replace(/\/v1$/i, "");
}
/**
 * Liveness endpoints, in the order they are probed. `/api/health` is the cheap
 * API health check documented for OmniRoute; `/healthz` is the conventional
 * fallback; `/api/monitoring/health` is a LAST-RESORT fallback because it is a
 * heavy monitoring route that can aggregate provider/credential health. A fast
 * success on the first two must establish ONLINE immediately — the monitoring
 * route must never be the only proof the server is running.
 */
function apiHealthUrl(baseUrl) {
    return `${originUrl(baseUrl)}/api/health`;
}
function healthzUrl(baseUrl) {
    return `${originUrl(baseUrl)}/healthz`;
}
/** OmniRoute's detailed monitoring endpoint (provider/model health dashboard). */
function monitoringHealthUrl(baseUrl) {
    return `${originUrl(baseUrl)}/api/monitoring/health`;
}
/**
 * Fetch a URL and report what actually happened.
 *
 * `reachable: false` means the TCP/HTTP request itself failed (connection
 * refused, DNS failure, timeout) — i.e. nothing is listening.
 * `reachable: true` means we got a real HTTP response: the server is up, no
 * matter which status code it returned. 401/403 therefore means "running but
 * not authenticated", never "offline".
 */
async function tryFetch(url, key, timeoutMs = STATUS_TIMEOUT_MS) {
    const headers = {};
    if (key)
        headers["Authorization"] = `Bearer ${key}`;
    try {
        const res = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
        let data;
        try {
            data = await res.json();
        }
        catch { /* non-JSON body — status is still meaningful */ }
        return { reachable: true, status: res.status, data };
    }
    catch {
        return { reachable: false, status: 0 };
    }
}
function modelCountOf(data) {
    const list = data?.data;
    return Array.isArray(list) ? list.length : 0;
}
/**
 * Fast, layered liveness probe. Returns the FIRST endpoint that answered with
 * a real HTTP response — any status code counts, because a response means
 * something is listening. The heavy `/api/monitoring/health` endpoint is tried
 * only AFTER `/api/health` and `/healthz` have both failed, so a slow
 * monitoring route can never decide that a running server is offline.
 */
async function probeLiveness(baseUrl) {
    const candidates = [
        { path: "/api/health", url: apiHealthUrl(baseUrl) },
        { path: "/healthz", url: healthzUrl(baseUrl) },
        { path: "/api/monitoring/health", url: monitoringHealthUrl(baseUrl) }
    ];
    // A 404/405 means that route does not exist on this build — move on to the
    // next candidate. Any OTHER response (200, 401, 403, 500…) proves the server
    // is running AND the endpoint exists.
    let answeredWithoutRoute = null;
    for (const candidate of candidates) {
        const res = await tryFetch(candidate.url, undefined, LIVENESS_TIMEOUT_MS);
        if (!res.reachable)
            continue;
        if (res.status !== 404 && res.status !== 405) {
            return { reachable: true, endpoint: candidate.path, status: res.status };
        }
        if (!answeredWithoutRoute)
            answeredWithoutRoute = { path: candidate.path, status: res.status };
    }
    // The process answered but exposes no recognised health route: still ONLINE
    // (something is listening), just without a health endpoint to name.
    if (answeredWithoutRoute)
        return { reachable: true, status: answeredWithoutRoute.status };
    return { reachable: false, status: 0 };
}
/**
 * Check OmniRoute, treating SERVER STATUS and AUTHENTICATION STATUS as two
 * separate questions.
 *
 *   1. Liveness: GET /api/monitoring/health. Only a FAILED REQUEST (nothing
 *      listening) means OFFLINE. Any HTTP response means the gateway is running.
 *   2. Authentication: GET /v1/models.
 *        200          → authenticated (with the saved key, or with no key needed)
 *        401/403      → the gateway is up but wants a key:
 *                         - no key saved       → online_api_key_required
 *                         - saved key rejected → auth_failed
 *                         - saved key rejected but the same request WITHOUT
 *                           the key succeeds → the gateway needs no key at all
 *                           (a stale/foreign key was being sent); connect anyway
 *        other        → online, but the API answered something unexpected
 */
export async function checkOmniRouteStatus(baseUrl = DEFAULT_BASE_URL, apiKey) {
    const url = normalizeBaseUrl(baseUrl);
    const key = apiKey && apiKey.trim() ? apiKey.trim() : undefined;
    // 1) Is the gateway process alive at all? Layered fast probe — NEVER the
    //    heavy monitoring route on its own, and the liveness verdict is made
    //    before any monitoring aggregation can delay it.
    const health = await probeLiveness(url);
    const base = {
        needsKey: false,
        authenticated: false,
        hasKey: Boolean(key),
        modelCount: 0,
        baseUrl: url,
        ...(health.endpoint ? { healthEndpoint: health.endpoint } : {})
    };
    if (!health.reachable) {
        return { ...base, running: false, state: "offline", error: `OmniRoute is not running at ${url}.` };
    }
    // 2) It is running. Now ask the API about authentication separately.
    const models = await tryFetch(modelsUrl(url), key, MODELS_TIMEOUT_MS);
    if (!models.reachable) {
        // The health endpoint answered but the API socket is gone: the gateway
        // stopped or restarted between the two probes. Never claim it is usable —
        // re-check once, then report the API as unreachable (the next poll picks the
        // gateway straight back up if it is in fact still there).
        const confirm = await probeLiveness(url);
        return {
            ...base,
            running: false,
            state: "offline",
            error: confirm.reachable
                ? `OmniRoute is not running at ${url} — its health check answered but the API endpoint refused the connection.`
                : `OmniRoute is not running at ${url}.`
        };
    }
    if (models.status === 200) {
        const modelCount = modelCountOf(models.data);
        return {
            ...base,
            running: true,
            state: key ? "online_authenticated" : "online_no_auth_required",
            authenticated: true,
            modelCount
        };
    }
    if (models.status === 401 || models.status === 403) {
        if (key) {
            // A saved key was rejected. Before calling it invalid, check whether this
            // instance simply ignores auth: sending a bogus Authorization header to a
            // gateway with enforcement DISABLED can still be refused.
            const anon = await tryFetch(modelsUrl(url), undefined, MODELS_TIMEOUT_MS);
            if (anon.status === 200) {
                return {
                    ...base,
                    running: true,
                    state: "online_no_auth_required",
                    authenticated: true,
                    needsKey: false,
                    modelCount: modelCountOf(anon.data)
                };
            }
            return {
                ...base,
                running: true,
                state: "auth_failed",
                needsKey: true,
                error: `OmniRoute is running, but the saved API key was rejected (HTTP ${models.status}). Update the OmniRoute endpoint key in Settings and try again.`
            };
        }
        return {
            ...base,
            running: true,
            state: "online_api_key_required",
            needsKey: true,
            error: `OmniRoute is running, but this instance requires an API key (HTTP ${models.status}). Add your OmniRoute endpoint key in Settings to connect Latex.`
        };
    }
    if (models.status === 404) {
        // Reachable but no OpenAI-compatible API at that path — almost always a
        // wrong base URL, not an offline server.
        return {
            ...base,
            running: true,
            state: "unknown_error",
            error: `OmniRoute answered, but /v1/models was not found at ${url} (HTTP 404). Check the endpoint in Settings.`
        };
    }
    return {
        ...base,
        running: true,
        state: "unknown_error",
        error: `OmniRoute is running, but /v1/models responded HTTP ${models.status}.`
    };
}
/**
 * Fetch models from OmniRoute's /v1/models endpoint.
 */
export async function fetchOmniRouteModels(baseUrl = DEFAULT_BASE_URL, apiKey) {
    const headers = {};
    if (apiKey)
        headers["Authorization"] = `Bearer ${apiKey}`;
    const url = modelsUrl(baseUrl);
    console.log(`[OmniRoute] Model discovery: ${url}`);
    const res = await fetch(url, {
        headers,
        signal: AbortSignal.timeout(MODELS_TIMEOUT_MS)
    });
    if (res.status === 401 || res.status === 403) {
        throw new Error(apiKey
            ? `OmniRoute is running, but the saved API key was rejected while loading models (HTTP ${res.status}). Update the OmniRoute endpoint key in Settings.`
            : `OmniRoute is running, but this instance requires an API key to load models (HTTP ${res.status}). Add your OmniRoute endpoint key in Settings.`);
    }
    if (!res.ok) {
        throw new Error(`OmniRoute model discovery failed (HTTP ${res.status}).`);
    }
    const data = await res.json();
    const models = [];
    const seen = new Set();
    for (const entry of data.data ?? []) {
        const id = entry.id?.trim();
        if (!id || seen.has(id))
            continue;
        seen.add(id);
        // OmniRoute is a ROUTER: thinking support follows the selected model, not
        // the router. A reasoning-capable model behind OmniRoute really does stream
        // reasoning (the adapter reads delta.reasoning_content / delta.reasoning),
        // and a non-reasoning model must not be labelled as thinking-capable.
        const thinking = thinkingCapability("omniroute", id);
        models.push({
            name: id,
            provider: "omniroute",
            displayName: id.split("/").pop()?.replace(/[-_]/g, " ") ?? id,
            description: `OmniRoute model — ${id}`,
            supportsTools: true,
            supportsVision: false,
            supportsReasoning: thinking.supportsThinking,
            supportsStreaming: true,
            isFree: true,
            capabilities: ["omniroute", "local", ...(thinking.supportsThinking ? ["reasoning"] : [])]
        });
    }
    return models;
}
/**
 * OmniRoute provider implementation.
 * Routes requests to the local OmniRoute server using OpenAI-compatible API.
 */
export class OmniRouteProvider {
    baseUrl;
    apiKey;
    constructor(baseUrl = DEFAULT_BASE_URL, apiKey) {
        this.baseUrl = baseUrl;
        this.apiKey = apiKey;
    }
    async testConnection() {
        const status = await checkOmniRouteStatus(this.baseUrl, this.apiKey);
        switch (status.state) {
            // Server up + API usable (key accepted, or no key required).
            case "online_no_auth_required":
            case "online_authenticated":
                return;
            case "offline":
                throw classifyHttpStatus("omniroute", "", 0, status.error ?? `OmniRoute is not running on ${this.baseUrl}`);
            case "online_api_key_required":
                // The server IS running — the missing piece is a credential, so say so.
                throw classifyHttpStatus("omniroute", "", 401, status.error ?? "OmniRoute is running, but this instance requires an API key.");
            case "auth_failed":
                throw classifyHttpStatus("omniroute", "", 401, status.error ?? "OmniRoute is running, but the saved API key was rejected.");
            case "unknown_error":
                throw classifyHttpStatus("omniroute", "", 0, status.error ?? "OmniRoute is not reachable.");
        }
    }
    async listModels(forceRefresh = false) {
        return fetchOmniRouteModels(this.baseUrl, this.apiKey);
    }
    async *generate(input) {
        const normalized = normalizeBaseUrl(this.baseUrl);
        const url = /\/v1$/.test(normalized) ? `${normalized}/chat/completions` : `${normalized}/v1/chat/completions`;
        const messages = input.messages.map((message) => ({
            role: message.role === "model" ? "assistant" : "user",
            content: message.parts.map((part) => part.text).join("")
        }));
        // ── Vision pipeline ─────────────────────────────────────────────────
        // Replay per-message images from persisted meta, then fresh attachments
        // on the last user message (deduped). Images are always normalized.
        let visionImages = 0;
        let visionBytes = 0;
        input.messages.forEach((source, index) => {
            const imgs = imagesOf(source.attachments);
            const fileParts = filesOf(source.attachments);
            if (imgs.length === 0 && fileParts.length === 0)
                return;
            const contentParts = [];
            const existing = source.parts.map((part) => part.text).join("");
            if (existing.trim())
                contentParts.push({ type: "text", text: existing });
            // Replay persisted FILE content — visible messages stay compact (file
            // text lives only in meta), so the request layer re-injects it here.
            if (fileParts.length > 0)
                contentParts.push({ type: "text", text: fileParts.map(attachmentBlock).join("") });
            for (const att of imgs) {
                const url = imageDataUrl(att);
                if (!url) {
                    throw classifyHttpStatus("omniroute", input.model, 400, `Image "${att.name ?? "attachment"}" could not be prepared for the model (invalid image data). The image was NOT sent as text instead.`);
                }
                contentParts.push({ type: "image_url", image_url: { url } });
                visionImages += 1;
                visionBytes += imageBytes([att]);
            }
            messages[index].content = contentParts;
        });
        // Handle attachments — images use OpenAI-compatible vision format
        const attachments = input.attachments?.filter((a) => a.kind === "text" || a.kind === "image");
        const lastIndex = messages.length - 1;
        const lastSource = input.messages[lastIndex];
        const lastAlreadyHasImages = imagesOf(lastSource?.attachments).length > 0;
        // File attachments already replayed from the last message's meta — never send twice.
        const carriedFileNames = new Set(filesOf(lastSource?.attachments).map((a) => a.name));
        if (attachments?.length && !lastAlreadyHasImages) {
            const last = messages[lastIndex];
            if (last && last.role === "user") {
                const hasImages = attachments.some((a) => a.kind === "image" && a.base64);
                if (hasImages) {
                    // Convert to content array format for vision support
                    const contentParts = [];
                    if (typeof last.content === "string" && last.content.trim()) {
                        contentParts.push({ type: "text", text: last.content });
                    }
                    for (const att of attachments) {
                        if (att.kind === "image") {
                            const url = imageDataUrl(att);
                            if (!url) {
                                throw classifyHttpStatus("omniroute", input.model, 400, `Image "${att.name ?? "attachment"}" could not be prepared for the model (invalid image data). The image was NOT sent as text instead.`);
                            }
                            contentParts.push({ type: "image_url", image_url: { url } });
                            visionImages += 1;
                            visionBytes += imageBytes([att]);
                        }
                        else if (att.content && !carriedFileNames.has(att.name)) {
                            contentParts.push({ type: "text", text: `\n[Attachment: ${att.name}]\n${att.content}` });
                        }
                    }
                    last.content = contentParts;
                }
                else {
                    // Text-only attachments
                    for (const att of attachments) {
                        if (att.content && !carriedFileNames.has(att.name)) {
                            last.content += `\n\n[Attachment: ${att.name}]\n${att.content}`;
                        }
                    }
                }
            }
        }
        logVision("omniroute", visionImages, visionBytes, messages.length);
        const body = {
            model: input.model.replace(/^omniroute\//, ""),
            messages: [{ role: "system", content: input.system }, ...messages],
            temperature: input.temperature,
            max_tokens: input.maxOutputTokens || DEFAULT_MAX_TOKENS,
            stream: true
        };
        const openAiTools = toolsToOpenAi(input.tools);
        if (openAiTools && openAiTools.length > 0) {
            body.tools = openAiTools;
        }
        const headers = {
            "Content-Type": "application/json"
        };
        if (this.apiKey) {
            headers["Authorization"] = `Bearer ${this.apiKey}`;
        }
        const modelId = input.model.replace(/^omniroute\//, "");
        let res;
        try {
            res = await fetch(url, {
                method: "POST",
                headers,
                body: JSON.stringify(body),
                signal: input.signal
            });
        }
        catch (err) {
            if (err instanceof Error && (err.name === "AbortError" || /abort/i.test(err.message))) {
                throw classifyHttpStatus("omniroute", modelId, 0, "Request aborted.");
            }
            const netMsg = err instanceof Error ? err.message : typeof err === "string" ? err : safeExtractMessage(err) || "Network error";
            throw classifyNetworkError("omniroute", modelId, new Error(netMsg));
        }
        if (!res.ok) {
            const message = await this.errorDetail(res);
            throw classifyHttpStatus("omniroute", modelId, res.status, message);
        }
        if (!res.body) {
            throw classifyHttpStatus("omniroute", modelId, 500, "No response body from OmniRoute.");
        }
        // SSE streaming (same as OpenAI-compatible providers)
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        const toolCallAccum = new Map();
        // `[DONE]` ends the STREAM, not the generator: returning here skipped the
        // "yield accumulated tool calls" step below, so OmniRoute never executed a
        // native function call — the agent finished having changed nothing.
        let streamEnded = false;
        try {
            while (!streamEnded) {
                const { value, done } = await reader.read();
                if (done)
                    break;
                buffer += decoder.decode(value, { stream: true });
                const events = buffer.split(/\r?\n\r?\n/);
                buffer = events.pop() ?? "";
                for (const event of events) {
                    if (streamEnded)
                        break;
                    const lines = event.split(/\r?\n/);
                    for (const line of lines) {
                        if (!line.startsWith("data:"))
                            continue;
                        const payload = line.slice(line.charAt(5) === " " ? 6 : 5).trim();
                        if (payload === "[DONE]") {
                            streamEnded = true;
                            break;
                        }
                        let parsed;
                        try {
                            parsed = JSON.parse(payload);
                        }
                        catch {
                            continue;
                        }
                        if (parsed.error) {
                            const errObj = parsed.error;
                            const errMsg = safeExtractMessage(errObj);
                            throw classifyHttpStatus("omniroute", modelId, 500, errMsg || "OmniRoute stream error");
                        }
                        const choice = parsed.choices?.[0];
                        if (!choice)
                            continue;
                        if (choice.finish_reason === "content_filter" || choice.finish_reason === "error") {
                            throw classifyHttpStatus("omniroute", modelId, 400, `Response blocked by OmniRoute: ${choice.finish_reason}`);
                        }
                        const delta = choice.delta ?? choice.message;
                        if (!delta)
                            continue;
                        // Reasoning / thinking content — normalize the fields the routed
                        // model may use (reasoning_content / reasoning / reasoning_details).
                        const reasoning = delta.reasoning_content
                            ?? delta.reasoning
                            ?? delta.reasoning_details;
                        if (typeof reasoning === "string" && reasoning) {
                            yield { type: "reasoning", text: reasoning };
                        }
                        else if (Array.isArray(reasoning)) {
                            for (const part of reasoning) {
                                if (!part)
                                    continue;
                                const type = typeof part === "object" ? String(part.type ?? "") : "";
                                if (type && !/reason/i.test(type))
                                    continue;
                                const text = typeof part === "string" ? part : part.text;
                                if (typeof text === "string" && text)
                                    yield { type: "reasoning", text };
                            }
                        }
                        const content = delta.content;
                        if (typeof content === "string" && content) {
                            yield { type: "text", text: content };
                        }
                        else if (Array.isArray(content)) {
                            for (const part of content) {
                                const t = typeof part === "string" ? part : part?.text;
                                if (t)
                                    yield { type: "text", text: t };
                            }
                        }
                        const toolCalls = delta.tool_calls;
                        if (toolCalls) {
                            for (const tc of toolCalls) {
                                const idx = tc.index ?? 0;
                                const existing = toolCallAccum.get(idx);
                                if (existing) {
                                    if (tc.id)
                                        existing.id = tc.id;
                                    if (tc.function?.name)
                                        existing.name = tc.function.name;
                                    if (tc.function?.arguments)
                                        existing.argsJson += tc.function.arguments;
                                }
                                else {
                                    toolCallAccum.set(idx, {
                                        id: tc.id ?? `call_${idx}`,
                                        name: tc.function?.name ?? "",
                                        argsJson: tc.function?.arguments ?? ""
                                    });
                                }
                            }
                        }
                    }
                }
            }
            // Yield accumulated tool calls
            for (const [, tc] of toolCallAccum) {
                if (!tc.name)
                    continue;
                let args = {};
                try {
                    args = tc.argsJson ? JSON.parse(tc.argsJson) : {};
                }
                catch {
                    args = { raw: tc.argsJson };
                }
                yield { type: "functionCall", name: tc.name, args };
            }
        }
        catch (err) {
            if (err && typeof err === "object" && "errorType" in err)
                throw err;
            const netErr = err instanceof Error ? err : new Error(safeExtractMessage(err) || "OmniRoute request failed");
            throw this.classifyError(modelId, netErr);
        }
        finally {
            await reader.cancel().catch(() => undefined);
        }
    }
    async errorDetail(res) {
        try {
            const data = await res.json();
            return safeExtractMessage(data.error ?? data) || `OmniRoute request failed (HTTP ${res.status}).`;
        }
        catch {
            return `OmniRoute request failed (HTTP ${res.status}).`;
        }
    }
    classifyError(model, err) {
        if (/fetch failed|econnrefused|enotfound|network|eai_again/i.test(err.message)) {
            return classifyHttpStatus("omniroute", model, 0, "Cannot reach OmniRoute. Make sure OmniRoute is running on " + this.baseUrl);
        }
        return classifyHttpStatus("omniroute", model, 500, err.message);
    }
}
