import { describe, expect, it } from 'vitest';
import { suggestionText } from '../../web/utils/doctor_suggestion.js';

/**
 * One pure helper feeds the built-in suggestion box of the island card, the vanilla card and the floating
 * panel. It strips only the `💡 SUGGESTION: ` prefix and appends nothing: the old inline extraction kept
 * the last ". "-delimited fragment and added a full stop, which doubled the stop in zh-TW ("...程式。.").
 */
describe('suggestionText', () => {
  it('keeps a zh-TW suggestion whole, without a doubled stop', () => {
    const raw = '💡 SUGGESTION: 確認 models/text_encoders/ 內的 tokenizer 檔案存在且完整，再重新載入工作流程。';
    expect(suggestionText(raw)).toBe('確認 models/text_encoders/ 內的 tokenizer 檔案存在且完整，再重新載入工作流程。');
    expect(suggestionText(raw)).not.toMatch(/。\.$/);
  });

  it('keeps a multi-sentence suggestion whole and adds no stop', () => {
    const raw = '💡 SUGGESTION: Return type mismatch in KSampler. Check input connections and ensure node requirements are met';
    expect(suggestionText(raw)).toBe('Return type mismatch in KSampler. Check input connections and ensure node requirements are met');
  });

  it('returns an empty string when there is no suggestion, so the box is omitted', () => {
    for (const value of [undefined, null, '', '   ', '💡 SUGGESTION: ', '💡 SUGGESTION:    ']) {
      expect(suggestionText(value)).toBe('');
    }
  });

  it('strips the prefix only at the start and trims the result', () => {
    expect(suggestionText('  💡 SUGGESTION:   Restart ComfyUI.  ')).toBe('Restart ComfyUI.');
    expect(suggestionText('Restart ComfyUI. 💡 SUGGESTION: keep this')).toBe('Restart ComfyUI. 💡 SUGGESTION: keep this');
  });

  it('returns text, never markup: the caller escapes or uses a text node', () => {
    expect(suggestionText('💡 SUGGESTION: <b>x</b>')).toBe('<b>x</b>');
  });
});
