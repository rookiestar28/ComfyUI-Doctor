import { describe, expect, it } from 'vitest';
import { ICON_NAMES, iconSvg } from '../../web/utils/doctor_icons.js';

const EXPECTED = [
    'bolt', 'check', 'chat', 'chevronDown', 'chevronRight', 'close', 'copy', 'externalLink', 'eyeOff', 'info', 'lightbulb',
    'locate', 'locateTarget', 'lock', 'minusCircle', 'refresh', 'regenerate', 'sparkle', 'sparkleSingle', 'stethoscope',
    'stop', 'trash', 'warning',
];

describe('doctor icons', () => {
    it('provides exactly the approved icon set', () => {
        expect([...ICON_NAMES].sort()).toEqual([...EXPECTED].sort());
    });

    it('renders every icon as a 24 unit stroke icon that takes its colour from the text', () => {
        for (const name of ICON_NAMES) {
            const svg = iconSvg(name);
            expect(svg.startsWith('<svg ')).toBe(true);
            expect(svg).toContain('viewBox="0 0 24 24"');
            expect(svg).toContain('class="doctor-icon"');
            expect(svg).toContain('aria-hidden="true"');
            expect(svg.endsWith('</svg>')).toBe(true);
            // Stroke width, colour and fill come from the stylesheet (currentColor), never from the markup.
            expect(svg).not.toMatch(/#[0-9a-f]{3,8}\b|rgb|stroke=|fill=|style=/i);
        }
    });

    it('labels an icon only when asked, and escapes the label', () => {
        const svg = iconSvg('close', { label: 'Close "panel" <now> & here' });
        expect(svg).toContain('role="img"');
        expect(svg).toContain('aria-label="Close &quot;panel&quot; &lt;now&gt; &amp; here"');
        expect(svg).not.toContain('aria-hidden');
        expect(svg).not.toContain('<now>');
    });

    it('allows a size override and an extra class, escaped', () => {
        const svg = iconSvg('refresh', { size: 14, className: 'x" onload="y' });
        expect(svg).toContain('width="14" height="14"');
        expect(svg).toContain('class="doctor-icon x&quot; onload=&quot;y"');
        expect(iconSvg('refresh', { size: 'big' })).not.toContain('width="big"');
    });

    it('returns an empty string for an unknown name and never throws', () => {
        for (const name of ['nope', '', null, undefined, 3, '__proto__', 'constructor', 'toString']) {
            expect(iconSvg(name)).toBe('');
        }
    });
});
