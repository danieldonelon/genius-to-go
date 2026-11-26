// Turn PDF text items and chapter strings into speech-sized pieces.

export function pageItemsToText(items, pageWidth) {
  const positioned = [];
  for (const item of items || []) {
    if (!item || typeof item.str !== "string" || item.str === "") continue;
    const transform = item.transform || [1, 0, 0, 1, 0, 0];
    positioned.push({
      str: item.str,
      x: transform[4],
      y: transform[5],
      w: typeof item.width === "number" ? item.width : 0,
      h: Math.abs(transform[3]) || item.height || 10,
    });
  }
  if (!positioned.length) return "";

  const heights = positioned.map((item) => item.h).filter((height) => height > 0).sort((a, b) => a - b);
  const medianH = heights[Math.floor(heights.length / 2)] || 10;
  const yTolerance = Math.max(2, medianH * 0.45);
  const lines = [];

  for (const item of positioned.sort((a, b) => b.y - a.y || a.x - b.x)) {
    const line = lines.find((candidate) => Math.abs(candidate.y - item.y) <= yTolerance);
    if (line) line.items.push(item);
    else lines.push({ y: item.y, items: [item] });
  }
  lines.sort((a, b) => b.y - a.y);

  const gutter = detectGutter(lines, pageWidth);
  const columns = gutter == null ? [lines] : splitByGutter(lines, gutter, pageWidth);
  return columns
    .map((column) => linesToText(column, pageWidth, medianH))
    .filter(Boolean)
    .join("\n\n");
}

function isWideSpace(item, pageWidth) {
  return /^\s+$/.test(item.str) && item.w >= Math.max(20, pageWidth * 0.045);
}

function detectGutter(lines, pageWidth) {
  if (!pageWidth || lines.length < 2) return null;
  const centers = [];
  for (const line of lines) {
    const items = [...line.items].sort((a, b) => a.x - b.x);
    let best = null;
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];
      if (isWideSpace(item, pageWidth) && (!best || item.w > best.gap)) {
        best = { gap: item.w, center: item.x + item.w / 2 };
      }
      if (index === 0) continue;
      const previous = items[index - 1];
      const gapStart = previous.x + Math.max(previous.w, 0);
      const gap = item.x - gapStart;
      if (gap > pageWidth * 0.08 && (!best || gap > best.gap)) {
        best = { gap, center: (gapStart + item.x) / 2 };
      }
    }
    if (best && best.center > pageWidth * 0.28 && best.center < pageWidth * 0.72) {
      centers.push(best.center);
    }
  }
  if (centers.length < 2) return null;
  centers.sort((a, b) => a - b);
  const median = centers[Math.floor(centers.length / 2)];
  const clustered = centers.filter((center) => Math.abs(center - median) < pageWidth * 0.08);
  if (clustered.length < 2) return null;
  if (clustered.length / lines.length < 0.25 && clustered.length < 3) return null;
  return median;
}

function splitByGutter(lines, gutter, pageWidth) {
  const left = [];
  const right = [];
  for (const line of lines) {
    const leftItems = [];
    const rightItems = [];
    for (const item of line.items) {
      if (isWideSpace(item, pageWidth)) continue;
      const middle = item.x + Math.max(item.w, 0) / 2;
      if (middle < gutter) leftItems.push(item);
      else rightItems.push(item);
    }
    if (leftItems.length) left.push({ y: line.y, items: leftItems });
    if (rightItems.length) right.push({ y: line.y, items: rightItems });
  }
  return [left, right].filter((column) => column.length);
}

function linesToText(lines, pageWidth, medianH) {
  const paragraphs = [];
  let current = "";
  let lastY = null;
  let lastEndX = 0;

  for (const line of lines) {
    const items = [...line.items].sort((a, b) => a.x - b.x);
    let text = "";
    let cursor = null;
    let endX = 0;
    for (const item of items) {
      if (cursor != null && item.x - cursor > Math.max(2, medianH * 0.35)) {
        if (text && !text.endsWith(" ") && !item.str.startsWith(" ")) text += " ";
      }
      text += item.str;
      cursor = item.x + Math.max(item.w, 0);
      endX = cursor;
    }
    text = text.replace(/[ \t]+/g, " ").trim();
    if (!text) continue;

    const gap = lastY == null ? 0 : lastY - line.y;
    const softHyphen = current.endsWith("-") && /^[a-z]/.test(text) && lastEndX > pageWidth * 0.68;
    if (!current) current = text;
    else if (gap > medianH * 1.9) {
      paragraphs.push(current);
      current = text;
    } else if (softHyphen) current = current.slice(0, -1) + text;
    else current += `${current.endsWith("-") ? "" : " "}${text}`;

    lastY = line.y;
    lastEndX = endX;
  }
  if (current) paragraphs.push(current);
  return paragraphs.join("\n\n");
}

export function stripRunningText(pages) {
  const parsed = pages.map((page) =>
    String(page || "")
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean),
  );
  const bad = new Set();
  if (parsed.length >= 3) {
    for (const line of frequent(parsed.map((lines) => lines[0] || ""))) bad.add(line);
    for (const line of frequent(parsed.map((lines) => lines[lines.length - 1] || ""))) bad.add(line);
  }

  return parsed.map((lines) => {
    if (!lines.length) return "";
    const drop = new Set();
    const first = lines[0];
    const last = lines[lines.length - 1];
    if (bad.has(first) || isPageNumber(first)) drop.add(0);
    if (lines.length > 1 && (bad.has(last) || isPageNumber(last))) drop.add(lines.length - 1);
    return lines.filter((_, index) => !drop.has(index)).join("\n\n");
  });
}

function frequent(lines) {
  const counts = new Map();
  for (const line of lines) {
    if (!line || line.length > 90) continue;
    counts.set(line, (counts.get(line) || 0) + 1);
  }
  const found = [];
  for (const [line, count] of counts) {
    if (count >= Math.max(3, Math.ceil(lines.length * 0.4))) found.push(line);
  }
  return found;
}

function isPageNumber(line) {
  return /^\d{1,4}$/.test(line);
}

export function chunkForSpeech(text, rate = 1) {
  const max = Math.max(70, Math.min(180, Math.round(120 * (Number(rate) || 1))));
  const cleaned = String(text || "").replace(/\s+/g, " ").trim();
  if (!cleaned) return [];
  const sentences = cleaned.match(/[^.!?]+(?:[.!?]+["'”’)\]]*)|[^.!?]+/g) || [];
  const chunks = [];
  for (const sentence of sentences) {
    const trimmed = sentence.trim();
    if (!trimmed || !/[A-Za-z0-9]/.test(trimmed)) continue;
    if (trimmed.length <= max) chunks.push(trimmed);
    else splitLong(trimmed, max, chunks);
  }
  return chunks;
}

function splitLong(text, max, chunks) {
  const bits = text.split(/,\s+/);
  let buffer = "";
  const flush = () => {
    if (buffer) chunks.push(buffer);
    buffer = "";
  };
  for (const bit of bits) {
    const piece = buffer ? `${buffer}, ${bit}` : bit;
    if (piece.length <= max) {
      buffer = piece;
      continue;
    }
    if (buffer) flush();
    if (bit.length <= max) buffer = bit;
    else wrapWords(bit, max, chunks);
  }
  flush();
}

function wrapWords(text, max, chunks) {
  let buffer = "";
  for (const word of text.split(/\s+/)) {
    if (!word) continue;
    if (!buffer) {
      if (word.length > max) pushSlices(word, max, chunks);
      else buffer = word;
      continue;
    }
    const piece = `${buffer} ${word}`;
    if (piece.length <= max) {
      buffer = piece;
      continue;
    }
    chunks.push(buffer);
    if (word.length > max) {
      pushSlices(word, max, chunks);
      buffer = "";
    } else buffer = word;
  }
  if (buffer) chunks.push(buffer);
}

function pushSlices(word, max, chunks) {
  for (let index = 0; index < word.length; index += max) chunks.push(word.slice(index, index + max));
}
