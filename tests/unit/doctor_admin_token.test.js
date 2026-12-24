/**
 * R93: the admin token the user typed is held in page memory and sent with the guarded operations only.
 * The host import is replaced; the browser path is tests/e2e/specs/r93-admin-token.spec.js.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { describeApiError, isAdminRefusal } from "../../web/utils/api_error_text.js";

const HOST_IMPORT = /^import \{ api \} from "\.\.\/\.\.\/\.\.\/scripts\/api\.js";\r?\n/mu;
const toDataUrl = (source) => `data:text/javascript;base64,${Buffer.from(source, "utf8").toString("base64")}`;
const readWeb = (relative) => readFile(path.resolve(process.cwd(), "web", relative), "utf8");

const holderUrl = toDataUrl(await readWeb("utils/doctor_admin_token.js"));
const httpSource = (await readWeb("utils/doctor_http.js"))
    .replace(HOST_IMPORT, "const api = globalThis.__r93Api;\n")
    .replace('"./doctor_admin_token.js"', JSON.stringify(holderUrl));
// Import statements only: the module's header comment quotes a relative path.
if (/^import\b[^;]*?["']\.{1,2}\//mu.test(httpSource)) {
    throw new Error("doctor_http.js has an import this test does not rewrite");
}

const sent = [];
globalThis.__r93Api = { fetchApi: (route, options) => { sent.push({ route, options }); return Promise.resolve({}); } };
const { doctorFetch, ADMIN_TOKEN_HEADER, GUARDED_OPERATIONS } = await import(toDataUrl(httpSource));
const { getAdminToken, setAdminToken, clearAdminToken, commitAdminToken, watchAdminToken, bindAdminTokenField } =
    await import(holderUrl);

/** The parts of a password input the holder uses. */
function fakeField() {
    const listeners = {};
    return {
        value: "",
        isConnected: true,
        addEventListener(type, listener) { listeners[type] = listener; },
        type_(value) { this.value = value; listeners.input(); },
        leave() { listeners.change(); },
    };
}

const TOKEN = "R93-SYNTHETIC-TOKEN";

async function headersOf(method, route, init = {}) {
    sent.length = 0;
    await doctorFetch(route, method === "GET" ? init : { method, ...init });
    return sent[0].options.headers || {};
}

afterEach(() => clearAdminToken());

describe("the holder", () => {
    test("trims, returns and forgets", () => {
        setAdminToken(`  ${TOKEN}  `);
        expect(getAdminToken()).toBe(TOKEN);
        setAdminToken("");
        expect(getAdminToken()).toBe("");
        setAdminToken(TOKEN);
        clearAdminToken();
        expect(getAdminToken()).toBe("");
    });

    test("touches no storage", async () => {
        const forbidden = new Proxy({}, { get: (_target, name) => { throw new Error(`storage used: ${String(name)}`); } });
        const before = [globalThis.localStorage, globalThis.sessionStorage];
        Object.defineProperty(globalThis, "localStorage", { value: forbidden, configurable: true });
        Object.defineProperty(globalThis, "sessionStorage", { value: forbidden, configurable: true });
        try {
            setAdminToken(TOKEN);
            await headersOf("POST", "/doctor/statistics/reset");
        } finally {
            Object.defineProperty(globalThis, "localStorage", { value: before[0], configurable: true });
            Object.defineProperty(globalThis, "sessionStorage", { value: before[1], configurable: true });
        }
    });
});

describe("two fields of one token", () => {
    test("each follows what is typed or cleared in the other", () => {
        const feedback = fakeField();
        const keyStore = fakeField();
        const stops = [bindAdminTokenField(feedback), bindAdminTokenField(keyStore)];
        try {
            keyStore.type_(TOKEN);
            expect(feedback.value).toBe(TOKEN);
            feedback.type_("");
            expect(keyStore.value).toBe("");
            expect(getAdminToken()).toBe("");
        } finally {
            stops.forEach((stop) => stop());
        }
    });

    test("a space being typed is kept, and a field drawn later is filled without writing", () => {
        const first = fakeField();
        const stop = bindAdminTokenField(first);
        first.type_("two ");
        expect(first.value).toBe("two ");

        const later = fakeField();
        const stopLater = bindAdminTokenField(later);
        expect(later.value).toBe("two");
        expect(getAdminToken()).toBe("two");
        stop();
        stopLater();
    });

    test("a removed field stops watching, and watchers learn when typing ended", () => {
        const removed = fakeField();
        bindAdminTokenField(removed);
        removed.isConnected = false;
        setAdminToken(TOKEN);
        expect(removed.value).toBe("");

        const seen = [];
        const stop = watchAdminToken((value, committed) => seen.push([value, committed]));
        setAdminToken(TOKEN);
        commitAdminToken();
        stop();
        setAdminToken("after");
        expect(seen).toEqual([[TOKEN, false], [TOKEN, true]]);
    });
});

describe("the header", () => {
    test("goes with every guarded operation", async () => {
        setAdminToken(TOKEN);
        expect(GUARDED_OPERATIONS).toHaveLength(9);
        for (const operation of GUARDED_OPERATIONS) {
            const [method, pattern] = operation.split(" ");
            const headers = await headersOf(method, pattern.replace("{provider}", "openai"));
            expect(headers[ADMIN_TOKEN_HEADER], operation).toBe(TOKEN);
        }
    });

    test.each([
        ["POST", "/doctor/chat"],
        ["POST", "/doctor/analyze"],
        ["POST", "/doctor/feedback/preview"],
        ["POST", "/doctor/health_check"],
        ["GET", "/doctor/statistics?time_range_days=30"],
        ["GET", "/doctor/telemetry/buffer"],
        ["GET", "/doctor/statistics/reset"],
        ["POST", "/doctor/secrets/status"],
        ["GET", "/doctor/secrets/openai"],
        ["DELETE", "/doctor/secrets"],
        ["DELETE", "/doctor/secrets/"],
        ["DELETE", "/doctor/secrets/openai/extra"],
    ])("stays away from %s %s", async (method, route) => {
        setAdminToken(TOKEN);
        const headers = await headersOf(method, route);
        expect(headers).not.toHaveProperty(ADMIN_TOKEN_HEADER);
        expect(sent[0].route).not.toContain(TOKEN);
    });

    test("keeps the caller's headers and object", async () => {
        setAdminToken(TOKEN);
        const shared = { "Content-Type": "application/json" };
        const headers = await headersOf("PUT", "/doctor/secrets", { headers: shared });
        expect(headers["content-type"]).toBe("application/json");
        expect(headers[ADMIN_TOKEN_HEADER]).toBe(TOKEN);
        expect(shared).toEqual({ "Content-Type": "application/json" });
    });

    test("is left out without a token, and for one a header cannot carry", async () => {
        expect(await headersOf("POST", "/doctor/statistics/reset")).not.toHaveProperty(ADMIN_TOKEN_HEADER);
        setAdminToken("tök");
        expect(await headersOf("POST", "/doctor/statistics/reset")).not.toHaveProperty(ADMIN_TOKEN_HEADER);
    });
});

describe("the two refusals", () => {
    test("use the translated sentence, else English, and never the code or the server text", () => {
        for (const [code, key] of [["unauthorized", "admin_token_required"], ["remote_admin_denied", "admin_remote_denied"]]) {
            const reply = { success: false, error: code, message: "server English" };
            expect(isAdminRefusal(reply)).toBe(true);
            expect(describeApiError(reply, { [key]: "translated" })).toBe("translated");
            const english = describeApiError(reply, {});
            expect(english).toContain("This server");
            expect(english).not.toContain(code);
        }
        expect(isAdminRefusal({ error: "internal_error" })).toBe(false);
        expect(isAdminRefusal({ error: "toString" })).toBe(false);
    });
});
