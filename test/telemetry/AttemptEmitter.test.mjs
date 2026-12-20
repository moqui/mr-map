import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..", "..");
const telemetrySrc = fs.readFileSync(path.join(root, "android/offline/telemetry.js"), "utf8");
const downloadSrc = fs.readFileSync(path.join(root, "android/offline/download.js"), "utf8");
const mainSrc = fs.readFileSync(path.join(root, "android/offline/main.js"), "utf8");
const stageSrc = fs.readFileSync(path.join(root, "android/stage"), "utf8");

function loadTelemetry(extraWindow = {}) {
    const windowObj = Object.assign({}, extraWindow);
    const ctx = vm.createContext({ window: windowObj, globalThis: windowObj, Date, Math, Map, Set, Object, Number, String, Error });
    vm.runInContext(telemetrySrc, ctx);
    return { tel: windowObj.mapTelemetry, window: windowObj };
}

function assertNoCanary(records, canaries) {
    const serialized = JSON.stringify(records);
    for (const c of canaries) {
        assert.ok(!serialized.includes(c), `Privacy leak: canary "${c}" found in ${serialized}`);
    }
}

test("default off means off and emits zero records", () => {
    const forwarded = [];
    const { tel } = loadTelemetry({
        moquiRum: { event: (n, a) => forwarded.push({ n, a }), attempt: (s) => forwarded.push(s) },
    });
    assert.equal(tel.getLevel(), "off");
    tel.start(tel.TASKS.FIND_PLACE);
    tel.input(tel.TASKS.FIND_PLACE);
    tel.end(tel.TASKS.FIND_PLACE, "ok");
    tel.start(tel.TASKS.PLAN_ROUTE);
    tel.end(tel.TASKS.PLAN_ROUTE, "failed", "no_route");
    tel.search("place", 0, false);
    tel.undo("mr-map:Undo/test");
    assert.equal(tel.snapshot().length, 0);
    assert.equal(forwarded.length, 0);
});

test("Find a place emits moqui.search zero-result bucket without query PII and completes on select", () => {
    let t = 1_750_000_000_000;
    const forwarded = [];
    const { tel } = loadTelemetry({
        moquiRum: { event: (n, a) => forwarded.push({ kind: "event", n, a }), attempt: (s) => forwarded.push(s) },
    });
    tel.setClock(() => (t += 100));
    tel.setLevel("interaction");

    const queryCanary = "123 Secret Oak Ave";
    assert.equal(queryCanary.length > 0, true);
    tel.start(tel.TASKS.FIND_PLACE);
    tel.input(tel.TASKS.FIND_PLACE);
    tel.waitStart(tel.TASKS.FIND_PLACE);
    tel.waitEnd(tel.TASKS.FIND_PLACE);
    tel.search("place", 0, false);
    tel.search("discover", 5, false);
    tel.pointer(tel.TASKS.FIND_PLACE);
    tel.step(tel.TASKS.FIND_PLACE);
    tel.end(tel.TASKS.FIND_PLACE, "ok");

    const recs = tel.snapshot();
    assert.equal(recs.length, 3);
    const zeroSearch = recs[0];
    assert.equal(zeroSearch.name, "moqui.search");
    assert.equal(zeroSearch.attributes["moqui.search.scope"], "place");
    assert.equal(zeroSearch.attributes["moqui.search.results"], "0");
    assert.equal(recs[1].attributes["moqui.search.results"], "2-10");
    const span = recs[2];
    assert.equal(span.name, "moqui.attempt");
    assert.equal(span.attributes["moqui.attempt.task"], "mr-map:FindAndRoute/arcrd");
    assert.equal(span.attributes["moqui.attempt.outcome"], "ok");
    assert.equal(span.attributes["moqui.input.count"], 2);
    assert.equal(span.attributes["moqui.input.pointer"], 1);
    assert.ok(span.attributes["moqui.wait.ms"] >= 100);
    assert.equal(forwarded.length, 3);
    assertNoCanary(recs, [queryCanary, "Secret", "Oak"]);
});

test("Plan a route records ok and exact failure reasons (no_route, streets_missing, directions_failed)", () => {
    let t = 1_750_000_100_000;
    const { tel } = loadTelemetry();
    tel.setClock(() => (t += 50));
    tel.setLevel("interaction");

    assert.equal(tel.routeFailureReason("The streets here are not on this device.", false), "streets_missing");
    assert.equal(tel.routeFailureReason("Any error", true), "streets_missing");
    assert.equal(tel.routeFailureReason("No route", false), "no_route");
    assert.equal(tel.routeFailureReason("This walk exceeds the 24 km map limit.", false), "no_route");
    assert.equal(tel.routeFailureReason("Directions took too long.", false), "timeout");
    assert.equal(tel.routeFailureReason("Unexpected router error", false), "directions_failed");

    for (const reason of ["no_route", "streets_missing", "directions_failed"]) {
        tel.start(tel.TASKS.PLAN_ROUTE);
        tel.pointer(tel.TASKS.PLAN_ROUTE);
        tel.waitStart(tel.TASKS.PLAN_ROUTE);
        tel.end(tel.TASKS.PLAN_ROUTE, "failed", reason);
    }
    tel.start(tel.TASKS.PLAN_ROUTE);
    tel.pointer(tel.TASKS.PLAN_ROUTE);
    tel.waitStart(tel.TASKS.PLAN_ROUTE);
    tel.waitEnd(tel.TASKS.PLAN_ROUTE);
    tel.step(tel.TASKS.PLAN_ROUTE);
    tel.end(tel.TASKS.PLAN_ROUTE, "ok");

    const recs = tel.snapshot();
    assert.equal(recs.length, 4);
    const actualReasons = JSON.parse(JSON.stringify(
        recs.slice(0, 3).map((r) => [r.attributes["moqui.attempt.outcome"], r.attributes["moqui.attempt.reason"]]),
    ));
    assert.deepEqual(
        actualReasons,
        [["failed", "no_route"], ["failed", "streets_missing"], ["failed", "directions_failed"]],
    );
    assert.equal(recs[3].attributes["moqui.attempt.outcome"], "ok");
    assert.equal(recs[3].attributes["moqui.attempt.task"], "mr-map:FindAndRoute/ar5rv");
});

test("Navigate records gps_wait failure, reroute backtrack/step, and arrived ok", () => {
    let t = 1_750_000_200_000;
    const { tel } = loadTelemetry();
    tel.setClock(() => (t += 200));
    tel.setLevel("interaction");

    // GPS wait stall ending in failure
    tel.start(tel.TASKS.NAVIGATE);
    tel.pointer(tel.TASKS.NAVIGATE);
    tel.waitStart(tel.TASKS.NAVIGATE);
    tel.end(tel.TASKS.NAVIGATE, "failed", "gps_wait");

    // Full drive with one reroute and arrival
    tel.start(tel.TASKS.NAVIGATE);
    tel.pointer(tel.TASKS.NAVIGATE);
    tel.waitStart(tel.TASKS.NAVIGATE);
    tel.waitEnd(tel.TASKS.NAVIGATE);
    tel.step(tel.TASKS.NAVIGATE); // fix acquired
    tel.step(tel.TASKS.NAVIGATE); // reroute
    tel.backtrack(tel.TASKS.NAVIGATE);
    tel.step(tel.TASKS.NAVIGATE); // arrived
    tel.end(tel.TASKS.NAVIGATE, "ok");

    const [stalled, arrived] = tel.snapshot();
    assert.equal(stalled.attributes["moqui.attempt.task"], "mr-map:DriveTrip/adr14");
    assert.equal(stalled.attributes["moqui.attempt.outcome"], "failed");
    assert.equal(stalled.attributes["moqui.attempt.reason"], "gps_wait");
    assert.ok(stalled.attributes["moqui.wait.ms"] >= 200);
    assert.equal(arrived.attributes["moqui.attempt.outcome"], "ok");
    assert.equal(arrived.attributes["moqui.attempt.backtracks"], 1);
    assert.equal(arrived.attributes["moqui.attempt.steps"], 3);
});

test("Download a region executes real download.js incomplete error and records incomplete/download_failed", async () => {
    const windowObj = {
        localMap: {
            projection: () => ({
                project: (lat, lon) => [lon, lat],
                degrees: (x, y) => [y, x],
            }),
        },
        regionFiles: { validate: () => {} },
        regionReader: {
            parquetMetadataAsync: async (file) => {
                await file.slice(0, 64);
                return { row_groups: [] };
            },
            parquetReadObjects: async () => [],
            compressors: {},
        },
    };
    const ctx = vm.createContext({
        window: windowObj,
        globalThis: windowObj,
        Date, Math, Map, Set, Object, Number, String, Error, Promise, Uint8Array, ArrayBuffer,
        TextEncoder, TextDecoder, JSON, atob,
    });
    vm.runInContext(telemetrySrc, ctx);
    vm.runInContext(downloadSrc, ctx);

    const tel = windowObj.mapTelemetry;
    let t = 1_750_000_300_000;
    tel.setClock(() => (t += 100));
    tel.setLevel("interaction");

    // Replay real areaDownload.download with a truncated range response -> must tag telemetryReason="incomplete"
    const controller = new AbortController();
    tel.start(tel.TASKS.DOWNLOAD_REGION);
    tel.pointer(tel.TASKS.DOWNLOAD_REGION);
    tel.waitStart(tel.TASKS.DOWNLOAD_REGION);
    let caught = null;
    try {
        await windowObj.areaDownload.download({
            name: "Test",
            lat: 40.76,
            lon: -111.89,
            km: 3,
            signal: controller.signal,
            progress: () => {},
            read: async (url, a, b) => {
                if (url.endsWith("collection.json")) {
                    const body = JSON.stringify({
                        links: [{ rel: "item", href: "https://example.invalid/item.json" }],
                        extent: { spatial: { bbox: [[0, 0, 0, 0], [-112, 40, -111, 41]] } },
                    });
                    return { status: 200, body };
                }
                if (url.endsWith("item.json")) {
                    const body = JSON.stringify({
                        bbox: [-112, 40, -111, 41],
                        assets: { aws: { type: "application/vnd.apache.parquet", href: "https://example.invalid/part.parquet", "file:size": 100 } },
                    });
                    return { status: 200, body };
                }
                // Return truncated bytes for a ranged read -> triggers download.js line 228 incomplete check
                return { status: 206, bytes: new Uint8Array(4) };
            },
        });
    } catch (err) {
        caught = err;
        tel.end(tel.TASKS.DOWNLOAD_REGION, "failed", tel.downloadFailureReason(err));
    }

    assert.ok(caught, "truncated range read must throw");
    assert.equal(caught.telemetryReason, "incomplete");

    // Also test generic download_failed
    tel.start(tel.TASKS.DOWNLOAD_REGION);
    tel.end(tel.TASKS.DOWNLOAD_REGION, "failed", tel.downloadFailureReason(new Error("Map source returned 503.")));

    const recs = tel.snapshot();
    assert.equal(recs.length, 2);
    assert.equal(recs[0].attributes["moqui.attempt.task"], "mr-map:DownloadRegion/addon");
    assert.equal(recs[0].attributes["moqui.attempt.outcome"], "failed");
    assert.equal(recs[0].attributes["moqui.attempt.reason"], "incomplete");
    assert.equal(recs[1].attributes["moqui.attempt.reason"], "download_failed");
});

test("level gating, bounded queue <= 512, off clears queue, and safeCode rejects PII", () => {
    const { tel } = loadTelemetry();
    tel.setLevel("error");
    tel.start(tel.TASKS.PLAN_ROUTE);
    tel.end(tel.TASKS.PLAN_ROUTE, "failed", "no_route");
    tel.start(tel.TASKS.PLAN_ROUTE);
    tel.end(tel.TASKS.PLAN_ROUTE, "ok");
    tel.search("place", 0, false);
    assert.equal(tel.snapshot().length, 1);

    tel.setLevel("interaction");
    for (let i = 0; i < 600; i++) tel.search("place", i % 3, false);
    assert.equal(tel.snapshot().length, 512);

    tel.setLevel("off");
    assert.equal(tel.snapshot().length, 0);

    assert.equal(tel.safeCode("123 Main St"), null);
    assert.equal(tel.safeCode("user@example.com"), null);
    assert.equal(tel.safeCode("5551234567"), null);
    assert.equal(tel.safeCode("x".repeat(65)), null);
    assert.equal(tel.safeCode("streets_missing"), "streets_missing");
});

test("production source hooks are present in main.js, download.js, and stage", () => {
    assert.ok(stageSrc.includes("/shell/start/telemetry.js"));
    assert.ok(downloadSrc.includes('err.telemetryReason="incomplete"'));
    assert.ok(mainSrc.includes('TASK_FIND_PLACE = "mr-map:FindAndRoute/arcrd"'));
    assert.ok(mainSrc.includes('TASK_PLAN_ROUTE = "mr-map:FindAndRoute/ar5rv"'));
    assert.ok(mainSrc.includes('TASK_NAVIGATE = "mr-map:DriveTrip/adr14"'));
    assert.ok(mainSrc.includes('TASK_DOWNLOAD_REGION = "mr-map:DownloadRegion/addon"'));
    assert.ok(mainSrc.includes('"gps_wait"'));
    assert.ok(mainSrc.includes('"streets_missing"'));
    assert.ok(mainSrc.includes('"directions_failed"'));
    assert.ok(mainSrc.includes('"download_failed"'));
});

test("the browser host receives one route outcome and drops unfinished work on opt-out", () => {
    const calls = [];
    const rum = {
        level: "interaction",
        beginTask(task, reasons) {
            assert.ok(reasons.includes("no_route"));
            calls.push(task);
            return {
                ready() { calls.push("ready"); },
                wait() { calls.push("wait"); },
                input() { calls.push("input"); },
                finish(outcome, reason) { calls.push(outcome, reason); },
                discard() { calls.push("discard"); },
            };
        },
        event(name, fields) { calls.push(name, fields["moqui.search.results"]); },
    };
    const { tel } = loadTelemetry({ moqui: { rum } });
    const task = tel.TASKS.PLAN_ROUTE;
    tel.start(task);
    tel.input(task);
    tel.search("place", 0, false);
    tel.waitStart(task);
    tel.waitEnd(task);
    tel.end(task, "failed", "no_route");
    tel.start(task);
    tel.setLevel("off");
    tel.end(task, "ok");
    assert.deepEqual(calls, [task, "ready", "input", "moqui.search", "0", "wait", "ready",
        "failed", "no_route", task, "ready", "discard"]);
    assert.equal(tel.snapshot().length, 0);
});
