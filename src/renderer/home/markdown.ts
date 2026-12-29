import { el } from './dom';

const INLINE = /\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)|\*([^*\s][^*]*)\*/g;

function inline(text: string, openLink: (url: string) => void): Node[] {
  const out: Node[] = [];
  let at = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > at) out.push(document.createTextNode(text.slice(at, m.index)));
    at = m.index + m[0].length;
    const [, strong, code, label, url, em] = m;
    if (strong) out.push(el('strong', {}, ...inline(strong, openLink)));
    else if (code) out.push(el('code', {}, code));
    else if (url) out.push(el('button', { type: 'button', class: 'link', on: { click: () => openLink(url) } }, label));
    else out.push(el('em', {}, em));
  }
  if (at < text.length) out.push(document.createTextNode(text.slice(at)));
  return out;
}

/** Release notes: headings, lists, paragraphs, bold, italic, code and links. Everything else stays plain text (no HTML). */
export function renderNotes(markdown: string, openLink: (url: string) => void): HTMLElement[] {
  const out: HTMLElement[] = [];
  let list: HTMLElement | null = null;
  let last: HTMLElement | null = null;   // block a following line continues
  for (const line of markdown.split('\n')) {
    const heading = /^#{1,6} +(.+)$/.exec(line);
    const item = /^\s*[-*] +(.+)$/.exec(line);
    if (!line.trim()) { last = null; continue; }
    if (heading) {
      out.push(el('h3', {}, ...inline(heading[1], openLink)));
      list = last = null;
    } else if (item) {
      if (!list) out.push(list = el('ul'));
      list.append(last = el('li', {}, ...inline(item[1], openLink)));
    } else if (last) {
      last.append(' ', ...inline(line.trim(), openLink));
    } else {
      list = null;
      out.push(last = el('p', {}, ...inline(line.trim(), openLink)));
    }
  }
  return out;
}
