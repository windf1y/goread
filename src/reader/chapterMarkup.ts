/**
 * Repair EPUB decoration on the live DOM as well as inside the parser.
 *
 * Chapters parsed by older releases are stored in SQLite without the
 * `goread-*` classes. Rebuilding the server is not enough for those books:
 * the stored HTML is still the old markup where a footnote badge is rendered
 * as a full-width block image. The parser migration fixes them permanently,
 * and this pass keeps already-cached/offline responses readable in the
 * meantime.
 */

const INLINE_FORMATTING_TAGS = new Set([
  'a', 'span', 'sup', 'sub', 'em', 'strong', 'b', 'i', 'small', 'font', 'code', 'u', 's', 'mark',
]);
const TEXT_BLOCK_SELECTOR = 'p, li, td, th, h1, h2, h3, h4, h5, h6, figcaption, blockquote, dt, dd';
const NOTE_HREF_RE = /^(?:note|fn|foot|endnote|ref|cnnote|[注註])/i;

function stripWhitespace(value: string): string {
  return value.replace(/[\s\u00a0\u200b]+/g, '');
}

function hasTextBesideMedia(block: Element): boolean {
  const copy = block.cloneNode(true) as Element;
  copy.querySelectorAll('img, svg, picture').forEach((node) => node.remove());
  return stripWhitespace(copy.textContent ?? '').length > 0;
}

function isInlineImage(image: HTMLImageElement): boolean {
  const block = image.closest(TEXT_BLOCK_SELECTOR);
  if (block) return hasTextBesideMedia(block);

  // Some producers wrap each paragraph in a <div> instead of a <p>. Inspect
  // direct text siblings after climbing out of inline wrappers.
  let branch: Node = image;
  let parent = image.parentNode;
  while (
    parent &&
    parent.nodeType === Node.ELEMENT_NODE &&
    INLINE_FORMATTING_TAGS.has((parent as Element).tagName.toLowerCase())
  ) {
    branch = parent;
    parent = parent.parentNode;
  }
  if (!parent) return false;
  for (const sibling of Array.from(parent.childNodes)) {
    if (sibling === branch || sibling.nodeType !== Node.TEXT_NODE) continue;
    if (stripWhitespace(sibling.textContent ?? '')) return true;
  }
  return false;
}

/** Adds presentation-only classes; it never removes or rewrites book text. */
export function restoreChapterMarkup(root: ParentNode): void {
  root.querySelectorAll<HTMLImageElement>('img').forEach((image) => {
    // Respect an explicit inline classification from the current parser.
    if (image.classList.contains('goread-inline-img')) return;
    if (isInlineImage(image)) {
      image.classList.add('goread-inline-img');
      image.setAttribute('loading', 'eager');
      image.removeAttribute('width');
      image.removeAttribute('height');
    }
  });

  root.querySelectorAll<HTMLAnchorElement>('a[href]').forEach((anchor) => {
    const href = (anchor.getAttribute('href') ?? '').trim();
    if (!href) return;
    const hashAt = href.indexOf('#');
    const anchorName = hashAt >= 0 ? href.slice(hashAt + 1) : '';
    let decodedAnchor = anchorName;
    try {
      decodedAnchor = decodeURIComponent(anchorName);
    } catch {
      // Keep the raw fragment when it contains a malformed escape.
    }
    const relativeFragment = href.startsWith('#') && decodedAnchor.length > 0;
    const looksLikeNoteRef =
      anchor.closest('sup, sub') !== null ||
      anchor.querySelector('img') !== null ||
      NOTE_HREF_RE.test(decodedAnchor) ||
      /注释|註釋|脚注|腳註/.test(decodedAnchor);
    if (relativeFragment || looksLikeNoteRef) anchor.classList.add('goread-internal-link');
    if (looksLikeNoteRef) anchor.classList.add('goread-noteref');
  });
}
