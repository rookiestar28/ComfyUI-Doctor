/**
 * R86 pins: Doctor refreshes its settings whenever the host exposes ANY settings API.
 *
 * The browser behavior (the chat request of a real send on a modern-only host) is covered by
 * tests/e2e/specs/settings-api-modern-only.spec.js.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, test } from "vitest";

async function loadCompatibilityModule() {
    const source = await readFile(path.resolve(process.cwd(), "web/comfyui_frontend_compat.js"), "utf8");
    const isolated = source.replace(
        /^import \{ app \} from "\.\.\/\.\.\/scripts\/app\.js";\r?\n/u,
        "const app = {};\n",
    );
    return import(`data:text/javascript;base64,${Buffer.from(isolated, "utf8").toString("base64")}`);
}

const modern = { get: () => undefined, set: () => undefined };
const legacy = { getSettingValue: () => undefined, setSettingValue: () => undefined };

describe("hasDoctorSettingsApi", () => {
    test("a host with both, only the modern, or only the legacy API counts", async () => {
        const { hasDoctorSettingsApi } = await loadCompatibilityModule();
        expect(hasDoctorSettingsApi({ extensionManager: { setting: modern }, ui: { settings: legacy } })).toBe(true);
        expect(hasDoctorSettingsApi({ extensionManager: { setting: modern } })).toBe(true);
        expect(hasDoctorSettingsApi({ extensionManager: { setting: modern }, ui: {} })).toBe(true);
        expect(hasDoctorSettingsApi({ ui: { settings: legacy } })).toBe(true);
    });

    test("no settings API at all does not count", async () => {
        const { hasDoctorSettingsApi } = await loadCompatibilityModule();
        expect(hasDoctorSettingsApi({})).toBe(false);
        expect(hasDoctorSettingsApi({ ui: {}, extensionManager: {} })).toBe(false);
        expect(hasDoctorSettingsApi(null)).toBe(false);
        expect(hasDoctorSettingsApi(undefined)).toBe(false);
    });

    test("a modern-only host still resolves the runtime settings through the modern API", async () => {
        const { getDoctorRuntimeSettings } = await loadCompatibilityModule();
        const values = { "Doctor.LLM.BaseUrl": "https://api.openai.com/v1", "Doctor.LLM.Model": "gpt-4o", "Doctor.General.Language": "fr" };
        const host = { extensionManager: { setting: { get: (id) => values[id], set: () => undefined } } };
        expect(getDoctorRuntimeSettings(host)).toMatchObject({
            baseUrl: "https://api.openai.com/v1", model: "gpt-4o", language: "fr",
        });
    });
});

describe("DoctorContext.refreshSettings guard", () => {
    test("the state module gates on any settings API, not on the legacy object alone", async () => {
        const source = await readFile(path.resolve(process.cwd(), "web/doctor_state.js"), "utf8");
        const body = source.slice(source.indexOf("refreshSettings() {"));
        expect(body).toContain("hasDoctorSettingsApi(app)");
        expect(body.slice(0, body.indexOf("this.setState"))).not.toMatch(/app\?\.ui\?\.settings/u);
        expect(source).toMatch(/import \{[^}]*hasDoctorSettingsApi[^}]*\} from "\.\/comfyui_frontend_compat\.js"/u);
    });
});
