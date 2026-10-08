export const MODEL_PROVIDERS = ["gemini", "openrouter", "minimax", "groq", "puter", "ollama", "omniroute"];
/** Classify an HTTP status code into a structured provider error. */
export function classifyHttpStatus(provider, model, status, rawMessage, requestId) {
    const ts = Date.now();
    const base = { provider, model, status, message: rawMessage, requestId, timestamp: ts };
    switch (status) {
        case 400:
            return { ...base, errorType: "invalid_request", retryable: false, fallbackAllowed: true };
        case 401:
            return { ...base, errorType: "auth_failed", retryable: false, fallbackAllowed: false };
        case 402:
            return { ...base, errorType: "no_credit", retryable: false, fallbackAllowed: true };
        case 403:
            return { ...base, errorType: "forbidden", retryable: false, fallbackAllowed: true };
        case 404:
            return { ...base, errorType: "not_found", retryable: false, fallbackAllowed: true };
        case 408:
            return { ...base, errorType: "timeout", retryable: true, fallbackAllowed: true };
        case 429:
            return { ...base, errorType: "rate_limited", retryable: true, fallbackAllowed: true };
        case 500:
            return { ...base, errorType: "server_error", retryable: true, fallbackAllowed: true };
        case 502:
            return { ...base, errorType: "bad_gateway", retryable: true, fallbackAllowed: true };
        case 503:
            return { ...base, errorType: "unavailable", retryable: true, fallbackAllowed: true };
        case 504:
            return { ...base, errorType: "gateway_timeout", retryable: true, fallbackAllowed: true };
        default:
            return { ...base, errorType: "unknown", retryable: status >= 500, fallbackAllowed: status >= 500 };
    }
}
/** Classify a non-HTTP error (network, timeout, etc.). */
export function classifyNetworkError(provider, model, err, requestId) {
    const msg = err.message.toLowerCase();
    const ts = Date.now();
    const base = { provider, model, status: null, message: err.message, requestId, timestamp: ts };
    if (err.name === "AbortError" || msg.includes("aborted") || msg.includes("abort")) {
        return { ...base, errorType: "aborted", retryable: false, fallbackAllowed: false };
    }
    if (msg.includes("timeout") || msg.includes("timed out") || msg.includes("etimedout")) {
        return { ...base, errorType: "timeout", retryable: true, fallbackAllowed: true };
    }
    if (/fetch failed|econnrefused|enotfound|eai_again|network|unable to reach/i.test(msg)) {
        return { ...base, errorType: "network", retryable: true, fallbackAllowed: true };
    }
    return { ...base, errorType: "unknown", retryable: true, fallbackAllowed: true };
}
/** True when this error should be retried with the same model (e.g. 500, 408). */
export function isRetryableError(err) {
    return err.retryable && err.errorType !== "auth_failed" && err.errorType !== "no_credit";
}
/** True when AUTO mode should fall back to a different model. */
export function shouldFallback(err) {
    return err.fallbackAllowed;
}
/** Human-readable error type label for display. */
export function errorTypeLabel(err) {
    switch (err.errorType) {
        case "invalid_request": return "Invalid request";
        case "auth_failed": return "Authentication failed";
        case "no_credit": return "Credits unavailable";
        case "forbidden": return "Request forbidden";
        case "not_found": return "Model not found";
        case "timeout": return "Request timed out";
        case "rate_limited": return "Rate limited";
        case "server_error": return "Server error";
        case "bad_gateway": return "Bad gateway";
        case "unavailable": return "Service unavailable";
        case "gateway_timeout": return "Gateway timeout";
        case "aborted": return "Request aborted";
        case "network": return "Network error";
        default: return "Unknown error";
    }
}
