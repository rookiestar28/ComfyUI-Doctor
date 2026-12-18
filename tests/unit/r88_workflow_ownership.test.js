/**
 * R88 pins: Locate and Fix act only on the workflow that the error came from.
 *
 * The ownership logic is a pure module (no host import, no DOM) so it can be tested here; the real
 * browser behavior is tests/e2e/specs/workflow-ownership.spec.js.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, test } from "vitest";
import {
    OWNERSHIP_FIELD,
    PROMPT_WORKFLOW_MAP_LIMIT,
    carryOwnership,
    checkableNodeClass,
    createPromptWorkflowMap,
    evaluateNodeClass,
    evaluateOwnership,
    hasNodeSubstitution,
    ownershipFromDetail,
    resolveOwnedTarget,
    stripOwnership,
    withOtherWorkflowNote,
} from "../../web/utils/workflow_ownership.js";

const WF_A = "11111111-1111-4111-8111-111111111111";
const WF_B = "22222222-2222-4222-8222-222222222222";

async function loadCompatibilityModule() {
    const source = await readFile(path.resolve(process.cwd(), "web/comfyui_frontend_compat.js"), "utf8");
    const isolated = source.replace(
        /^import \{ app \} from "\.\.\/\.\.\/scripts\/app\.js";\r?\n/u,
        "const app = {};\n",
    );
    return import(`data:text/javascript;base64,${Buffer.from(isolated, "utf8").toString("base64")}`);
}

function graphWith(id, nodes) {
    const graph = {
        id,
        isRootGraph: true,
        _nodes: nodes,
        getNodeById(nodeId) {
            return this._nodes.find((node) => String(node.id) === String(nodeId)) || null;
        },
    };
    nodes.forEach((node) => { node.graph = graph; });
    return graph;
}

describe("R88-T1 ingestion: the prompt-to-workflow map", () => {
    test("an event that carries both ids is remembered and returned", () => {
        const map = createPromptWorkflowMap();
        expect(ownershipFromDetail({ prompt_id: "p1", workflow_id: WF_A }, map))
            .toEqual({ workflow_id: WF_A, prompt_id: "p1" });
        expect(map.lookup("p1")).toBe(WF_A);
    });

    test("an event without a workflow id takes one from the map by prompt id", () => {
        const map = createPromptWorkflowMap();
        ownershipFromDetail({ prompt_id: "p1", workflow_id: WF_A }, map);
        expect(ownershipFromDetail({ prompt_id: "p1" }, map)).toEqual({ workflow_id: WF_A, prompt_id: "p1" });
    });

    test("nothing known gives no ownership, and malformed ids are ignored", () => {
        const map = createPromptWorkflowMap();
        expect(ownershipFromDetail({}, map)).toBeNull();
        expect(ownershipFromDetail(null, map)).toBeNull();
        expect(ownershipFromDetail({ prompt_id: "p9" }, map)).toBeNull();
        expect(ownershipFromDetail({ prompt_id: "p2", workflow_id: 7 }, map)).toBeNull();
        expect(ownershipFromDetail({ prompt_id: "p2", workflow_id: "" }, map)).toBeNull();
        expect(map.lookup("p2")).toBeNull();
    });

    test("the map is bounded and drops the oldest prompt first", () => {
        const map = createPromptWorkflowMap();
        expect(PROMPT_WORKFLOW_MAP_LIMIT).toBe(32);
        for (let i = 0; i < 40; i += 1) ownershipFromDetail({ prompt_id: `p${i}`, workflow_id: WF_A }, map);
        expect(map.size).toBe(32);
        expect(map.lookup("p0")).toBeNull();
        expect(map.lookup("p7")).toBeNull();
        expect(map.lookup("p8")).toBe(WF_A);
        expect(map.lookup("p39")).toBe(WF_A);
    });

    test("a refreshed prompt is kept longer than an untouched older one", () => {
        const map = createPromptWorkflowMap(3);
        ["a", "b", "c"].forEach((id) => ownershipFromDetail({ prompt_id: id, workflow_id: WF_A }, map));
        ownershipFromDetail({ prompt_id: "a", workflow_id: WF_A }, map);
        ownershipFromDetail({ prompt_id: "d", workflow_id: WF_B }, map);
        expect(map.lookup("a")).toBe(WF_A);
        expect(map.lookup("b")).toBeNull();
    });

    test("ownership carries to a later record only for the same error, and never overwrites", () => {
        const previous = { [OWNERSHIP_FIELD]: { workflow_id: WF_A, prompt_id: "p1" }, last_error: "boom" };
        expect(carryOwnership({ last_error: "boom" }, previous, () => true)[OWNERSHIP_FIELD].workflow_id).toBe(WF_A);
        expect(carryOwnership({ last_error: "other" }, previous, () => false)[OWNERSHIP_FIELD]).toBeUndefined();
        const own = { [OWNERSHIP_FIELD]: { workflow_id: WF_B, prompt_id: "p2" } };
        expect(carryOwnership(own, previous, () => true)[OWNERSHIP_FIELD].workflow_id).toBe(WF_B);
        expect(carryOwnership({ last_error: "x" }, null, () => true)[OWNERSHIP_FIELD]).toBeUndefined();
    });
});

describe("R88-T2 and T5 evaluation", () => {
    test("a known, different workflow is refused; the same workflow is not", () => {
        expect(evaluateOwnership({ workflow_id: WF_A }, WF_B)).toBe("other_workflow");
        expect(evaluateOwnership({ workflow_id: WF_A }, WF_A)).toBe("ok");
    });

    test("unknown ownership never refuses by itself", () => {
        expect(evaluateOwnership(null, WF_B)).toBe("ok");
        expect(evaluateOwnership({ workflow_id: null, prompt_id: "p1" }, WF_B)).toBe("ok");
        expect(evaluateOwnership({ workflow_id: WF_A }, undefined)).toBe("ok");
        expect(evaluateOwnership({ workflow_id: WF_A }, "")).toBe("ok");
        expect(evaluateOwnership({ workflow_id: WF_A }, 42)).toBe("ok");
    });

    test("the class check needs two non-empty strings that differ", () => {
        expect(evaluateNodeClass("KSampler", "SaveImage")).toBe("class_mismatch");
        expect(evaluateNodeClass("KSampler", "KSampler")).toBe("ok");
        expect(evaluateNodeClass(null, "SaveImage")).toBe("ok");
        expect(evaluateNodeClass("KSampler", "")).toBe("ok");
        expect(evaluateNodeClass("KSampler", undefined)).toBe("ok");
    });
});

describe("R88-T2 resolver wrapper", () => {
    test("other_workflow is refused before the resolver is called", () => {
        let called = 0;
        const result = resolveOwnedTarget({
            nodeId: "5", ownership: { workflow_id: WF_A }, activeGraphId: WF_B, nodeClass: "KSampler",
            forFix: true, resolve: () => { called += 1; return { node: { type: "KSampler" } }; },
        });
        expect(result).toEqual({ status: "other_workflow", target: null });
        expect(called).toBe(0);
    });

    test("a matching workflow and class returns the target", () => {
        const target = { node: { type: "KSampler" } };
        expect(resolveOwnedTarget({
            nodeId: "5", ownership: { workflow_id: WF_A }, activeGraphId: WF_A, nodeClass: "KSampler",
            forFix: true, resolve: () => target,
        })).toEqual({ status: "ok", target });
    });

    test("a Fix target of another class is a class_mismatch even when ownership is unknown", () => {
        const result = resolveOwnedTarget({
            nodeId: "5", ownership: null, activeGraphId: WF_B, nodeClass: "KSampler",
            forFix: true, resolve: () => ({ node: { type: "SaveImage" } }),
        });
        expect(result).toEqual({ status: "class_mismatch", target: null });
    });

    test("a matching class applies as today when ownership is unknown", () => {
        const target = { node: { type: "KSampler" } };
        expect(resolveOwnedTarget({
            nodeId: "5", ownership: null, activeGraphId: undefined, nodeClass: "KSampler",
            forFix: true, resolve: () => target,
        }).status).toBe("ok");
    });

    test("Locate skips the class check on a group fallback but applies it otherwise", () => {
        const group = { node: { type: "workflow/Group" }, viaGroupFallback: true };
        expect(resolveOwnedTarget({
            nodeId: "5", ownership: null, activeGraphId: WF_B, nodeClass: "KSampler",
            forFix: false, resolve: () => group,
        }).status).toBe("ok");
        expect(resolveOwnedTarget({
            nodeId: "5", ownership: null, activeGraphId: WF_B, nodeClass: "KSampler",
            forFix: false, resolve: () => ({ node: { type: "SaveImage" } }),
        }).status).toBe("class_mismatch");
    });

    test("no node found stays not_found, and the call options reach the resolver", () => {
        const seen = [];
        const result = resolveOwnedTarget({
            nodeId: "5", ownership: null, activeGraphId: WF_B, nodeClass: "KSampler",
            forFix: false, allowGroupFallback: true, resolve: (id, options) => { seen.push([id, options]); return null; },
        });
        expect(result).toEqual({ status: "not_found", target: null });
        expect(seen).toEqual([["5", { forFix: false, allowGroupFallback: true }]]);
    });
});

describe("R88-T2 against the real resolver: two workflows share a node id", () => {
    test("the A error never resolves to B's node, and the A workflow does", async () => {
        const compat = await loadCompatibilityModule();
        const nodeA = { id: 5, type: "KSampler", widgets: [{ name: "steps", value: 20 }] };
        const nodeB = { id: 5, type: "SaveImage", widgets: [{ name: "steps", value: 30 }] };
        const graphA = graphWith(WF_A, [nodeA]);
        const graphB = graphWith(WF_B, [nodeB]);
        const resolve = (app) => (nodeId, options) => compat.resolveComfyNodeTarget(nodeId, app, options);
        const appB = { graph: graphB, rootGraph: graphB, rootGraphOrUndefined: graphB };
        const appA = { graph: graphA, rootGraph: graphA, rootGraphOrUndefined: graphA };
        const ownership = { workflow_id: WF_A, prompt_id: "p1" };

        const whileBActive = resolveOwnedTarget({
            nodeId: "5", ownership, activeGraphId: graphB.id, nodeClass: "KSampler", forFix: true, resolve: resolve(appB),
        });
        expect(whileBActive.status).toBe("other_workflow");
        expect(whileBActive.target).toBeNull();

        const whileAActive = resolveOwnedTarget({
            nodeId: "5", ownership, activeGraphId: graphA.id, nodeClass: "KSampler", forFix: true, resolve: resolve(appA),
        });
        expect(whileAActive.status).toBe("ok");
        expect(whileAActive.target.node).toBe(nodeA);
    });

    test("without ownership a same-id node of another class is still refused for Fix", async () => {
        const compat = await loadCompatibilityModule();
        const nodeB = { id: 5, type: "SaveImage", widgets: [] };
        const graphB = graphWith(WF_B, [nodeB]);
        const app = { graph: graphB, rootGraph: graphB, rootGraphOrUndefined: graphB };
        const result = resolveOwnedTarget({
            nodeId: "5", ownership: null, activeGraphId: graphB.id, nodeClass: "KSampler", forFix: true,
            resolve: (id, options) => compat.resolveComfyNodeTarget(id, app, options),
        });
        expect(result.status).toBe("class_mismatch");
    });

    test("a group fallback target is marked so Locate can skip the class check", async () => {
        const compat = await loadCompatibilityModule();
        const group = { id: 7, type: "workflow/Group", isGroupNode: () => true, widgets: [] };
        const graph = graphWith(WF_A, [group]);
        const app = { graph, rootGraph: graph, rootGraphOrUndefined: graph };
        const target = compat.resolveComfyNodeTarget("7:3", app, { allowGroupFallback: true });
        expect(target?.node).toBe(group);
        expect(target.viaGroupFallback).toBe(true);
        expect(compat.resolveComfyNodeTarget("7", app, {})?.viaGroupFallback).toBeUndefined();
    });
});

describe("R88 C-88-5: the class is compared only for the failing node itself", () => {
    const plain = { node_id: "5", node_class: "KSampler" };
    const substituted = {
        node_id: "1:2:3", node_class: "LeafNode", display_node: "1", real_node_id: "1:2:3",
        preferred_node_id: "1", subgraph_lineage: ["1", "1:2:3"],
    };

    test("a plain record compares its class for its own id only", () => {
        expect(hasNodeSubstitution(plain)).toBe(false);
        expect(checkableNodeClass(plain, "5")).toBe("KSampler");
        expect(checkableNodeClass(plain, 5)).toBe("KSampler");
        expect(checkableNodeClass(plain, "9")).toBeNull();
    });

    test("a substituted record never compares a class, for the host or the leaf", () => {
        expect(hasNodeSubstitution(substituted)).toBe(true);
        expect(checkableNodeClass(substituted, "1")).toBeNull();
        expect(checkableNodeClass(substituted, "1:2:3")).toBeNull();
    });

    test("each substitution signal alone is enough, and an equal preferred id is not one", () => {
        expect(hasNodeSubstitution({ ...plain, display_node: "7" })).toBe(true);
        expect(hasNodeSubstitution({ ...plain, preferred_node_id: "7" })).toBe(true);
        expect(hasNodeSubstitution({ ...plain, subgraph_lineage: ["1", "5"] })).toBe(true);
        expect(hasNodeSubstitution({ ...plain, preferred_node_id: "5", subgraph_lineage: ["5"] })).toBe(false);
        expect(hasNodeSubstitution({ ...plain, display_node: null, preferred_node_id: "", subgraph_lineage: [] })).toBe(false);
    });

    test("nothing to compare gives null", () => {
        expect(checkableNodeClass(null, "5")).toBeNull();
        expect(checkableNodeClass({ node_id: "5" }, "5")).toBeNull();
        expect(checkableNodeClass({ node_class: "KSampler" }, "5")).toBeNull();
    });

    test("end to end through the resolver: the visible host is located, a plain mismatch is still refused", () => {
        const host = { node: { type: "Subgraph" } };
        const located = resolveOwnedTarget({
            nodeId: "1", ownership: null, activeGraphId: WF_A,
            nodeClass: checkableNodeClass(substituted, "1"), forFix: false, resolve: () => host,
        });
        expect(located.status).toBe("ok");
        const refused = resolveOwnedTarget({
            nodeId: "5", ownership: null, activeGraphId: WF_A,
            nodeClass: checkableNodeClass(plain, "5"), forFix: false, resolve: () => ({ node: { type: "CLIPTextEncode" } }),
        });
        expect(refused.status).toBe("class_mismatch");
    });
});

describe("R88-T6 request copy", () => {
    test("stripOwnership returns a copy without the field and never mutates the stored record", () => {
        const stored = { last_error: "boom", [OWNERSHIP_FIELD]: { workflow_id: WF_A, prompt_id: "p1" }, node_context: { node_id: "5" } };
        const copy = stripOwnership(stored);
        expect(copy).not.toHaveProperty(OWNERSHIP_FIELD);
        expect(copy.last_error).toBe("boom");
        expect(stored[OWNERSHIP_FIELD].workflow_id).toBe(WF_A);
        const clean = { last_error: "boom" };
        expect(stripOwnership(clean)).toEqual(clean);
        expect(stripOwnership(null)).toEqual({});
    });

    test("the note is prepended as the first line of the key the backend reads, on a copy", () => {
        const note = "[Doctor: another workflow]";
        const withError = { error: "E1", last_error: "E2" };
        expect(withOtherWorkflowNote(withError, note).error).toBe(`${note}\nE1`);
        expect(withOtherWorkflowNote(withError, note).last_error).toBe("E2");
        const onlyLast = { last_error: "E2" };
        expect(withOtherWorkflowNote(onlyLast, note).last_error).toBe(`${note}\nE2`);
        expect(onlyLast.last_error).toBe("E2");
        expect(withOtherWorkflowNote({}, note).last_error).toBe(note);
        expect(withOtherWorkflowNote({ error: "" , last_error: "E3" }, note).last_error).toBe(`${note}\nE3`);
    });

    test("the note stays the first line of an error over 4000 characters (the backend keeps the head)", () => {
        const note = "[Doctor: another workflow]";
        const long = "x".repeat(6000);
        const copy = withOtherWorkflowNote({ last_error: long }, note);
        expect(copy.last_error.slice(0, 4000).startsWith(`${note}\n`)).toBe(true);
        expect(copy.last_error.length).toBe(note.length + 1 + 6000);
    });
});
