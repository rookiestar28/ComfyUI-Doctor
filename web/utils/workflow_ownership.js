/**
 * Which workflow an error belongs to, and whether Locate and Fix may act on the open one.
 *
 * Pure module: no host import and no DOM, so the unit suite can load it.
 *
 * IMPORTANT (R88): an error's node id is meaningful only inside the workflow that raised it. Resolving it
 * against whichever workflow is open when the user clicks selects another workflow's node that happens
 * to share the id, and Fix then writes that workflow's widget while the failed workflow keeps its
 * value. So the ownership check runs BEFORE any id walk and compares against the workflow open at click
 * time, and an error from the open workflow is never refused. When ownership is unknown (Desktop 1.43,
 * older cores, errors synthesized from validation or the log) only the node-class check applies.
 *
 * The ownership record is kept out of everything that leaves the machine: it lives in the top-level
 * `workflow_ownership` field of the stored record, never in `node_context` (which is sanitized into the
 * LLM prompt), and `stripOwnership` removes it from every request copy.
 */

export const OWNERSHIP_FIELD = 'workflow_ownership';
export const PROMPT_WORKFLOW_MAP_LIMIT = 32;
const MAX_ID_LENGTH = 256;

function knownId(value) {
    return typeof value === 'string' && value.length > 0 && value.length <= MAX_ID_LENGTH ? value : null;
}

/** Bounded map from prompt id to workflow id; the oldest prompt is dropped first. */
export function createPromptWorkflowMap(limit = PROMPT_WORKFLOW_MAP_LIMIT) {
    const entries = new Map();
    return {
        remember(promptId, workflowId) {
            const prompt = knownId(promptId);
            const workflow = knownId(workflowId);
            if (!prompt || !workflow) return;
            entries.delete(prompt);
            entries.set(prompt, workflow);
            while (entries.size > limit) {
                entries.delete(entries.keys().next().value);
            }
        },
        lookup(promptId) {
            const prompt = knownId(promptId);
            return prompt ? (entries.get(prompt) ?? null) : null;
        },
        get size() {
            return entries.size;
        },
    };
}

/**
 * Learn from a prompt-scoped WebSocket event and return the ownership it implies.
 * The event's own `workflow_id` wins; otherwise the map answers by `prompt_id`.
 * @returns {{workflow_id: string, prompt_id: string|null}|null}
 */
export function ownershipFromDetail(detail, map) {
    if (!detail || typeof detail !== 'object') return null;
    const promptId = knownId(detail.prompt_id);
    const ownWorkflowId = knownId(detail.workflow_id);
    if (promptId && ownWorkflowId) map?.remember(promptId, ownWorkflowId);
    const workflowId = ownWorkflowId || (promptId ? map?.lookup(promptId) : null);
    return workflowId ? { workflow_id: workflowId, prompt_id: promptId } : null;
}

/** 'other_workflow' only when both ids are known and differ; unknown never refuses. */
export function evaluateOwnership(ownership, activeGraphId) {
    const owner = knownId(ownership?.workflow_id);
    const active = knownId(activeGraphId);
    return owner && active && owner !== active ? 'other_workflow' : 'ok';
}

/** 'class_mismatch' only when both classes are non-empty strings that differ. */
export function evaluateNodeClass(expectedClass, nodeType) {
    const expected = knownId(expectedClass);
    const actual = knownId(nodeType);
    return expected && actual && expected !== actual ? 'class_mismatch' : 'ok';
}

/**
 * Resolve an error's node for Locate or Fix through an injected resolver.
 *
 * Order matters: the workflow check comes first so a refused target never enters the id walk, and the
 * class check applies to Fix always and to Locate except when the resolver fell back to a group node
 * (a group's type legitimately differs from the failing class).
 *
 * @returns {{status: 'ok'|'other_workflow'|'class_mismatch'|'not_found', target: object|null}}
 */
export function resolveOwnedTarget({
    nodeId, ownership, activeGraphId, nodeClass, forFix = false, allowGroupFallback = false, resolve,
}) {
    if (evaluateOwnership(ownership, activeGraphId) === 'other_workflow') {
        return { status: 'other_workflow', target: null };
    }
    const target = resolve(nodeId, { forFix, allowGroupFallback });
    if (!target?.node) return { status: 'not_found', target: null };
    if ((forFix || !target.viaGroupFallback) && evaluateNodeClass(nodeClass, target.node.type) === 'class_mismatch') {
        return { status: 'class_mismatch', target: null };
    }
    return { status: 'ok', target };
}

/** A copy of the record without the ownership field; the stored record is never changed. */
export function stripOwnership(record) {
    if (!record || typeof record !== 'object') return {};
    if (!(OWNERSHIP_FIELD in record)) return record;
    const { [OWNERSHIP_FIELD]: _removed, ...rest } = record;
    return rest;
}

/**
 * Prepend one line to the error text the backend reads (`error` when it is a non-empty string, else
 * `last_error`), on a copy. The backend keeps only the first 4000 characters, so the note goes first.
 */
export function withOtherWorkflowNote(context, note) {
    const base = context && typeof context === 'object' ? context : {};
    const key = typeof base.error === 'string' && base.error.length > 0 ? 'error' : 'last_error';
    const current = typeof base[key] === 'string' && base[key].length > 0 ? `\n${base[key]}` : '';
    return { ...base, [key]: `${note}${current}` };
}

/**
 * True when the record points at a node other than the one that failed: a visible subgraph host shown
 * in place of the failing leaf (`display_node`, a different `preferred_node_id`, or a lineage of more
 * than one id).
 */
export function hasNodeSubstitution(nodeContext) {
    const context = nodeContext && typeof nodeContext === 'object' ? nodeContext : {};
    const nodeId = context.node_id === null || context.node_id === undefined ? '' : String(context.node_id);
    const preferred = context.preferred_node_id;
    const preferredDiffers = preferred !== null && preferred !== undefined && preferred !== ''
        && String(preferred) !== nodeId;
    const display = context.display_node;
    const hasDisplay = display !== null && display !== undefined && display !== '';
    const lineage = Array.isArray(context.subgraph_lineage) ? context.subgraph_lineage.length : 0;
    return hasDisplay || preferredDiffers || lineage > 1;
}

/**
 * The class to compare for a target id, or null when no comparison is valid.
 *
 * IMPORTANT (C-88-5): `node_class` is the class of the node that FAILED. When the record points at a
 * substituted node (a visible subgraph host shown instead of the failing leaf), that node's type
 * legitimately differs, so comparing it refuses a correct Locate or Fix. The class is therefore compared
 * only for the failing node's own id in a record without substitution. Tempting wrong change: comparing
 * the class for every id the record carries; that is what refused every visible-host Locate.
 */
export function checkableNodeClass(nodeContext, targetId) {
    const context = nodeContext && typeof nodeContext === 'object' ? nodeContext : {};
    const nodeClass = knownId(context.node_class);
    const failingId = context.node_id;
    if (!nodeClass || failingId === null || failingId === undefined || failingId === '') return null;
    if (hasNodeSubstitution(context)) return null;
    return String(targetId) === String(failingId) ? nodeClass : null;
}

/**
 * What a chat reply is written for, captured when the question is sent: the error's workflow, the
 * failing node's class and the one id the class may be compared for (C-88-5: the failing node's own id,
 * and none when the record points at a substituted node). A fix naming that id gets the class check; a
 * fix naming any other node cannot (the model may legitimately fix an upstream node).
 * Returns null when the record carries nothing to check.
 */
export function fixContextFromRecord(record) {
    if (!record || typeof record !== 'object') return null;
    const ownership = record[OWNERSHIP_FIELD] ? { ...record[OWNERSHIP_FIELD] } : null;
    const context = record.node_context && typeof record.node_context === 'object' ? record.node_context : {};
    // Only `node_class`: `node_name` can be a display title for records that did not come from an event.
    const nodeClass = knownId(context.node_class);
    const failingId = context.node_id;
    const hasFailingId = failingId !== null && failingId !== undefined && failingId !== '';
    const nodeIds = hasFailingId && !hasNodeSubstitution(context) ? [String(failingId)] : [];
    return ownership || nodeClass ? { ownership, nodeClass, nodeIds } : null;
}

/**
 * Keep a previous record's ownership on a refreshed record of the same error. A value the new record
 * already has is never overwritten, and a different error never inherits one.
 */
export function carryOwnership(next, previous, matches) {
    if (!next || next[OWNERSHIP_FIELD] || !previous?.[OWNERSHIP_FIELD]) return next;
    return matches(next, previous) ? { ...next, [OWNERSHIP_FIELD]: previous[OWNERSHIP_FIELD] } : next;
}
