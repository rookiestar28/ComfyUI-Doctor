import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as acorn from 'acorn';

/**
 * Allow-list of every `${...}` interpolation that builds HTML for the statistics tab.
 *
 * The builders in web/utils/doctor_stats_markup.js return HTML that the renderers write with `innerHTML`, and the
 * fallback renderer (web/tabs/stats_tab.js and the two statistics methods of web/doctor_ui.js) still hand-writes some
 * templates. A data value placed in a plain template without `escapeHtml` is an XSS sink, so this test parses the
 * sources and accepts an interpolation only when it is provably safe: a call to `escapeHtml(...)`, `iconSvg(...)` or one
 * of the named builders, a literal, a ternary or `+` of safe parts, a nested template that is itself checked, a
 * `.map(...).join('')` of checked templates, or a name declared with `const` whose every initializer is safe. A function
 * parameter used bare is not safe, which is the point. Tagged templates (the island's `html` templates) escape by
 * construction and are not HTML strings: they are not checked here. Same method as doctor_chat_markup_interpolation.test.js
 * (that file is pinned and not edited, so the checker is repeated here).
 */
const BUILDER_PATH = new URL('../../web/utils/doctor_stats_markup.js', import.meta.url);
const TAB_PATH = new URL('../../web/tabs/stats_tab.js', import.meta.url);
const UI_PATH = new URL('../../web/doctor_ui.js', import.meta.url);
const SAFE_CALLS = ['escapeHtml', 'iconSvg', 'statsHeaderHtml', 'statsTilesHtml', 'resolutionHtml', 'patternsHtml', 'categoriesHtml', 'resetRowHtml'];

function walk(node, visit, parent = null) {
    if (!node || typeof node.type !== 'string') return;
    visit(node, parent);
    for (const value of Object.values(node)) {
        if (Array.isArray(value)) value.forEach((child) => walk(child, visit, node));
        else if (value && typeof value === 'object') walk(value, visit, node);
    }
}

export function findUnsafeInterpolations(source, extraSafeCalls = []) {
    const safeCalls = new Set([...SAFE_CALLS, ...extraSafeCalls]);
    const ast = acorn.parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
    const declarations = new Map();
    const templates = [];
    walk(ast, (node, parent) => {
        if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' && node.init) {
            declarations.set(node.id.name, [...(declarations.get(node.id.name) || []), node.init]);
        }
        if (node.type === 'TemplateLiteral' && !(parent && parent.type === 'TaggedTemplateExpression')) templates.push(node);
    });

    const safe = (node, seen = new Set()) => {
        switch (node.type) {
            case 'Literal': return true;
            case 'TemplateLiteral': return node.expressions.every((expression) => safe(expression, seen));
            case 'ConditionalExpression': return safe(node.consequent, seen) && safe(node.alternate, seen);
            case 'BinaryExpression': return node.operator === '+' && safe(node.left, seen) && safe(node.right, seen);
            case 'CallExpression':
                if (node.callee.type === 'Identifier') return safeCalls.has(node.callee.name);
                return node.callee.type === 'MemberExpression' && node.callee.property.name === 'join'
                    && node.arguments.length === 1 && node.arguments[0].type === 'Literal' && node.arguments[0].value === ''
                    && node.callee.object.type === 'CallExpression' && node.callee.object.callee.type === 'MemberExpression'
                    && node.callee.object.callee.property.name === 'map';
            case 'Identifier': {
                if (seen.has(node.name)) return false;
                const inits = declarations.get(node.name);
                if (!inits) return false;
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

/** The body of the method that starts at `signature` (brace matched), wrapped as a function so it parses on its own. */
function methodSource(source, signature) {
    const start = source.indexOf(signature);
    expect(start, signature).toBeGreaterThan(-1);
    let depth = 0;
    for (let index = source.indexOf('{', start); index < source.length; index += 1) {
        if (source[index] === '{') depth += 1;
        else if (source[index] === '}') {
            depth -= 1;
            if (depth === 0) return `async function wrapped() ${source.slice(source.indexOf('{', start), index + 1)}`;
        }
    }
    throw new Error(`unterminated: ${signature}`);
}

describe('doctor_stats_markup.js interpolations', () => {
    const source = readFileSync(BUILDER_PATH, 'utf8');

    it('has only provably safe interpolations', () => {
        const result = findUnsafeInterpolations(source);
        expect(result.interpolationCount).toBeGreaterThan(20);
        expect(result.unsafe).toEqual([]);
    });

    it('catches an unescaped data value, a bare parameter and an unescaped attribute', () => {
        const mutations = [
            [/\$\{escapeHtml\(title\)\}/, '${title}'],
            [/\$\{escapeHtml\(refreshLabel\)\}/, '${refreshLabel}'],
            [/id="\$\{escapeHtml\(tile\.id\)\}"/, 'id="${tile.id}"'],
            [/\$\{escapeHtml\(row\.name\)\}/, '${row.name}'],
        ];
        for (const [pattern, replacement] of mutations) {
            expect(pattern.test(source), `mutation anchor ${pattern}`).toBe(true);
            expect(findUnsafeInterpolations(source.replace(pattern, replacement)).unsafe.length, String(pattern)).toBeGreaterThan(0);
        }
    });

    it('writes nothing to the DOM itself and carries no inline style attribute', () => {
        expect(source).not.toMatch(/\.innerHTML\s*=|insertAdjacentHTML|document\.write|outerHTML\s*=/);
        expect(source).not.toMatch(/style\s*=/);
    });
});

describe('the hand-written templates of the fallback renderer', () => {
    it('stats_tab.js has only safe interpolations', () => {
        const result = findUnsafeInterpolations(readFileSync(TAB_PATH, 'utf8'));
        expect(result.unsafe).toEqual([]);
    });

    it('the two statistics methods of doctor_ui.js have only safe interpolations', () => {
        const ui = readFileSync(UI_PATH, 'utf8');
        for (const signature of ['    updateStatisticsPanel() {', '    async renderStatistics() {']) {
            const result = findUnsafeInterpolations(methodSource(ui, signature));
            expect(result.unsafe, signature).toEqual([]);
        }
    });
});
