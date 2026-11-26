import { chapterText, readPdf } from "./pdf-book.js";
import { chunkForSpeech } from "./text.js";

const RATES = [0.8, 1, 1.25, 1.5, 2];
const PLAY_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg>`;
const PAUSE_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 5h3.6v14H6.5zm7.4 0h3.6v14h-3.6z" fill="currentColor"/></svg>`;

const fileInput = document.querySelector("#file");
const banner = document.querySelector("#banner");
const hero = document.querySelector("#hero");
const library = document.querySelector("#library");
const libraryList = document.querySelector("#library-list");
const reader = document.querySelector("#reader");
const libraryBtn = document.querySelector("#library-btn");
const bookTitle = document.querySelector("#book-title");
const chapterCount = document.querySelector("#chapter-count");
const chapterList = document.querySelector("#chapter-list");
const kicker = document.querySelector("#now-kicker");
const sentence = document.querySelector("#sentence");
const playBtn = document.querySelector("#play");
const prevBtn = document.querySelector("#prev-ch");
const nextBtn = document.querySelector("#next-ch");
const progressLabel = document.querySelector("#progress-label");
const seek = document.querySelector("#seek");
const rates = document.querySelector(".rates");
const voiceSelect = document.querySelector("#voice");
const wakeNote = document.querySelector("#wake-note");
const status = document.querySelector("#status");
const drop = document.querySelector("#drop");

const state = {
  book: null,
  saved: [],
  prefs: { rate: 1, voiceURI: "", lastKey: "", positions: {} },
  chapterIndex: 0,
  sentences: [],
  sentenceIndex: 0,
  playing: false,
  finished: false,
  gen: 0,
  loading: false,
  banner: "",
  bannerError: false,
  wake: null,
  dragging: false,
};

const synth = window.speechSynthesis || null;
let dbPromise = null;
let persistTimer = 0;

init();

function init() {
  playBtn.innerHTML = PLAY_ICON;
  for (const rate of RATES) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.rate = String(rate);
    button.textContent = `${rate}×`;
    button.addEventListener("click", () => setRate(rate));
    rates.append(button);
  }

  document.querySelector("#open-btn").addEventListener("click", () => fileInput.click());
  document.querySelector("#hero-open").addEventListener("click", () => fileInput.click());
  document.querySelector("#sample-btn").addEventListener("click", () => openSample());
  libraryBtn.addEventListener("click", showLibrary);
  fileInput.addEventListener("change", () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (file) openFile(file);
  });
  playBtn.addEventListener("click", () => (state.playing ? pause() : play()));
  prevBtn.addEventListener("click", () => stepChapter(-1));
  nextBtn.addEventListener("click", () => stepChapter(1));
  seek.addEventListener("pointerdown", () => {
    state.dragging = true;
    state.resumeAfterSeek = state.playing;
    if (state.playing) stopAudio();
  });
  seek.addEventListener("input", () => {
    const index = Number(seek.value);
    progressLabel.textContent = progressText(index);
    sentence.textContent = state.sentences[index] || emptySentence();
  });
  seek.addEventListener("change", () => {
    state.dragging = false;
    const resume = Boolean(state.resumeAfterSeek || state.playing);
    state.resumeAfterSeek = false;
    stopAudio();
    state.finished = false;
    state.sentenceIndex = Number(seek.value);
    renderPlayer();
    persistSoon();
    if (resume) play();
  });
  voiceSelect.addEventListener("change", () => {
    state.prefs.voiceURI = voiceSelect.value;
    const wasPlaying = state.playing;
    if (wasPlaying) {
      stopAudio();
      play();
    }
    persistSoon();
  });
  document.addEventListener("keydown", onKeydown);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && state.playing) {
      pause();
      setBanner("Reading paused when you left this screen.");
    } else if (document.visibilityState === "visible" && state.playing) syncWake();
  });
  window.addEventListener("pagehide", persistNow);
  setupDrop();
  if (synth) {
    synth.addEventListener?.("voiceschanged", renderVoices);
    renderVoices();
  }
  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
  boot();
}

async function boot() {
  renderShell();
  try {
    state.prefs = { ...state.prefs, ...(await loadPrefs()) };
    state.saved = await loadSaved();
  } catch {
    setBanner("This browser will not keep the PDF after you leave.");
  }
  renderVoices();
  renderShell();
  const params = new URLSearchParams(location.search);
  if (params.has("sample")) {
    await openSample();
    return;
  }
  const last = state.saved.find((book) => book.key === state.prefs.lastKey);
  if (last) await openRecord(last, { restore: true });
}

function setupDrop() {
  let depth = 0;
  window.addEventListener("dragenter", (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    depth += 1;
    drop.hidden = false;
  });
  window.addEventListener("dragover", (event) => {
    if (hasFiles(event)) event.preventDefault();
  });
  window.addEventListener("dragleave", () => {
    depth = Math.max(0, depth - 1);
    if (!depth) drop.hidden = true;
  });
  window.addEventListener("drop", (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    depth = 0;
    drop.hidden = true;
    const file = event.dataTransfer.files?.[0];
    if (file) openFile(file);
  });
}

function hasFiles(event) {
  return [...(event.dataTransfer?.types || [])].includes("Files");
}

async function openFile(file) {
  if (file.type && file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) {
    setBanner("Choose a PDF file.", true);
    return;
  }
  const bytes = await file.arrayBuffer();
  const key = `${file.name}:${file.size}`;
  await openBytes(bytes, { key, name: file.name.replace(/\.pdf$/i, ""), restore: false });
}

async function openSample() {
  setBanner("Opening the sample…");
  const response = await fetch("./sample/genius-sample.pdf");
  if (!response.ok) {
    setBanner("The sample PDF could not be loaded.", true);
    return;
  }
  const bytes = await response.arrayBuffer();
  await openBytes(bytes, { key: "sample:genius-sample.pdf", name: "Genius Sample", restore: false });
}

async function openRecord(record, { restore }) {
  await openBytes(record.bytes.slice(0), {
    key: record.key,
    name: record.name,
    restore,
  });
}

async function openBytes(bytes, { key, name, restore }) {
  if (state.loading) return;
  stopAudio();
  state.loading = true;
  state.book = null;
  setBanner("Opening the PDF…");
  renderShell();
  try {
    const stored = bytes.slice(0);
    const parsed = await readPdf(bytes.slice(0), (page, total) => {
      setBanner(`Reading page ${page} of ${total}…`);
    });
    if (!parsed.readable) {
      setBanner("This PDF has no text to read. A scanned picture of a page needs a text layer.", true);
      state.loading = false;
      renderShell();
      return;
    }
    if (!parsed.chapters.length) {
      setBanner("No chapters or pages with text were found in this PDF.", true);
      state.loading = false;
      renderShell();
      return;
    }
    state.book = {
      key,
      name,
      title: parsed.title || name,
      pages: parsed.pages,
      chapters: parsed.chapters,
      mode: parsed.mode,
    };
    const savedPosition = restore ? state.prefs.positions[key] : null;
    const chapterIndex = clamp(savedPosition?.chapterIndex ?? 0, 0, state.book.chapters.length - 1);
    loadChapter(chapterIndex, false);
    if (savedPosition && Number.isInteger(savedPosition.sentenceIndex)) {
      state.sentenceIndex = clamp(savedPosition.sentenceIndex, 0, Math.max(0, state.sentences.length - 1));
    }
    state.prefs.lastKey = key;
    clearBanner();
    await rememberBook({ key, name: state.book.title, bytes: stored });
    state.saved = await loadSaved();
    persistSoon();
  } catch (error) {
    const password = error?.name === "PasswordException";
    const invalid = error?.name === "InvalidPDFException";
    if (password) setBanner("This PDF is locked with a password.", true);
    else if (invalid) setBanner("This file could not be read as a PDF.", true);
    else setBanner("The PDF could not be opened.", true);
  } finally {
    state.loading = false;
    renderShell();
  }
}

function loadChapter(index, autoplay) {
  state.chapterIndex = index;
  state.sentenceIndex = 0;
  state.finished = false;
  const text = chapterText(state.book, currentChapter());
  state.sentences = chunkForSpeech(text, state.prefs.rate);
  stopAudio();
  renderChapters();
  renderPlayer();
  if (autoplay && state.sentences.length) play();
}

function selectChapter(index) {
  if (!state.book) return;
  if (index === state.chapterIndex) {
    if (!state.playing) play();
    return;
  }
  loadChapter(index, true);
  persistSoon();
  say(`Playing ${currentChapter().title}`);
}

function stepChapter(delta) {
  if (!state.book) return;
  const next = state.chapterIndex + delta;
  if (next < 0 || next >= state.book.chapters.length) return;
  loadChapter(next, state.playing || state.finished);
  persistSoon();
}

function play() {
  if (!synth) {
    setBanner("This browser cannot speak. Open Genius To Go in Safari or Edge.", true);
    return;
  }
  if (!state.sentences.length) {
    setBanner("This chapter has no text to read.", true);
    return;
  }
  if (state.finished || state.sentenceIndex >= state.sentences.length) {
    state.finished = false;
    state.sentenceIndex = 0;
  }
  clearBanner();
  state.playing = true;
  say(`Playing ${currentChapter()?.title || "chapter"}`);
  syncWake();
  speak();
  renderPlayer();
}

function pause() {
  stopAudio();
  say(`Paused at ${currentChapter()?.title || "chapter"}`);
  renderPlayer();
  persistSoon();
}

function stopAudio() {
  state.playing = false;
  state.gen += 1;
  if (synth) synth.cancel();
  releaseWake();
}

async function speak() {
  const generation = ++state.gen;
  const raw = state.sentences[state.sentenceIndex];
  if (!raw) {
    finishChapter();
    return;
  }
  const restart = synth.speaking || synth.pending;
  synth.cancel();
  if (restart) await wait(40);
  if (generation !== state.gen || !state.playing) return;

  let attempt = 0;
  const start = () => {
    if (generation !== state.gen || !state.playing) return;
    const utterance = new SpeechSynthesisUtterance(raw);
    utterance.rate = state.prefs.rate;
    const voice = selectedVoice();
    if (voice) utterance.voice = voice;
    utterance.lang = voice?.lang || "en-US";
    let began = false;
    utterance.onstart = () => {
      began = true;
    };
    utterance.onend = () => {
      if (!began || generation !== state.gen || !state.playing) return;
      state.sentenceIndex += 1;
      if (state.sentenceIndex >= state.sentences.length) {
        finishChapter();
        return;
      }
      renderPlayer();
      persistSoon();
      speak();
    };
    utterance.onerror = (event) => {
      if (generation !== state.gen || !state.playing) return;
      if (event.error === "canceled" || event.error === "interrupted") return;
      stopAudio();
      setBanner("Speech stopped. Tap play to try again.", true);
      renderPlayer();
    };
    try { synth.resume(); } catch { /* already running */ }
    synth.speak(utterance);
    if (attempt === 0) {
      window.setTimeout(() => {
        if (began || generation !== state.gen || !state.playing) return;
        if (synth.speaking || synth.pending) return;
        attempt = 1;
        start();
      }, 80);
    }
  };
  start();
}

function finishChapter() {
  state.playing = false;
  state.finished = true;
  state.sentenceIndex = Math.max(0, state.sentences.length - 1);
  releaseWake();
  say(`Finished ${currentChapter()?.title || "chapter"}`);
  renderPlayer();
  persistSoon();
}

function setRate(rate) {
  const wasPlaying = state.playing;
  const anchor = state.sentences[state.sentenceIndex] || "";
  state.prefs.rate = rate;
  if (state.book) {
    state.sentences = chunkForSpeech(chapterText(state.book, currentChapter()), rate);
    const found = state.sentences.findIndex((part) => part === anchor || (anchor && part.startsWith(anchor.slice(0, 24))));
    state.sentenceIndex = found >= 0 ? found : 0;
    state.finished = false;
  }
  stopAudio();
  renderPlayer();
  persistSoon();
  if (wasPlaying) play();
}

function renderVoices() {
  if (!synth) {
    voiceSelect.replaceChildren(option("default", "Default voice"));
    return;
  }
  const voices = synth.getVoices();
  const sorted = [...voices].sort((a, b) => rankVoice(b) - rankVoice(a) || a.name.localeCompare(b.name));
  const previous = state.prefs.voiceURI;
  voiceSelect.replaceChildren();
  if (!sorted.length) {
    voiceSelect.append(option("", "Default voice"));
    return;
  }
  if (!previous || !sorted.some((voice) => voice.voiceURI === previous)) {
    state.prefs.voiceURI = sorted[0].voiceURI;
  }
  for (const voice of sorted) {
    const label = `${voice.name} (${voice.lang})`;
    voiceSelect.append(option(voice.voiceURI, label));
  }
  voiceSelect.value = state.prefs.voiceURI;
}

function rankVoice(voice) {
  const name = `${voice.name} ${voice.voiceURI}`.toLowerCase();
  let score = 0;
  if (/^en([-_]|$)/i.test(voice.lang)) score += 40;
  if (/natural|neural|premium|enhanced/.test(name)) score += 30;
  if (/aria|jenny|guy|sara|tony|samantha|aaron|nicky/.test(name)) score += 8;
  if (voice.localService) score += 3;
  if (voice.default) score += 2;
  return score;
}

function selectedVoice() {
  if (!synth || !state.prefs.voiceURI) return null;
  return synth.getVoices().find((voice) => voice.voiceURI === state.prefs.voiceURI) || null;
}

function renderShell() {
  const open = Boolean(state.book);
  hero.hidden = open;
  library.hidden = open || state.saved.length === 0;
  reader.hidden = !open;
  libraryBtn.hidden = !open;
  if (!open) renderLibrary();
  else {
    renderChapters();
    renderPlayer();
  }
  renderBanner();
}

function renderLibrary() {
  libraryList.replaceChildren();
  const books = [...state.saved].sort((a, b) => b.savedAt - a.savedAt);
  for (const book of books) {
    const row = document.createElement("li");
    row.className = "book-row";
    const openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.className = "book-open";
    const title = document.createElement("strong");
    title.textContent = book.name;
    const when = document.createElement("span");
    when.textContent = book.savedAt ? `Saved ${new Date(book.savedAt).toLocaleDateString()}` : "Saved on this device";
    openBtn.append(title, when);
    openBtn.addEventListener("click", () => openRecord(book, { restore: true }));
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "book-remove";
    remove.textContent = "Remove";
    remove.setAttribute("aria-label", `Remove ${book.name}`);
    remove.addEventListener("click", () => removeBook(book.key));
    row.append(openBtn, remove);
    libraryList.append(row);
  }
}

function renderChapters() {
  if (!state.book) return;
  bookTitle.textContent = state.book.title;
  const count = state.book.chapters.length;
  const noun = state.book.mode === "pages" ? (count === 1 ? "page" : "pages") : (count === 1 ? "chapter" : "chapters");
  chapterCount.textContent = `${count} ${noun}`;
  chapterList.replaceChildren();
  state.book.chapters.forEach((chapter, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `chapter${index === state.chapterIndex ? " is-current" : ""}`;
    button.style.paddingLeft = `${12 + Math.min(chapter.depth, 4) * 16}px`;
    const name = document.createElement("span");
    name.className = "chapter-name";
    name.textContent = chapter.title;
    const page = document.createElement("span");
    page.className = "chapter-page";
    page.textContent = `p. ${chapter.page + 1}`;
    button.append(name, page);
    button.addEventListener("click", () => selectChapter(index));
    chapterList.append(button);
  });
  chapterList.querySelector(".is-current")?.scrollIntoView({ block: "nearest" });
}

function renderPlayer() {
  if (!state.book) return;
  const chapter = currentChapter();
  kicker.textContent = chapter ? `${chapter.title} · page ${chapter.page + 1}` : "";
  sentence.textContent = state.sentences[state.sentenceIndex] || emptySentence();
  const last = Math.max(0, state.sentences.length - 1);
  seek.max = String(last);
  seek.disabled = state.sentences.length === 0;
  if (!state.dragging) seek.value = String(clamp(state.sentenceIndex, 0, last));
  progressLabel.textContent = state.finished ? "End of chapter" : progressText(state.sentenceIndex);
  playBtn.innerHTML = state.playing ? PAUSE_ICON : PLAY_ICON;
  playBtn.setAttribute("aria-label", state.playing ? "Pause" : "Play");
  playBtn.setAttribute("aria-pressed", state.playing ? "true" : "false");
  prevBtn.disabled = state.chapterIndex <= 0;
  nextBtn.disabled = !state.book || state.chapterIndex >= state.book.chapters.length - 1;
  for (const button of rates.querySelectorAll("button")) {
    button.setAttribute("aria-pressed", Number(button.dataset.rate) === state.prefs.rate ? "true" : "false");
  }
  renderWake();
  const title = state.playing && chapter ? `${chapter.title} · Genius To Go` : "Genius To Go";
  if (document.title !== title) document.title = title;
}

function progressText(index) {
  if (!state.sentences.length) return "Nothing to read in this chapter";
  return `Sentence ${index + 1} of ${state.sentences.length}`;
}

function emptySentence() {
  return "This chapter has no text to read.";
}

function renderWake() {
  if (!state.book) {
    wakeNote.textContent = "";
    return;
  }
  if (state.wake) wakeNote.textContent = "Screen stays on while this chapter plays.";
  else wakeNote.textContent = "If the phone sleeps, set Auto-Lock to Never and turn Low Power Mode off.";
}

async function syncWake() {
  if (!state.playing || !("wakeLock" in navigator)) {
    renderWake();
    return;
  }
  try {
    state.wake = await navigator.wakeLock.request("screen");
    state.wake.addEventListener("release", () => {
      state.wake = null;
      renderWake();
    });
  } catch {
    state.wake = null;
  }
  renderWake();
}

function releaseWake() {
  const held = state.wake;
  state.wake = null;
  held?.release?.().catch(() => {});
}

function showLibrary() {
  pause();
  state.book = null;
  clearBanner();
  renderShell();
  document.title = "Genius To Go";
}

async function removeBook(key) {
  const database = await openDb();
  await request(database.transaction("books", "readwrite").objectStore("books").delete(key));
  delete state.prefs.positions[key];
  if (state.prefs.lastKey === key) state.prefs.lastKey = "";
  state.saved = await loadSaved();
  await savePrefs();
  renderShell();
}

function currentChapter() {
  return state.book?.chapters[state.chapterIndex] || null;
}

function setBanner(message, isError = false) {
  state.banner = message;
  state.bannerError = isError;
  renderBanner();
}

function clearBanner() {
  state.banner = "";
  state.bannerError = false;
  renderBanner();
}

function renderBanner() {
  banner.hidden = !state.banner;
  banner.textContent = state.banner;
  banner.classList.toggle("is-error", state.bannerError);
}

function say(message) {
  if (status.textContent !== message) status.textContent = message;
}

function onKeydown(event) {
  if (event.code !== "Space" || !state.book) return;
  const tag = document.activeElement?.tagName;
  if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA" || tag === "BUTTON") return;
  event.preventDefault();
  if (state.playing) pause();
  else play();
}

function option(value, label) {
  const node = document.createElement("option");
  node.value = value;
  node.textContent = label;
  return node;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function persistSoon() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(persistNow, 200);
}

async function persistNow() {
  if (!state.book) {
    await savePrefs();
    return;
  }
  state.prefs.lastKey = state.book.key;
  state.prefs.positions[state.book.key] = {
    chapterIndex: state.chapterIndex,
    sentenceIndex: state.sentenceIndex,
  };
  await savePrefs();
}

function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open("genius-to-go", 1);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains("books")) database.createObjectStore("books", { keyPath: "key" });
        if (!database.objectStoreNames.contains("prefs")) database.createObjectStore("prefs");
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  return dbPromise;
}

function request(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function loadPrefs() {
  const database = await openDb();
  const stored = await request(database.transaction("prefs").objectStore("prefs").get("main"));
  return stored || {};
}

async function savePrefs() {
  try {
    const database = await openDb();
    await request(database.transaction("prefs", "readwrite").objectStore("prefs").put(state.prefs, "main"));
  } catch {
    // Private mode can refuse storage. Reading still works for this visit.
  }
}

async function loadSaved() {
  const database = await openDb();
  const books = await request(database.transaction("books").objectStore("books").getAll());
  return books || [];
}

async function rememberBook(book) {
  try {
    const database = await openDb();
    const storeName = "books";
    const existing = await loadSaved();
    const next = { ...book, savedAt: Date.now() };
    const transaction = database.transaction(storeName, "readwrite");
    transaction.objectStore(storeName).put(next);
    const overflow = [...existing.filter((item) => item.key !== book.key), next]
      .sort((a, b) => a.savedAt - b.savedAt);
    while (overflow.length > 5) {
      const oldest = overflow.shift();
      transaction.objectStore(storeName).delete(oldest.key);
    }
    await new Promise((resolve, reject) => {
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
    });
  } catch {
    setBanner("This book will play now, and this browser did not keep a copy for later.");
  }
}
