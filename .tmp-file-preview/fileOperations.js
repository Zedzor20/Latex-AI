/** Bound on how many distinct file activities are kept in a run. */
export const MAX_FILE_OPERATIONS = 12;
/**
 * Fold one streamed file-operation event into the aggregated preview list.
 *
 * Pure and deterministic so it can be unit-tested without a renderer:
 *  - operations for the SAME path update ONE entry (repeated writes aggregate);
 *  - the preview buffer is only ever what the event actually carried;
 *  - `status` reflects the REAL filesystem outcome (`committed` only after a
 *    verified write; a stop is "stopped", never "committed").
 */
export function applyFileOperationEvent(files, event) {
    if (!event || typeof event.filePath !== "string" || !event.filePath)
        return files;
    const at = typeof event.at === "number" ? event.at : Date.now();
    const idx = files.findIndex((f) => f.filePath === event.filePath);
    const prev = idx >= 0 ? files[idx] : undefined;
    const status = event.phase === "start"
        ? "writing"
        : event.phase === "complete"
            ? "committed"
            : /stopped by the user/i.test(event.error ?? "")
                ? "stopped"
                : "failed";
    const next = {
        filePath: event.filePath,
        operation: event.operation ?? prev?.operation ?? "write",
        preview: typeof event.preview === "string" ? event.preview : prev?.preview,
        previousPreview: typeof event.previousPreview === "string" ? event.previousPreview : prev?.previousPreview,
        status,
        verified: event.verified,
        // Count a real operation each time a new start arrives for this path.
        operations: (prev?.operations ?? 0) + (event.phase === "start" ? 1 : 0),
        error: event.error,
        startedAt: prev?.startedAt ?? at,
        updatedAt: at
    };
    const out = idx >= 0 ? [...files] : [...files, next];
    if (idx >= 0)
        out[idx] = next;
    return out.slice(-MAX_FILE_OPERATIONS);
}
/**
 * The path of the operation a viewer should treat as currently active — the
 * most recent entry that is still writing. `null` when nothing is in progress,
 * which is what collapses every completed preview.
 */
export function activeFileOperationPath(files) {
    for (let i = files.length - 1; i >= 0; i--) {
        if (files[i].status === "writing")
            return files[i].filePath;
    }
    return null;
}
