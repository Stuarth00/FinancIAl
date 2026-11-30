import type { Line, PageText, TextItem } from './types';

/** Groups a page's items into text lines by vertical position, left to right within each line. */
export function groupLines(page: PageText, tolerance = 2): Line[] {
  const items = page.items
    .filter((i) => i.str.trim() !== '')
    .slice()
    .sort((a, b) => a.y - b.y || a.x - b.x);

  const lines: { y: number; items: TextItem[] }[] = [];
  for (const item of items) {
    const line = lines.find((l) => Math.abs(l.y - item.y) < tolerance);
    if (line) line.items.push(item);
    else lines.push({ y: item.y, items: [item] });
  }
  return lines
    .map((l) => {
      const sorted = l.items.sort((a, b) => a.x - b.x);
      return { y: l.y, items: sorted, text: sorted.map((i) => i.str.trim()).join(' ') };
    })
    .sort((a, b) => a.y - b.y);
}

/** The text of the item right after the item whose text equals `label`, on the same line. */
export function valueAfter(line: Line, label: string): string | null {
  const idx = line.items.findIndex((i) => i.str.trim() === label);
  if (idx < 0 || idx + 1 >= line.items.length) return null;
  return line.items[idx + 1].str.trim();
}

export function findLine(lines: Line[], predicate: (l: Line) => boolean): Line | null {
  return lines.find(predicate) ?? null;
}
