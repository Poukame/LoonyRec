// Chemin CSS unique pour un élément. Limite : les éléments dans un shadow root
// ne sont pas gérés (le chemin s'arrête à la racine du shadow tree).

function escapeIdent(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(value);
  // Repli minimal : échappe tout caractère hors [A-Za-z0-9_-] et un chiffre initial.
  return value
    .replace(/[^A-Za-z0-9_\u00A0-\uFFFF-]/g, (c) => `\\${c}`)
    .replace(/^(-?)(\d)/, (_m, dash: string, d: string) => `${dash}\\3${d} `);
}

function uniqueIdSelector(el: Element): string | null {
  if (!el.id) return null;
  const sel = `#${escapeIdent(el.id)}`;
  try {
    return el.ownerDocument.querySelectorAll(sel).length === 1 ? sel : null;
  } catch {
    return null;
  }
}

export function cssPath(el: Element): string {
  const parts: string[] = [];
  let node: Element | null = el;
  while (node) {
    const idSel = uniqueIdSelector(node);
    if (idSel) {
      parts.unshift(idSel);
      break;
    }
    const tag = node.tagName.toLowerCase();
    if (tag === 'body' || tag === 'html') {
      parts.unshift(tag);
      break;
    }
    let index = 1;
    for (let s = node.previousElementSibling; s; s = s.previousElementSibling) {
      if (s.tagName === node.tagName) index++;
    }
    parts.unshift(`${tag}:nth-of-type(${index})`);
    node = node.parentElement;
  }
  return parts.join(' > ');
}
