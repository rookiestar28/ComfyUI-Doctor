/**
 * Floating error-report panel rendering for the Doctor extension (the "latest diagnosis" section of `#doctor-sidebar`).
 *
 * The markup carries class names and attributes only (the stylesheet is web/doctor_theme.css): no inline style, no
 * emoji or arrow glyph. State is an attribute: `aria-expanded` on the disclosure, `hidden` on the traceback and on the
 * Locate notice. Every dynamic value goes through `escapeHtml`.
 */

import { checkableNodeClass } from "./utils/workflow_ownership.js";
import { suggestionText } from "./utils/doctor_suggestion.js";
import { iconSvg } from "./utils/doctor_icons.js";

const DEFAULT_TEXT = {
    unknown_error: "Unknown Error",
    truncated: "... truncated ...",
    lines_omitted: "{0} lines omitted",
};

function getText(options, key) {
    const getUIText = options?.getUIText;
    if (typeof getUIText === "function") {
        return getUIText(key);
    }
    return DEFAULT_TEXT[key] || key;
}

export function extractErrorInfo(data = {}, options = {}) {
    const result = {
        errorSummary: null,
        fullError: null,
        suggestion: null,
        hasLongError: false,
    };

    if (data.suggestion) {
        // IMPORTANT: the whole suggestion, through the one shared helper (it only strips the backend's prefix). The earlier code kept
        // the last ". "-delimited fragment and appended a full stop: it dropped the first sentences and doubled the stop of a
        // Chinese one ("...程式。."). Do not bring a sentence split back here.
        result.suggestion = suggestionText(data.suggestion) || null;
    }

    if (data.last_error) {
        const fullError = data.last_error.trim();
        result.fullError = fullError;
        const lines = fullError.split("\n");

        if (fullError.includes("Failed to validate prompt")) {
            const nodeErrorLine = lines.find((line) => line.trim().startsWith("* "));
            const detailLine = lines.find((line) => line.trim().startsWith("- "));

            if (nodeErrorLine && detailLine) {
                result.errorSummary = `${nodeErrorLine.trim()}\n${detailLine.trim()}`;
            } else if (nodeErrorLine) {
                result.errorSummary = nodeErrorLine.trim();
            } else {
                const errorCount = (fullError.match(/Failed to validate prompt for output/g) || []).length;
                result.errorSummary = `Validation failed for ${errorCount} output(s)`;
            }

            result.hasLongError = fullError.length > 500;
        } else if (lines.length > 0) {
            let errorLine = null;

            for (let i = lines.length - 1; i >= 0; i--) {
                const line = lines[i].trim();
                if (/^[A-Z][a-zA-Z0-9]*(?:Error|Exception|Warning|Interrupt):/.test(line)) {
                    errorLine = line;
                    break;
                }
            }

            if (!errorLine) {
                for (let i = lines.length - 1; i >= 0; i--) {
                    const line = lines[i].trim();
                    if (line && !line.startsWith("Prompt executed") && !line.startsWith("+-")) {
                        errorLine = line;
                        break;
                    }
                }
            }

            result.errorSummary = errorLine || lines[lines.length - 1];
            result.hasLongError = fullError.length > 500;
        }
    }

    if (!result.errorSummary) {
        result.errorSummary = getText(options, "unknown_error");
    }

    return result;
}

export function truncateError(text, options = {}, maxLength = 500) {
    if (text.length <= maxLength) {
        return { truncated: text, isTruncated: false };
    }

    const lines = text.split("\n");

    if (lines.length <= 10) {
        const halfLength = Math.floor(maxLength / 2);
        return {
            truncated: `${text.substring(0, halfLength)}\n\n${getText(options, "truncated")}\n\n${text.substring(text.length - halfLength)}`,
            isTruncated: true,
        };
    }

    const firstLines = lines.slice(0, 3).join("\n");
    const lastLines = lines.slice(-3).join("\n");
    const omittedCount = lines.length - 6;

    return {
        truncated: `${firstLines}\n\n... (${getText(options, "lines_omitted").replace("{0}", omittedCount)}) ...\n\n${lastLines}`,
        isTruncated: true,
    };
}

function titleCase(word) {
    const text = String(word);
    return text ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

/** The localized category, or the capitalized raw value when the language table has no key for it. */
function categoryLabel(category, getUIText) {
    const text = getUIText(`category_${category}`);
    return typeof text === "string" && text && !text.startsWith("[Missing:") ? text : titleCase(category);
}

/** The local wall-clock time of a timestamp, or "" when it is missing or not a date. */
function clockText(value) {
    if (value === null || value === undefined || value === "") return "";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "" : date.toLocaleTimeString();
}

export function updateRightErrorPanel({
    container,
    data,
    lastErrorData,
    getUIText,
    escapeHtml,
    hasNodeId,
    getPreferredNodeId,
    locateNodeOnCanvas,
}) {
    if (!container) return;

    const currentData = data || lastErrorData;
    if (!currentData) return;

    const textOptions = { getUIText };
    const { errorSummary, fullError, suggestion, hasLongError } = extractErrorInfo(currentData, textOptions);
    const text = (key) => escapeHtml(getUIText(key));

    let preferredNodeId = null;
    let nodeName = "";
    const hasNode = hasNodeId(currentData.node_context);
    if (hasNode) {
        preferredNodeId = getPreferredNodeId(currentData.node_context);
        nodeName = String(currentData.node_context.node_name || "Unknown");
    }
    const category = typeof currentData.category === "string" && currentData.category
        ? categoryLabel(currentData.category, getUIText)
        : "";
    const meta = [hasNode ? `${getUIText("node_label")} #${preferredNodeId}` : "", clockText(currentData.timestamp), category]
        .filter(Boolean)
        .join(" \u00B7 ");

    // Title row: the section title and the error chip.
    let html = `<div class="doctor-panel__head"><h3 class="doctor-panel__heading">${text("latest_diagnosis_title")}</h3>`
        + `<span class="doctor-chip doctor-chip--error doctor-panel__chip">${text("error_label")}</span></div>`;

    // The failing node and its meta line (node, time, category).
    if (hasNode || meta) {
        html += `<div class="doctor-panel__target">`
            + (hasNode ? `<span class="doctor-panel__node">${escapeHtml(nodeName)}</span>` : "")
            + (meta ? `<span class="doctor-panel__node-meta">${escapeHtml(meta)}</span>` : "")
            + `</div>`;
    }

    // The error summary, as text (a validation failure keeps its two lines: the well keeps line breaks).
    html += `<div class="doctor-panel__well">${escapeHtml(errorSummary)}</div>`;

    if (suggestion) {
        html += `<div class="doctor-nested doctor-panel__suggestion">${iconSvg("lightbulb", { size: 14 })}`
            + `<span class="doctor-panel__suggestion-label">${text("suggestion_label")}</span>`
            + `<p class="doctor-panel__suggestion-text">${escapeHtml(suggestion)}</p></div>`;
    }

    if (hasLongError && fullError) {
        const { isTruncated } = truncateError(fullError, textOptions);
        const label = isTruncated ? "show_full_error" : "show_error_details";
        // `hidden` is the collapsed state; the <pre> holds one text node (fullError is trimmed, so the parser has no leading newline to drop).
        html += `<button type="button" class="doctor-panel__disclosure" aria-expanded="false" aria-controls="doctor-panel-traceback">`
            + `${iconSvg("chevronRight", { size: 12 })}<span>${text(label)}</span></button>`
            + `<pre class="doctor-panel__traceback" id="doctor-panel-traceback" hidden>${escapeHtml(fullError)}</pre>`;
    }

    if (hasNode) {
        // The attribute set of this button is pinned (sidebar.spec.js, "inert node target": exactly class, data-node and id, the node id is
        // set as data later and never interpolated here), so it carries no `type` attribute. It sits in no form, so the default is harmless.
        html += `<div class="doctor-btn-row doctor-btn-row--end">`
            + `<button class="doctor-btn doctor-panel__locate" id="doctor-locate-btn">`
            + `${iconSvg("locate", { size: 16 })}<span>${text("locate_node_btn")}</span></button></div>`
            + `<div id="doctor-locate-notice" class="doctor-panel__notice" role="status" hidden></div>`;
    }

    container.innerHTML = html;

    const disclosure = container.querySelector(".doctor-panel__disclosure");
    const traceback = container.querySelector(".doctor-panel__traceback");
    if (disclosure && traceback) {
        disclosure.onclick = () => {
            const open = disclosure.getAttribute("aria-expanded") !== "true";
            disclosure.setAttribute("aria-expanded", String(open));
            traceback.hidden = !open;
        };
    }

    const btn = container.querySelector("#doctor-locate-btn");
    if (btn) {
        // CRITICAL: text escaping leaves quotes intact; interpolate no node ID into HTML attributes.
        // DOM assignment preserves opaque identity without creating attacker-controlled handlers.
        btn.dataset.node = String(preferredNodeId);
        // R88: Locate acts on the workflow the error came from. A refusal is shown as text (never as
        // markup) because the open workflow is not the one whose node ids this error carries.
        const notice = container.querySelector("#doctor-locate-notice");
        const ownership = currentData.workflow_ownership || null;
        // `node_class` only: node_name can be a display title for polled records. The class is compared
        // per target id and only for the failing node itself (C-88-5), so it is decided at click time.
        const nodeContext = currentData.node_context || null;
        btn.onclick = () => {
            const nodeId = btn.getAttribute("data-node");
            if (notice) {
                notice.textContent = "";
                notice.hidden = true;
            }
            locateNodeOnCanvas(nodeId, {
                ownership,
                nodeClass: checkableNodeClass(nodeContext, nodeId),
                onRefused: (status) => {
                    if (!notice) return;
                    notice.textContent = getUIText(status === "other_workflow"
                        ? "locate_error_other_workflow"
                        : "locate_error_class_mismatch");
                    notice.hidden = false;
                },
            });
        };
    }
}
