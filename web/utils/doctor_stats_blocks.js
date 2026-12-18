/**
 * The data-to-markup step of the statistics tab, shared by both renderers (F23).
 *
 * The Preact island and the vanilla fallback draw the same data-only rows. This module turns a statistics response and a UI
 * text table into the builder strings of web/utils/doctor_stats_markup.js, so that the two renderers cannot differ in
 * wording, order, rounding or the way a hostile value is made safe: every count goes through `toSafeCount` and every string
 * is escaped by the builders. Pure: no DOM, no network, no host module.
 */
import { calculateCategoryBreakdown, formatPatternName, toSafeCount } from './stats_logic.js';
import { t } from './i18n_fallback.js';
import {
    categoriesHtml, patternsHtml, resetRowHtml, resolutionHtml, statsHeaderHtml, statsTilesHtml, toneOfCategory,
} from './doctor_stats_markup.js';

/** A clock time at minute resolution (the header's last-updated text changes at most once a minute). */
export function formatClock(value) {
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

/** The page title without a leading glyph (older locale files carried one). */
export function plainTitle(text) {
    return String(text || '').replace(/^[^\p{L}\p{N}]+/u, '').trim();
}

/**
 * The builder strings of the tab for `stats` (a response's `statistics`, or null before the first load: the totals then
 * show a dash and the lists are empty) in the language of `text`. `updatedAt` is the time of the last successful load.
 */
export function buildStatsBlocks(stats, text, updatedAt) {
    const title = plainTitle(t(text, 'statistics_title', 'Error Statistics'));
    const updatedText = updatedAt
        ? t(text, 'stats_last_updated', 'Last updated {0}').replace('{0}', formatClock(updatedAt))
        : '';
    const data = stats || {};

    const rates = data.resolution_rate || {};
    const counts = { resolved: toSafeCount(rates.resolved), unresolved: toSafeCount(rates.unresolved), ignored: toSafeCount(rates.ignored) };
    const total = counts.resolved + counts.unresolved + counts.ignored;
    const percent = total > 0 ? Math.round((counts.resolved / total) * 100) : 0;
    const labels = {
        resolved: t(text, 'stats_resolved', 'Resolved'),
        unresolved: t(text, 'stats_unresolved', 'Unresolved'),
        ignored: t(text, 'stats_ignored', 'Ignored'),
    };
    const resolutionTitle = t(text, 'stats_resolution_rate', 'Resolution Rate');
    const segments = ['resolved', 'unresolved', 'ignored'].map((name) => ({
        name, count: counts[name], label: labels[name], id: `stats-${name}-count`,
    }));
    // IMPORTANT (S34): the order comes from the raw values (a tampered count compares as equal, so the response's own order
    // holds), but every printed count and every percentage comes from the coerced count and a coerced denominator, so a
    // hostile value shows as 0 and a percentage is never NaN.
    const denominator = toSafeCount(data.total_errors) || 1;
    const categoryRows = calculateCategoryBreakdown(data.category_breakdown, data.total_errors).map((item) => {
        const count = toSafeCount(item.count);
        return {
            label: t(text, `category_${item.id}`, String(item.id).replace(/_/g, ' ')),
            tone: toneOfCategory(item.id),
            percent: Math.round((count / denominator) * 100),
            count,
        };
    });
    // Keep output stable for UI/tests by limiting to 5 items.
    const patternRows = (data.top_patterns || []).slice(0, 5).map((pattern, index) => ({
        rank: index + 1,
        name: formatPatternName(pattern.pattern_id),
        categoryLabel: pattern.category ? t(text, `category_${pattern.category}`, String(pattern.category).replace(/_/g, ' ')) : '',
        categoryTone: toneOfCategory(pattern.category),
        count: toSafeCount(pattern.count),
    }));

    return {
        header: statsHeaderHtml({ title, updatedText, refreshLabel: t(text, 'refresh_btn', 'Refresh') }),
        tiles: statsTilesHtml({
            tiles: [
                { id: 'stats-total', label: t(text, 'stats_total_errors', 'Total (30d)'), value: stats ? toSafeCount(data.total_errors) : '-' },
                { id: 'stats-24h', label: t(text, 'stats_last_24h', 'Last 24h'), value: stats ? toSafeCount(data.trend?.last_24h) : '-' },
            ],
        }),
        resolution: resolutionHtml({
            title: resolutionTitle,
            percentText: `${percent}%`,
            ariaLabel: `${resolutionTitle}: ${segments.map((segment) => `${segment.label} ${segment.count}`).join(', ')}`,
            segments,
        }),
        patterns: patternsHtml({ title: t(text, 'stats_top_patterns', 'Top Error Patterns'), emptyText: t(text, 'stats_no_data', 'No data yet'), rows: patternRows }),
        categories: categoriesHtml({ title: t(text, 'stats_categories', 'Categories'), rows: categoryRows }),
        hasCategories: categoryRows.length > 0,
        reset: resetRowHtml({ note: t(text, 'stats_reset_note', 'Resetting clears all error history and cannot be undone.'), buttonLabel: t(text, 'stats_reset_btn', 'Reset statistics') }),
    };
}
