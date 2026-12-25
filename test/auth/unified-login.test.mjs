import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const peoplePath = path.resolve(__dirname, '../../android/offline/people.js');

function loadPeople({ host, loadAccount, fetchImpl }) {
    const src = fs.readFileSync(peoplePath, 'utf8');
    const storage = new Map();
    const panels = [];
    const windowObj = {
        moquiDesktop: host,
        moquiLoadAccount: loadAccount,
        fetch: fetchImpl || (async () => ({ ok: true, status: 200, headers: new Headers(), json: async () => ({}) }))
    };
    const sandbox = {
        window: windowObj,
        document: {
            hidden: false,
            addEventListener() {},
            createElementNS() { return { setAttribute() {}, append() {} }; },
            createElement() { return { dataset: {}, style: {}, setAttribute() {} }; }
        },
        sessionStorage: {
            getItem: (k) => storage.get(k) ?? null,
            setItem: (k, v) => storage.set(String(k), String(v)),
            removeItem: (k) => storage.delete(String(k))
        },
        localStorage: {
            getItem: () => null,
            setItem() {}
        },
        URLSearchParams,
        Headers,
        setInterval: () => 0,
        clearTimeout: () => {},
        setTimeout: () => 0
    };
    vm.runInNewContext(src, sandbox, { filename: 'people.js' });

    const field = {
        classList: { add() {}, remove() {} },
        querySelector() { return null; }
    };
    const api = windowObj.mapPeople({
        field,
        panel: (title, subtitle, actions, body) => panels.push({ title, subtitle, actions, body }),
        escape: (s) => String(s ?? ''),
        button: (id, icon, text) => `<button data-act="${id}">${text}</button>`,
        render() {},
        focus() {},
        directions() {},
        host,
        invoke: async () => [],
        request: windowObj.fetch
    });
    return { api, panels, storage };
}

test('people.js contains zero inline password inputs or custom login form', () => {
    const src = fs.readFileSync(peoplePath, 'utf8');
    assert.doesNotMatch(src, /type\s*=\s*["']password["']/i);
    assert.doesNotMatch(src, /id\s*=\s*["']people-login["']/i);
});

test('people.js delegates signed-out account access to moquiDesktop.requireSignIn', async () => {
    const calls = [];
    const { api, panels, storage } = loadPeople({
        host: {
            state: async () => ({ signedIn: false, current: null, accounts: [] }),
            requireSignIn: async (opts) => { calls.push(opts); }
        }
    });

    await api.open();
    assert.equal(calls.length, 1);
    assert.deepEqual(JSON.parse(JSON.stringify(calls[0])), {
        reason: 'account_required',
        returnPath: '#people'
    });
    assert.equal(storage.get('map.return.people'), 'yes');
    assert.doesNotMatch(panels.at(-1).body, /<input[^>]+password/i);
});

test('people.js falls back to moquiLoadAccount or graceful outside-shell message', async () => {
    let loaded = 0;
    const withLoader = loadPeople({
        host: { state: async () => ({ signedIn: false, current: null, accounts: [] }) },
        loadAccount: () => { loaded++; }
    });
    await withLoader.api.open();
    assert.equal(loaded, 1);

    const outside = loadPeople({
        host: { state: async () => ({ signedIn: false, current: null, accounts: [] }) }
    });
    await outside.api.open();
    assert.match(outside.panels.at(-1).body, /only available inside the app shell/i);
    assert.doesNotMatch(outside.panels.at(-1).body, /type="password"/i);
});

test('people.js routes HTTP 401 from sharing API through requireSignIn', async () => {
    const calls = [];
    const { api } = loadPeople({
        host: {
            state: async () => ({ signedIn: true, current: 'acct-1', accounts: [{ id: 'acct-1', username: 'u' }] }),
            requireSignIn: async (opts) => { calls.push(opts); }
        },
        fetchImpl: async () => ({
            ok: false,
            status: 401,
            headers: new Headers(),
            json: async () => ({ error: { message: 'Session expired' } })
        })
    });

    await api.open();
    assert.equal(calls.length, 1);
    assert.deepEqual(JSON.parse(JSON.stringify(calls[0])), {
        reason: 'session_expired',
        returnPath: '#people'
    });
});
