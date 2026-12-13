export function escapeHtml(str) {
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export const hasArabic = (text) => /\p{Script=Arabic}/u.test(text);

/**
 * Reading direction of a text: that of its first letter, as browsers decide it. Null without
 * letters, and for mostly Arabic text that opens with a Latin name ("Java هي لغة برمجة"), which
 * keeps the direction of the page around it.
 */
export function textDirection(text) {
  const letters = text.match(/\p{L}/gu);
  if (!letters) return null;
  if (hasArabic(letters[0])) return 'rtl';
  return letters.filter(hasArabic).length * 2 > letters.length ? null : 'ltr';
}
