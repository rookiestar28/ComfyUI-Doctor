import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as acorn from 'acorn';

/**
 * Allow-list of every `${...}` interpolation in web/utils/doctor_chat_markup.js.
 *
 * The builders return HTML that the renderers write with `innerHTML`, so a data value placed in a template without
 * `escapeHtml` is an XSS sink. This test parses the file and accepts an interpolation only when it is provably
 * safe: a call to `escapeHtml(...)` or `iconSvg(...)` (a fixed table), a literal, a ternary whose branches are
 * safe, a nested template that is itself checked, a `.map(...).join('')` of checked templates, or a name that is
 * declared with `const` in the file and whose every initializer is safe. A function parameter used bare is not
 * safe, which is the point: an unescaped addition fails here before it fails in a browser.
 */
const SOURCE_PATH = new URL('../../web/utils/doctor_chat_markup.js', import.meta.url);
const SAFE_CALLS = new Set(['escapeHtml', 'iconSvg']);

function parse(source) {
    return acorn.parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
}

function walk(node, visit) {
    if (!node || typeof node.type !== 'string') return;
    visit(node);
    for (const value of Object.values(node)) {
        if (Array.isArray(value)) value.forEach((child) => walk(child, visit));
        else if (value && typeof value === 'object') walk(value, visit);
    }
}

export function findUnsafeInterpolations(source, extraSafeCalls = []) {
    const safeCalls = new Set([...SAFE_CALLS, ...extraSafeCalls]);
    const ast = parse(source);
    const declarations = new Map();
    const templates = [];
    walk(ast, (node) => {
        if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' && node.init) {
            declarations.set(node.id.name, [...(declarations.get(node.id.name) || []), node.init]);
        }
        if (node.type === 'TemplateLiteral') templates.push(node);
    });

    const safe = (node, seen = new Set()) => {
        switch (node.type) {
            case 'Literal': return true;
            case 'TemplateLiteral': return node.expressions.every((expression) => safe(expression, seen));
            case 'ConditionalExpression': return safe(node.consequent, seen) && safe(node.alternate, seen);
            case 'BinaryExpression': return node.operator === '+' && safe(node.left, seen) && safe(node.right, seen);
            case 'CallExpression':
                if (node.callee.type === 'Identifier') return safeCalls.has(node.callee.name);
                // `<list>.map(<templates checked on their own>).join('')`
                return node.callee.type === 'MemberExpression' && node.callee.property.name === 'join'
                    && node.arguments.length === 1 && node.arguments[0].type === 'Literal' && node.arguments[0].value === ''
                    && node.callee.object.type === 'CallExpression' && node.callee.object.callee.type === 'MemberExpression'
                    && node.callee.object.callee.property.name === 'map';
            case 'Identifier': {
                if (seen.has(node.name)) return false;
                const inits = declarations.get(node.name);
                if (!inits) return false; // a parameter or an outer name: not provable
                return inits.every((init) => safe(init, new Set([...seen, node.name])));
            }
            default: return false;
        }
    };

    const unsafe = [];
    for (const template of templates) {
        for (const expression of template.expressions) {
            if (!safe(expression)) unsafe.push(`${source.slice(expression.start, expression.end)} (offset ${expression.start})`);
        }
    }
    return { unsafe, templateCount: templates.length, interpolationCount: templates.reduce((sum, t) => sum + t.expressions.length, 0) };
}

describe('doctor_chat_markup.js interpolations', () => {
    const source = readFileSync(SOURCE_PATH, 'utf8');

    it('has only provably safe interpolations', () => {
        const result = findUnsafeInterpolations(source);
        expect(result.interpolationCount).toBeGreaterThan(20); // the check really looked at the templates
        expect(result.unsafe).toEqual([]);
    });

    it('catches an unescaped data value, a bare parameter and an unescaped attribute', () => {
        const mutations = [
            [/\$\{escapeHtml\(title\)\}/, '${title}'],
            [/\$\{escapeHtml\(fullError\)\}/, '${record.last_error}'],
            [/data-node="\$\{escapeHtml\(nodeId\)\}"/, 'data-node="${nodeId}"'],
            [/id="\$\{escapeHtml\(id\)\}"/, 'id="${id}"'],
            [/\$\{escapeHtml\(provider\.value\)\}/, '${provider.value}'],
        ];
        for (const [pattern, replacement] of mutations) {
            expect(pattern.test(source), `mutation anchor ${pattern}`).toBe(true);
            const mutated = source.replace(pattern, replacement);
            expect(findUnsafeInterpolations(mutated).unsafe.length, String(pattern)).toBeGreaterThan(0);
        }
    });

    it('keeps the hand-written templates of the fallback renderer file safe too', () => {
        // chat_tab.js builds the composer by hand; the builder functions it calls return escaped markup.
        const tab = readFileSync(new URL('../../web/tabs/chat_tab.js', import.meta.url), 'utf8');
        const result = findUnsafeInterpolations(tab, ['emptyStateInnerHtml']);
        expect(result.interpolationCount).toBeGreaterThan(3);
        expect(result.unsafe).toEqual([]);
    });

    it('writes nothing to the DOM itself', () => {
        expect(source).not.toMatch(/\.innerHTML\s*=|insertAdjacentHTML|document\.write|outerHTML\s*=/);
    });
});
