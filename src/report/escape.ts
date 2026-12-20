// zero-width and bidirectional controls can make text look like something else
// the u flag lets the range match tag characters (U+E0000-U+E007F) as whole code points
const INVISIBLE =
  /[\u00AD\u034F\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFE00-\uFE0F\uFEFF\u{E0000}-\u{E007F}]/gu;
// unicode line and paragraph separators break a line just like \n
const CONTROL = /[\u0000-\u001F\u007F\u0085\u2028\u2029]/g;

export function inlineCode(text: string, max = 200): string {
  const clean = text.replace(INVISIBLE, '').replace(CONTROL, ' ').slice(0, max);
  const longest = Math.max(0, ...[...clean.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = '`'.repeat(longest + 1);
  const pad = clean.startsWith('`') || clean.endsWith('`') ? ' ' : '';
  return `${fence}${pad}${clean}${pad}${fence}`;
}
