import type { PageText } from './types';

/** The part of pdf.js we use, so the same code runs with the browser build and the Node legacy build. */
export interface PdfJsLike {
  getDocument(src: { data: Uint8Array; password?: string; verbosity?: number }): {
    promise: Promise<PdfDocLike>;
    destroy(): Promise<void>;
  };
}
interface PdfDocLike {
  numPages: number;
  getPage(n: number): Promise<{
    getViewport(o: { scale: number }): { width: number; height: number };
    getTextContent(): Promise<{ items: unknown[] }>;
  }>;
}

interface RawItem {
  str: string;
  width: number;
  transform: number[];
}

/** Reads every page's words with positions (x from the left, y from the top). The file never leaves the device. */
export async function extractPages(pdfjs: PdfJsLike, data: Uint8Array, password?: string): Promise<PageText[]> {
  // pdf.js transfers (detaches) the buffer it receives, so it gets a copy and the caller's bytes stay
  // usable, e.g. for the file hash.
  const task = pdfjs.getDocument({ data: data.slice(), password, verbosity: 0 });
  const doc = await task.promise;
  try {
    const pages: PageText[] = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const vp = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const items = (content.items as RawItem[])
        .filter((i) => typeof i.str === 'string' && i.str.trim() !== '')
        .map((i) => ({ str: i.str, x: i.transform[4], y: vp.height - i.transform[5], w: i.width }));
      pages.push({ page: p, width: vp.width, height: vp.height, items });
    }
    return pages;
  } finally {
    await task.destroy();
  }
}

export async function sha256Hex(data: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', data as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}
