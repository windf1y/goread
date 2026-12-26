import type { HighlightColor, Note } from '../../shared/types';

/**
 * Remove previously injected highlight marks without altering surrounding text
 * nodes, restoring normalized text so subsequent passes match accurately.
 */
export function clearChapterHighlights(root: HTMLElement): void {
  const marks = root.querySelectorAll('mark.goread-hl');
  for (const mark of marks) {
    const parent = mark.parentNode;
    if (!parent) continue;
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
    parent.removeChild(mark);
    parent.normalize();
  }
}

interface TextSegment {
  node: Text;
  start: number;
  end: number;
  /** Map each normalized character index back to the raw offset in `node.data`. */
  rawOffsets: number[];
}

function buildNormalizedTextIndex(root: HTMLElement): { normalized: string; segments: TextSegment[] } {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const segments: TextSegment[] = [];
  let normalized = '';
  let lastWasSpace = true;

  let current = walker.nextNode() as Text | null;
  while (current) {
    const parent = current.parentElement;
    if (parent && !parent.closest('script, style, mark.goread-hl')) {
      const raw = current.data;
      const start = normalized.length;
      const rawOffsets: number[] = [];
      for (let i = 0; i < raw.length; i++) {
        const ch = raw[i];
        if (/\s/.test(ch)) {
          if (!lastWasSpace) {
            normalized += ' ';
            rawOffsets.push(i);
            lastWasSpace = true;
          }
        } else {
          normalized += ch;
          rawOffsets.push(i);
          lastWasSpace = false;
        }
      }
      if (rawOffsets.length > 0) {
        segments.push({ node: current, start, end: normalized.length, rawOffsets });
      }
    }
    current = walker.nextNode() as Text | null;
  }

  return { normalized, segments };
}

function wrapMatchRange(
  segments: TextSegment[],
  matchStart: number,
  matchEnd: number,
  note: Note,
): boolean {
  const overlapping = segments.filter((seg) => seg.end > matchStart && seg.start < matchEnd);
  if (!overlapping.length) return false;
  const color: HighlightColor = note.color ?? 'amber';
  const hasContent = Boolean(note.content?.trim());

  // Process in reverse order so splitting a Text node does not invalidate earlier offsets.
  for (let i = overlapping.length - 1; i >= 0; i--) {
    const seg = overlapping[i];
    const localStartIdx = Math.max(0, matchStart - seg.start);
    const localEndIdx = Math.min(seg.rawOffsets.length, matchEnd - seg.start);
    if (localStartIdx >= localEndIdx) continue;

    const rawStart = seg.rawOffsets[localStartIdx];
    const rawEnd =
      localEndIdx < seg.rawOffsets.length
        ? seg.rawOffsets[localEndIdx]
        : Math.min(seg.node.data.length, seg.rawOffsets[localEndIdx - 1] + 1);
    if (rawStart >= rawEnd || rawEnd > seg.node.data.length) continue;

    const range = document.createRange();
    range.setStart(seg.node, rawStart);
    range.setEnd(seg.node, rawEnd);

    const mark = document.createElement('mark');
    mark.className = `goread-hl goread-hl-${color}${hasContent ? ' has-note' : ''}`;
    mark.dataset.noteId = note.id;
    mark.setAttribute('role', 'button');
    mark.setAttribute('tabindex', '0');
    mark.setAttribute('aria-label', hasContent ? `高亮笔记：${note.content.slice(0, 60)}` : '文本高亮');
    try {
      range.surroundContents(mark);
    } catch {
      // Skip partial/overlapping DOM boundary safely.
    }
  }
  return true;
}

/**
 * Decorate chapter DOM with persistent inline highlights for notes that contain
 * a `quote` in the current chapter. Safe to call repeatedly whenever notes change.
 */
export function applyChapterHighlights(root: HTMLElement, notes: Note[]): void {
  clearChapterHighlights(root);
  const candidates = notes
    .filter((note) => note.quote && note.quote.trim().length >= 2)
    // Apply longer quotes first so shorter overlapping quotes don't fragment them.
    .sort((a, b) => b.quote.length - a.quote.length);

  if (!candidates.length) return;

  for (const note of candidates) {
    const needle = note.quote.replace(/\s+/g, ' ').trim();
    if (!needle) continue;
    const { normalized, segments } = buildNormalizedTextIndex(root);
    const idx = normalized.indexOf(needle);
    if (idx === -1) continue;
    wrapMatchRange(segments, idx, idx + needle.length, note);
  }
}
