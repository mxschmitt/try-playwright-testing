/* Try Playwright Pages experiment. MIT; see repository LICENSE.
 * Observe one read-only image stream without a second request or body copy.
 * Route ownership is explicit because SDK worker Client ids are not windows.
 */
(() => {
    const scope = new URL(self.registration.scope);
    const image = new URL("unkernel/chromium.erofs", scope);
    const prefix = new URL("__image/", scope).pathname;
    const token = /^[A-Za-z0-9_-]{1,128}$/;
    let sequence = 0;
    const withinScope = client => {
        try {
            const url = new URL(client.url);
            return client.type === "window" && url.origin === scope.origin
                && url.pathname.startsWith(scope.pathname);
        } catch { return false; }
    };
    const post = (client, message) => {
        try { client?.postMessage(message); } catch { /* Observation cannot break a fetch. */ }
    };
    self.addEventListener("message", event => {
        if (event.data?.type !== "try-playwright:image-observer"
            || event.data.version !== 1 || !event.ports?.[0]) return;
        const source = event.source;
        const reply = withinScope(source) ? {
            type: "try-playwright:image-observer-ready", version: 1,
            ownerId: source.id, scope: scope.href, imageURL: image.href,
        } : { type: "try-playwright:image-observer-unavailable", version: 1 };
        try { event.ports[0].postMessage(reply); } catch { /* The page may have closed. */ }
    });

    self.tryPlaywrightImageObserver = request => {
        const url = new URL(request.url);
        if (url.origin !== scope.origin || !url.pathname.startsWith(prefix)) return null;
        const parts = url.pathname.slice(prefix.length).split("/");
        const blockKey = /^\?kwb=(0|[1-9]\d*)$/.exec(url.search);
        if ((url.href.includes("?") && (!blockKey || !Number.isSafeInteger(Number(blockKey[1]))))
            || url.hash || parts.length !== 3
            || !token.test(parts[0]) || !token.test(parts[1]) || parts[2] !== "chromium.erofs")
            return Promise.resolve(new Response("Invalid image observer route.", { status: 400 }));
        if (!["GET", "HEAD"].includes(request.method))
            return Promise.resolve(new Response("Read-only image.", { status: 405 }));
        const [ownerId, sessionId] = parts;
        return (async () => {
            let owner;
            try {
                owner = await self.clients.get(ownerId);
                if (!owner || !withinScope(owner))
                    return new Response("Image owner is no longer available.", { status: 404 });
                const controlled = await self.clients.matchAll({ type: "window", includeUncontrolled: false });
                if (!controlled.some(client => client.id === ownerId))
                    return new Response("Image owner is not controlled by this worker.", { status: 403 });
            } catch {
                // This is a public, fixed image; failed telemetry must not change
                // the successful image's bytes or availability.
                owner = undefined;
            }
            const requestId = `${Date.now().toString(36)}-${++sequence}`;
            let receivedBytes = 0, totalBytes = null, imageBytes = null;
            let rangeStart = null, rangeEnd = null, status = null, lastProgress = 0;
            const emit = (phase, extra = {}) => {
                post(owner, {
                    type: "try-playwright:image-progress", version: 1, sessionId,
                    requestId, phase, receivedBytes, totalBytes, imageBytes,
                    rangeStart, rangeEnd, status, timestamp: Date.now(), ...extra,
                });
            };
            emit("start");
            let response;
            try {
                // Keep the fixed CDN asset and SDK block key. Distinct keys avoid
                // overlapping range requests competing for one HTTP cache entry.
                // Request's method, headers, cache, credentials and signal survive.
                response = await fetch(new Request(image.href + url.search, request));
            } catch (error) {
                emit("error", { error: "Image request failed." });
                throw error;
            }
            status = response.status;
            const length = response.headers.get("content-length");
            if (length !== null && /^\d+$/.test(length)) totalBytes = Number(length);
            const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get("content-range") || "");
            if (match && +match[1] <= +match[2] && +match[2] < +match[3]) {
                rangeStart = +match[1]; rangeEnd = +match[2]; imageBytes = +match[3];
            } else if (response.status === 200 && totalBytes !== null) {
                imageBytes = totalBytes;
                rangeStart = 0; rangeEnd = Math.max(0, totalBytes - 1);
            }
            if (!response.body || request.method === "HEAD") {
                if (request.method === "HEAD") totalBytes = 0;
                emit(response.ok ? "end" : "error",
                    response.ok ? {} : { error: `Image server returned HTTP ${response.status}.` });
                return response;
            }
            let reader;
            try { reader = response.body.getReader(); }
            catch { return response; }
            let finished = false;
            try {
            const body = new ReadableStream({
                async pull(controller) {
                    if (finished) return;
                    try {
                        const chunk = await reader.read();
                        if (finished) return;
                        if (chunk.done) {
                            finished = true;
                            emit(response.ok ? "end" : "error",
                                response.ok ? {} : { error: `Image server returned HTTP ${response.status}.` });
                            controller.close();
                            return;
                        }
                        receivedBytes += chunk.value.byteLength;
                        const now = Date.now();
                        if (now - lastProgress >= 250) {
                            lastProgress = now;
                            emit("progress");
                        }
                        controller.enqueue(chunk.value);
                    } catch (error) {
                        if (!finished) {
                            finished = true;
                            emit("error", { error: "Image response stream failed." });
                            controller.error(error);
                        }
                    }
                },
                cancel(reason) {
                    if (!finished) {
                        finished = true;
                        emit("error", { error: "Image request cancelled.", cancelled: true });
                    }
                    return reader.cancel(reason);
                },
            });
            return new Response(body, {
                status: response.status, statusText: response.statusText, headers: response.headers,
            });
            } catch {
                finished = true;
                try { reader.releaseLock(); } catch { /* Keep the original response available. */ }
                return response;
            }
        })();
    };
})();
