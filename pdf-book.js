import * as pdfjs from "./vendor/pdf.min.js";
import { pageItemsToText, stripRunningText } from "./text.js";

pdfjs.GlobalWorkerOptions.workerSrc = new URL("./vendor/pdf.worker.min.js", import.meta.url).href;

const CMAP_URL = "https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/cmaps/";

export async function readPdf(data, onProgress) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const task = pdfjs.getDocument({
    data: bytes,
    cMapUrl: CMAP_URL,
    cMapPacked: true,
  });
  const pdf = await task.promise;
  try {
    const meta = await pdf.getMetadata().catch(() => null);
    const infoTitle = cleanTitle(meta?.info?.Title);
    const pages = [];
    for (let number = 1; number <= pdf.numPages; number += 1) {
      const page = await pdf.getPage(number);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      pages.push(pageItemsToText(content.items, viewport.width));
      if (onProgress) onProgress(number, pdf.numPages);
      if (number % 2 === 0) await yieldToBrowser();
    }
    const textPages = stripRunningText(pages);
    const outline = await outlineChapters(pdf, pdf.numPages);
    const chapters = outline.length ? outline : pageChapters(textPages);
    const readable = textPages.some((page) => page.trim());
    return {
      title: infoTitle,
      numPages: pdf.numPages,
      pages: textPages,
      chapters,
      mode: outline.length ? "outline" : "pages",
      readable,
    };
  } finally {
    try {
      if (typeof pdf.destroy === "function") await pdf.destroy();
      else if (typeof task.destroy === "function") await task.destroy();
    } catch {
      // Closing the document is optional. The text is already extracted.
    }
  }
}

async function outlineChapters(pdf, numPages) {
  const outline = await pdf.getOutline();
  const flat = [];
  await walk(pdf, outline || [], 0, flat);
  const ranged = withRanges(flat, numPages);
  if (ranged.length && ranged[0].page > 0) {
    ranged.unshift({
      title: "From the start",
      depth: 0,
      page: 0,
      endPage: ranged[0].page,
    });
  }
  return ranged;
}

async function walk(pdf, items, depth, flat) {
  for (const item of items) {
    const title = cleanTitle(item.title) || "Untitled";
    const page = await destPage(pdf, item.dest);
    flat.push({ title, depth, page });
    if (item.items?.length) await walk(pdf, item.items, depth + 1, flat);
  }
}

async function destPage(pdf, dest) {
  try {
    let explicit = dest;
    if (typeof dest === "string") explicit = await pdf.getDestination(dest);
    if (!Array.isArray(explicit) || explicit[0] == null) return null;
    const ref = explicit[0];
    if (typeof ref === "number" && Number.isInteger(ref)) return ref;
    const index = await pdf.getPageIndex(ref);
    return Number.isInteger(index) ? index : null;
  } catch {
    return null;
  }
}

function withRanges(chapters, numPages) {
  const usable = chapters.filter(
    (chapter) => Number.isInteger(chapter.page) && chapter.page >= 0 && chapter.page < numPages,
  );
  return usable.map((chapter, index) => {
    let endPage = numPages;
    for (let next = index + 1; next < usable.length; next += 1) {
      if (usable[next].page > chapter.page) {
        endPage = usable[next].page;
        break;
      }
    }
    return { ...chapter, endPage };
  });
}

function pageChapters(pages) {
  return pages
    .map((page, index) => ({
      title: `Page ${index + 1}`,
      depth: 0,
      page: index,
      endPage: index + 1,
    }))
    .filter((chapter) => pages[chapter.page].trim());
}

export function chapterText(book, chapter) {
  if (!book || !chapter) return "";
  return book.pages.slice(chapter.page, chapter.endPage).filter(Boolean).join("\n\n").trim();
}

function cleanTitle(title) {
  return String(title ?? "")
    .replace(/[\u0000-\u001f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function yieldToBrowser() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
