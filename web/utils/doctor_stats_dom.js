/**
 * The wire step of the statistics rows that are drawn from a builder string (F23).
 *
 * A builder string (web/utils/doctor_stats_markup.js) is set as the inner HTML of a wrapper element, so after every set
 * three things have to be redone by the renderer: the bar geometry, the delegated action, and the keyboard focus. They
 * are shared here so that the island and the vanilla fallback cannot differ.
 *
 * IMPORTANT (focus): the string of a row can change while a control inside it has keyboard focus (the last-updated
 * time sits in the header string, so every refetch re-creates the refresh button; a locale change re-creates the reset
 * button). Setting the inner HTML destroys the focused node and the browser then focuses nothing. `captureFocusAction`
 * must be read BEFORE the set, and only when the string is about to change; `restoreFocusAction` runs after it. The
 * action name is compared against the fixed action table of the caller, never concatenated into a selector, and a
 * set that did not start with focus inside the wrapper never moves focus.
 */

/** The `data-action` of the control that has focus inside `wrapper`, or '' (focus elsewhere, or nowhere). */
export function captureFocusAction(wrapper) {
    if (!wrapper || !wrapper.ownerDocument) return '';
    const active = wrapper.ownerDocument.activeElement;
    if (!active || !wrapper.contains(active)) return '';
    const control = active.closest('[data-action]');
    return control && wrapper.contains(control) ? String(control.dataset.action || '') : '';
}

/** Focus the control with the given action inside `wrapper` (idempotent; nothing to do for ''). */
export function restoreFocusAction(wrapper, action) {
    if (!wrapper || !action) return false;
    for (const control of wrapper.querySelectorAll('[data-action]')) {
        if (control.dataset.action === action) {
            control.focus({ preventScroll: true });
            return true;
        }
    }
    return false;
}

/** Copy every validated `data-value` into the one custom property that the stylesheet reads for bar geometry. */
export function applyDoctorValues(root) {
    if (!root) return;
    for (const element of root.querySelectorAll('[data-value]')) {
        const number = Number(element.dataset.value);
        element.style.setProperty('--doctor-value', Number.isFinite(number) ? String(number) : '0');
    }
}

/** Busy state for the controls of a row: `aria-disabled` (not `disabled`, which would drop keyboard focus). */
export function setBusy(root, actions, busy) {
    if (!root) return;
    for (const control of root.querySelectorAll('[data-action]')) {
        if (!actions.includes(control.dataset.action)) continue;
        if (busy) control.setAttribute('aria-disabled', 'true');
        else control.removeAttribute('aria-disabled');
    }
}

/**
 * Vanilla mount: replace the element `target` by the element built from `markup` (a builder string whose root has the
 * same id), keeping focus on the control that had it. Returns the new element. The caller checks that the string
 * changed before calling, so a refetch with identical data never re-creates the row.
 */
export function replaceBlock(target, markup) {
    const template = target.ownerDocument.createElement('template');
    template.innerHTML = markup;
    const fresh = template.content.firstElementChild;
    if (!fresh) return target;
    const action = captureFocusAction(target);
    target.replaceWith(fresh);
    applyDoctorValues(fresh);
    restoreFocusAction(fresh, action);
    return fresh;
}
