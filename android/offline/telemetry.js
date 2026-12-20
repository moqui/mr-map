/* Off-by-default client telemetry emitter for MR Map (Phase P10a).
 * Matches framework client telemetry schema (moqui.attempt, moqui.search, moqui.undo, app.widget.click).
 * Records counts, timings, and coded identifiers only; never queries, place names, addresses, or coordinates. */
(function (root) {
    "use strict";

    const LEVELS = { off: 0, crash: 1, error: 2, interaction: 3 };
    const OUTCOMES = new Set(["ok", "failed", "cancelled", "abandoned", "timeout", "unknown"]);
    const MAX_QUEUE = 512;
    const MAX_STRING = 64;

    const TASKS = Object.freeze({
        FIND_PLACE: "mr-map:FindAndRoute/arcrd",
        PLAN_ROUTE: "mr-map:FindAndRoute/ar5rv",
        NAVIGATE: "mr-map:DriveTrip/adr14",
        DOWNLOAD_REGION: "mr-map:DownloadRegion/addon",
    });

    const REASONS = ["no_route", "directions_failed", "streets_missing", "gps_wait", "location_denied",
        "download_failed", "incomplete", "too_large", "timeout", "unknown"];

    function parseLevel(text) {
        const key = String(text || "off").trim().toLowerCase();
        return Object.prototype.hasOwnProperty.call(LEVELS, key) ? key : "off";
    }

    function resultsBucket(total) {
        const n = Number(total) || 0;
        if (n <= 0) return "0";
        if (n === 1) return "1";
        if (n <= 10) return "2-10";
        if (n <= 100) return "11-100";
        return ">100";
    }

    function safeCode(value) {
        if (typeof value !== "string") return null;
        const trimmed = value.trim();
        if (!trimmed || trimmed.length > MAX_STRING) return null;
        if (!/^[A-Za-z0-9_.:/-]+$/.test(trimmed)) return null;
        if (/\d{7,}/.test(trimmed)) return null;
        return trimmed;
    }

    function routeFailureReason(message, missing) {
        if (missing) return "streets_missing";
        const text = String(message || "").toLowerCase();
        if (text.includes("not on this device") || text.includes("no mapped streets") || text.includes("outside your downloaded")) {
            return "streets_missing";
        }
        if (text.includes("too long") || text.includes("timeout")) {
            return "timeout";
        }
        if (text.includes("no route") || text.includes("no connected") || text.includes("24 km")) {
            return "no_route";
        }
        return "directions_failed";
    }

    function downloadFailureReason(error) {
        if (error && typeof error.telemetryReason === "string") {
            const code = safeCode(error.telemetryReason);
            if (code) return code;
        }
        const text = String((error && error.message) || error || "").toLowerCase();
        if (text.includes("incomplete")) return "incomplete";
        if (text.includes("32 mb")) return "too_large";
        return "download_failed";
    }

    function createEmitter(options) {
        const opts = options || {};
        let clock = typeof opts.now === "function" ? opts.now : () => Date.now();
        let level = parseLevel(opts.level || root.moqui?.rum?.level || root.moquiRum?.level || "off");
        const active = new Map();
        const queue = [];

        function levelRank() { return LEVELS[level] || 0; }

        function allowsAttempt(outcome) {
            const rank = levelRank();
            if (rank < LEVELS.error) return false;
            if (outcome === "failed" || outcome === "timeout") return rank >= LEVELS.error;
            return rank >= LEVELS.interaction;
        }

        function enqueue(record) {
            while (queue.length >= MAX_QUEUE) queue.shift();
            queue.push(record);
        }

        function forwardEvent(name, attrs) {
            try {
                const host = root.moqui?.rum || root.moquiRum;
                host?.event?.(name, attrs);
            } catch (_) { /* never interfere with app flow */ }
        }

        function forwardSpan(span) {
            try {
                if (root.moquiRum && typeof root.moquiRum.attempt === "function") {
                    root.moquiRum.attempt(span);
                }
            } catch (_) { /* never interfere with app flow */ }
        }

        function startHost(code) {
            if (!Object.values(TASKS).includes(code)) return;
            try {
                const handle = root.moqui?.rum?.beginTask?.(code, REASONS);
                handle?.ready();
                return handle;
            } catch (_) { return undefined; }
        }

        function clear() {
            for (const cur of active.values()) cur.host?.discard();
            active.clear();
            queue.length = 0;
        }

        const api = {
            TASKS,
            MAX_QUEUE,
            resultsBucket,
            safeCode,
            routeFailureReason,
            downloadFailureReason,
            getLevel() { return level; },
            setLevel(next) {
                level = parseLevel(next);
                if (levelRank() < LEVELS.error) clear();
                return level;
            },
            setClock(fn) { clock = typeof fn === "function" ? fn : () => Date.now(); },
            reset() {
                level = "off";
                clock = () => Date.now();
                clear();
            },
            clear,
            snapshot() { return queue.slice(); },
            drain() { return queue.splice(0, queue.length); },
            isActive(task) {
                const code = safeCode(task);
                return !!(code && active.has(code));
            },
            start(task) {
                if (levelRank() < LEVELS.error) return;
                const code = safeCode(task);
                if (!code) return;
                if (active.has(code)) api.end(code, "cancelled");
                active.set(code, {
                    task: code, host: startHost(code), startMs: clock(), steps: 0, backtracks: 0,
                    inputs: 0, keys: 0, pointer: 0, waitMs: 0, waitFrom: -1
                });
            },
            ensureStarted(task) {
                if (levelRank() < LEVELS.error) return;
                const code = safeCode(task);
                if (!code || active.has(code)) return;
                active.set(code, {
                    task: code, host: startHost(code), startMs: clock(), steps: 0, backtracks: 0,
                    inputs: 0, keys: 0, pointer: 0, waitMs: 0, waitFrom: -1
                });
            },
            step(task) {
                const cur = active.get(task);
                if (cur && ++cur.steps > 1) cur.host?.step();
            },
            backtrack(task) {
                const cur = active.get(task);
                if (cur) { cur.backtracks++; cur.host?.back(); }
            },
            input(task) {
                const cur = active.get(task);
                if (cur) { cur.inputs++; cur.host?.input(); }
            },
            key(task) {
                const cur = active.get(task);
                if (cur) { cur.keys++; cur.inputs++; cur.host?.key(); }
            },
            pointer(task) {
                const cur = active.get(task);
                if (cur) { cur.pointer++; cur.inputs++; cur.host?.pointer(); }
            },
            waitStart(task) {
                const cur = active.get(task);
                if (cur && cur.waitFrom < 0) { cur.waitFrom = clock(); cur.host?.wait(); }
            },
            waitEnd(task) {
                const cur = active.get(task);
                if (cur && cur.waitFrom >= 0) {
                    cur.waitMs += Math.max(0, clock() - cur.waitFrom);
                    cur.waitFrom = -1;
                    cur.host?.ready();
                }
            },
            end(task, outcome, reason) {
                const cur = active.get(task);
                if (!cur) return;
                active.delete(task);
                const resolved = OUTCOMES.has(outcome) ? outcome : "unknown";
                if (!allowsAttempt(resolved)) { cur.host?.discard(); return; }
                const endMs = clock();
                if (cur.waitFrom >= 0) {
                    cur.waitMs += Math.max(0, endMs - cur.waitFrom);
                    cur.waitFrom = -1;
                    cur.host?.ready();
                }
                const elapsed = Math.max(0, endMs - cur.startMs);
                const attrs = {
                    "moqui.attempt.task": cur.task,
                    "moqui.attempt.outcome": resolved,
                    "moqui.attempt.steps": cur.steps,
                    "moqui.attempt.backtracks": cur.backtracks,
                    "moqui.input.count": cur.inputs,
                    "moqui.input.keys": cur.keys,
                    "moqui.input.pointer": cur.pointer,
                    "moqui.wait.ms": Math.round(cur.waitMs),
                    "moqui.active.ms": Math.round(Math.max(0, elapsed - cur.waitMs)),
                };
                const safeReason = safeCode(reason);
                if (safeReason) attrs["moqui.attempt.reason"] = safeReason;
                else if (resolved === "failed") attrs["moqui.attempt.reason"] = "unknown";
                const record = { kind: "span", name: "moqui.attempt", startMs: cur.startMs, endMs, attributes: attrs };
                enqueue(record);
                if (cur.host) cur.host.finish(resolved, attrs["moqui.attempt.reason"]);
                else if (!root.moqui?.rum) forwardSpan(record);
            },
            search(scope, resultCount, partial) {
                if (levelRank() < LEVELS.interaction) return;
                const safeScope = safeCode(scope);
                if (!safeScope) return;
                const at = clock();
                const attrs = {
                    "moqui.search.scope": safeScope,
                    "moqui.search.results": resultsBucket(resultCount),
                    "moqui.search.partial": !!partial,
                    "otel.event.name": "moqui.search",
                };
                enqueue({ kind: "event", name: "moqui.search", startMs: at, endMs: at, attributes: attrs });
                forwardEvent("moqui.search", attrs);
            },
            undo(actionOf) {
                if (levelRank() < LEVELS.interaction) return;
                const code = safeCode(actionOf);
                if (!code) return;
                const at = clock();
                const attrs = { "moqui.undo.of": code, "otel.event.name": "moqui.undo" };
                enqueue({ kind: "event", name: "moqui.undo", startMs: at, endMs: at, attributes: attrs });
                forwardEvent("moqui.undo", attrs);
            },
            widgetClick(widgetId, screenName) {
                if (levelRank() < LEVELS.interaction) return;
                const safeWidget = safeCode(widgetId);
                if (!safeWidget) return;
                const at = clock();
                const attrs = { "app.widget.id": safeWidget, "otel.event.name": "app.widget.click" };
                const safeScreen = safeCode(screenName);
                if (safeScreen) attrs["app.screen.name"] = safeScreen;
                enqueue({ kind: "event", name: "app.widget.click", startMs: at, endMs: at, attributes: attrs });
                forwardEvent("app.widget.click", attrs);
            },
        };
        return api;
    }

    const instance = createEmitter();
    instance.createEmitter = createEmitter;
    root.mapTelemetry = instance;
    if (typeof module !== "undefined" && module.exports) {
        module.exports = instance;
    }
})(typeof window !== "undefined" ? window : globalThis);
