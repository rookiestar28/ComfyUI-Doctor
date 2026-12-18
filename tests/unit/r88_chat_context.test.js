/**
 * R88-T6 (Light part): the chat request never carries the workflow ownership record, and an error that
 * belongs to another workflow is announced to the model on the first line of the text the backend keeps.
 * The host import is mocked; the real browser path is tests/e2e/specs/workflow-ownership.spec.js.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, test } from "vitest";

// The web modules import the host as "../../scripts/app.js", which does not exist in this repository.
// Load them as data: modules with that import replaced and the relative imports pointed at the already
// loaded data: URLs (the same technique as tests/unit/comfyui_frontend_compat.test.js).
const HOST_IMPORT = /^import \{ app \} from "\.\.\/\.\.\/scripts\/app\.js";\r?\n/mu;
const toDataUrl = (source) => `data:text/javascript;base64,${Buffer.from(source, "utf8").toString("base64")}`;
const readWeb = (relative) => readFile(path.resolve(process.cwd(), "web", relative), "utf8");

const ownershipUrl = toDataUrl(await readWeb("utils/workflow_ownership.js"));
const compatUrl = toDataUrl((await readWeb("comfyui_frontend_compat.js")).replace(HOST_IMPORT, "const app = {};\n"));
const chatSource = (await readWeb("chat_workflow_context.js"))
    .replace(HOST_IMPORT, "const app = {};\n")
    .replace('"./comfyui_frontend_compat.js"', JSON.stringify(compatUrl))
    .replace('"./utils/workflow_ownership.js"', JSON.stringify(ownershipUrl));
if (chatSource.includes("../../scripts/") || chatSource.includes('"./')) {
    throw new Error("chat_workflow_context.js has an import this test does not rewrite");
}

const { buildChatErrorContext, OTHER_WORKFLOW_NOTE } = await import(toDataUrl(chatSource));
const { fixContextFromRecord } = await import(ownershipUrl);

const WF_A = "11111111-1111-4111-8111-111111111111";
const WF_B = "22222222-2222-4222-8222-222222222222";

function hostApp({ activeId, includeWorkflow }) {
    const rootGraph = { id: activeId, serialize: () => ({ id: activeId, nodes: [{ id: 1, type: "KSampler" }] }) };
    return {
        isGraphReady: true,
        rootGraph,
        extensionManager: {
            setting: { get: (id) => (id === "Doctor.Behavior.IncludeWorkflowContext" ? includeWorkflow : undefined) },
        },
    };
}

const stored = (overrides = {}) => ({
    last_error: "KSampler failed",
    node_context: { node_id: "5", node_class: "KSampler" },
    workflow_ownership: { workflow_id: WF_A, prompt_id: "p1" },
    ...overrides,
});

describe("buildChatErrorContext and the ownership record", () => {
    test("setting off: a copy without the ownership field, stored record untouched", () => {
        const record = stored();
        const request = buildChatErrorContext(record, hostApp({ activeId: WF_A, includeWorkflow: false }));
        expect(request).not.toHaveProperty("workflow_ownership");
        expect(request.last_error).toBe("KSampler failed");
        expect(request).not.toHaveProperty("workflow");
        expect(record.workflow_ownership.workflow_id).toBe(WF_A);
        expect(JSON.stringify(request)).not.toContain(WF_A);
    });

    test("setting on and the same workflow: the graph travels, the ownership does not", () => {
        const request = buildChatErrorContext(stored(), hostApp({ activeId: WF_A, includeWorkflow: true }));
        expect(typeof request.workflow).toBe("string");
        expect(request).not.toHaveProperty("workflow_ownership");
        expect(request.last_error).toBe("KSampler failed");
        expect(JSON.stringify(request.last_error)).not.toContain("workflow other than");
    });

    test("a record without ownership is returned as before (identity kept when nothing is stripped)", () => {
        const record = { last_error: "x" };
        expect(buildChatErrorContext(record, hostApp({ activeId: WF_A, includeWorkflow: false }))).toBe(record);
        expect(buildChatErrorContext(null, hostApp({ activeId: WF_A, includeWorkflow: false }))).toEqual({});
    });

    test("another workflow: the note is the first line and the open graph is not attached", () => {
        const record = stored();
        const request = buildChatErrorContext(record, hostApp({ activeId: WF_B, includeWorkflow: true }));
        expect(request).not.toHaveProperty("workflow");
        expect(request).not.toHaveProperty("workflow_ownership");
        expect(request.last_error.split("\n")[0]).toBe(OTHER_WORKFLOW_NOTE);
        expect(request.last_error.endsWith("KSampler failed")).toBe(true);
        expect(record.last_error).toBe("KSampler failed");
        expect(JSON.stringify(request)).not.toContain(WF_A);
        expect(JSON.stringify(request)).not.toContain(WF_B);
    });

    test("the note goes on the key the backend reads: a non-empty error key wins", () => {
        const request = buildChatErrorContext(
            stored({ error: "E-text" }),
            hostApp({ activeId: WF_B, includeWorkflow: false }),
        );
        expect(request.error.split("\n")[0]).toBe(OTHER_WORKFLOW_NOTE);
        expect(request.last_error).toBe("KSampler failed");
    });

    test("an error over 4000 characters keeps the note inside the part the backend keeps", () => {
        const request = buildChatErrorContext(
            stored({ last_error: "x".repeat(9000) }),
            hostApp({ activeId: WF_B, includeWorkflow: false }),
        );
        const kept = request.last_error.slice(0, 4000);
        expect(kept.split("\n")[0]).toBe(OTHER_WORKFLOW_NOTE);
    });

    test("unknown ownership never adds a note", () => {
        const request = buildChatErrorContext(
            stored({ workflow_ownership: undefined }),
            hostApp({ activeId: WF_B, includeWorkflow: false }),
        );
        expect(request.last_error).toBe("KSampler failed");
    });
});

describe("fixContextFromRecord", () => {
    test("captures a copy of the ownership, the class and the failing node's own id", () => {
        const record = stored({
            node_context: { node_id: "5", real_node_id: "5", preferred_node_id: "5", node_class: "KSampler" },
        });
        const context = fixContextFromRecord(record);
        expect(context).toEqual({
            ownership: { workflow_id: WF_A, prompt_id: "p1" },
            nodeClass: "KSampler",
            nodeIds: ["5"],
        });
        record.workflow_ownership.workflow_id = "changed";
        expect(context.ownership.workflow_id).toBe(WF_A);
    });

    test("C-88-5: a substituted record lists no checkable id, so no Fix can be class-refused", () => {
        const context = fixContextFromRecord(stored({
            node_context: {
                node_id: "1:2:3", display_node: "1", real_node_id: "1:2:3", preferred_node_id: "1",
                subgraph_lineage: ["1", "1:2:3"], node_class: "LeafNode",
            },
        }));
        expect(context.nodeIds).toEqual([]);
        expect(context.nodeClass).toBe("LeafNode");
    });

    test("nothing to check gives null; a class alone is kept", () => {
        expect(fixContextFromRecord(null)).toBeNull();
        expect(fixContextFromRecord({ last_error: "x" })).toBeNull();
        expect(fixContextFromRecord({ node_context: { node_class: "Foo" } })).toEqual({ ownership: null, nodeClass: "Foo", nodeIds: [] });
        // node_name can be a display title, so it never becomes the expected class.
        expect(fixContextFromRecord({ node_context: { node_name: "Foo" } })).toBeNull();
    });
});
