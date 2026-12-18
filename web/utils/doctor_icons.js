/**
 * Inline stroke icons for the Doctor surfaces (F20).
 *
 * One 24-unit stroke icon per name, drawn from the approved design boards; stroke width, colour and fill come
 * from `.doctor-icon` in web/doctor_theme.css (`currentColor`), so the markup carries no style of its own and
 * an icon follows its button's text colour in both themes. This replaces emoji glyphs in labels, whose shapes
 * depend on the host's fonts.
 *
 * Side-effect free at import time. `iconSvg` only ever looks a name up in the fixed table below, and the only
 * caller-supplied text it writes (a label, an extra class) is escaped, so the result is safe to assign with
 * innerHTML next to other trusted markup.
 */

const PATHS = Object.freeze(Object.assign(Object.create(null), {
    bolt: '<path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z"/>',
    chat: '<path d="M4 5h16v11H8l-4 4V5Z"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    chevronDown: '<path d="m6 9 6 6 6-6"/>',
    chevronRight: '<path d="m10 6 6 6-6 6"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/>',
    externalLink: '<path d="M14 5h5v5M19 5l-8 8M11 7H7a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-4"/>',
    eyeOff: '<path d="M3 3l18 18M10.6 5.6A9.5 9.5 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-3 3.8M6.2 7.2A16.5 16.5 0 0 0 2.5 12s3.5 6.5 9.5 6.5a9 9 0 0 0 4.3-1.1"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8v.01"/>',
    lightbulb: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.4 1 1.1 1 1.8V16h5v-.3c0-.7.4-1.4 1-1.8A6 6 0 0 0 12 3Z"/>',
    locate: '<circle cx="12" cy="12" r="7"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>',
    locateTarget: '<circle cx="12" cy="12" r="7"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/><circle cx="12" cy="12" r="1.5"/>',
    lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
    minusCircle: '<circle cx="12" cy="12" r="8"/><path d="M8.5 12h7"/>',
    refresh: '<path d="M20 11a8 8 0 0 0-14.9-3M4 4v4h4M4 13a8 8 0 0 0 14.9 3M20 20v-4h-4"/>',
    regenerate: '<path d="M20 11a8 8 0 0 0-14.9-3M4 4v4h4"/>',
    sparkle: '<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8L12 3ZM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15Z"/>',
    sparkleSingle: '<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8L12 3Z"/>',
    stethoscope: '<path d="M6 3v6a6 6 0 0 0 12 0V3M6 3H4M18 3h2M12 15v2a4 4 0 0 0 8 0v-1"/><circle cx="20" cy="14" r="2"/>',
    stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
    trash: '<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>',
    warning: '<path d="M12 4 2.5 20h19L12 4ZM12 10v4M12 17.5v.01"/>',
}));

export const ICON_NAMES = Object.freeze(Object.keys(PATHS));

const escapeAttribute = (value) => String(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

/**
 * Markup for one icon, or '' for an unknown name.
 * `label` makes it an image with an accessible name; without it the icon is decorative (`aria-hidden`).
 * `size` (a positive number of pixels) overrides the stylesheet's 18 px; `className` adds a class.
 */
export function iconSvg(name, { label = '', size = null, className = '' } = {}) {
    if (typeof name !== 'string' || !Object.hasOwn(PATHS, name)) return '';
    const classes = className ? `doctor-icon ${escapeAttribute(className)}` : 'doctor-icon';
    const dimension = Number.isFinite(size) && size > 0 ? ` width="${Number(size)}" height="${Number(size)}"` : '';
    const accessibility = label ? ` role="img" aria-label="${escapeAttribute(label)}"` : ' aria-hidden="true"';
    return `<svg class="${classes}"${dimension} viewBox="0 0 24 24"${accessibility}>${PATHS[name]}</svg>`;
}
