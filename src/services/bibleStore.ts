export interface BibleBook {
  abbrev: string;
  name: string;
  chapters: string[][];
}

export interface BibleBookMeta {
  abbrev: string;
  name: string;
  chapterCount: number;
}

export interface BibleSearchMatch {
  bookIndex: number;
  bookName: string;
  chapterIndex: number;
  verseIndex: number;
  text: string;
}

interface FlatVerseEntry {
  b: number;
  bookName: string;
  c: number;
  v: number;
  text: string;
  lower: string;
}

const BIBLE_DB_NAME = 'KristuMuNyimboBibleDB';
const BIBLE_DB_VERSION = 1;
const BIBLE_STORE_NAME = 'versions';

const fullBibleCache: Record<string, BibleBook[]> = {};
const partialBibleCache: Record<string, BibleBook[]> = {};
const loadedBooksTracker: Record<string, Set<number>> = {};
const fullLoadPromises: Partial<Record<string, Promise<BibleBook[]>>> = {};
const searchIndexCache: Record<string, FlatVerseEntry[]> = {};

let bibleDbPromise: Promise<IDBDatabase> | null = null;

function openBibleDB(): Promise<IDBDatabase> {
  if (bibleDbPromise) return bibleDbPromise;

  bibleDbPromise = new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }

    try {
      const req = window.indexedDB.open(BIBLE_DB_NAME, BIBLE_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(BIBLE_STORE_NAME)) {
          db.createObjectStore(BIBLE_STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    } catch (err) {
      reject(err);
    }
  });

  return bibleDbPromise;
}

async function getStoredBibleVersion(versionId: string): Promise<BibleBook[] | null> {
  try {
    const db = await openBibleDB();
    return await new Promise((resolve) => {
      const tx = db.transaction(BIBLE_STORE_NAME, 'readonly');
      const store = tx.objectStore(BIBLE_STORE_NAME);
      const req = store.get(versionId);
      req.onsuccess = () => {
        const record = req.result as { id: string; books: BibleBook[] } | undefined;
        if (record && Array.isArray(record.books) && record.books.length === 66) {
          resolve(record.books);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function saveStoredBibleVersion(versionId: string, books: BibleBook[]): Promise<void> {
  try {
    const db = await openBibleDB();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(BIBLE_STORE_NAME, 'readwrite');
      const store = tx.objectStore(BIBLE_STORE_NAME);
      store.put({ id: versionId, books, savedAt: Date.now() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Non-fatal if IndexedDB quota is constrained
  }
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs: number): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('text/html')) {
      throw new Error('Unexpected HTML response instead of JSON');
    }
    return (await res.json()) as T;
  } finally {
    window.clearTimeout(timer);
  }
}

function buildSearchIndex(versionId: string, books: BibleBook[]): FlatVerseEntry[] {
  if (searchIndexCache[versionId]) {
    return searchIndexCache[versionId];
  }

  const entries: FlatVerseEntry[] = [];
  for (let b = 0; b < books.length; b++) {
    const book = books[b];
    if (!book || !Array.isArray(book.chapters)) continue;
    for (let c = 0; c < book.chapters.length; c++) {
      const verses = book.chapters[c];
      if (!Array.isArray(verses)) continue;
      for (let v = 0; v < verses.length; v++) {
        const text = verses[v];
        if (!text) continue;
        entries.push({
          b,
          bookName: book.name,
          c,
          v,
          text,
          lower: text.toLowerCase(),
        });
      }
    }
  }

  searchIndexCache[versionId] = entries;
  return entries;
}

export function isFullBibleReady(versionId: string): boolean {
  return Boolean(fullBibleCache[versionId]);
}

export function isBibleBookReady(versionId: string, bookIdx: number): boolean {
  if (fullBibleCache[versionId]) return true;
  return Boolean(loadedBooksTracker[versionId]?.has(bookIdx));
}

export function getCachedBibleBooks(versionId: string): BibleBook[] | null {
  return fullBibleCache[versionId] || partialBibleCache[versionId] || null;
}

export async function loadBibleInitial(
  versionId: string,
  initialBookIdx: number,
  fullDataUrl: string
): Promise<{ books: BibleBook[]; isFull: boolean }> {
  if (fullBibleCache[versionId]) {
    buildSearchIndex(versionId, fullBibleCache[versionId]);
    return { books: fullBibleCache[versionId], isFull: true };
  }

  // Fast local IndexedDB hit (works instantly offline after first load)
  const stored = await getStoredBibleVersion(versionId);
  if (stored) {
    fullBibleCache[versionId] = stored;
    partialBibleCache[versionId] = stored;
    loadedBooksTracker[versionId] = new Set(stored.map((_, idx) => idx));
    buildSearchIndex(versionId, stored);
    return { books: stored, isFull: true };
  }

  const safeBookIdx = Math.max(0, Math.min(65, initialBookIdx));

  // If we already have partial books + this specific book loaded, return immediately
  if (partialBibleCache[versionId] && loadedBooksTracker[versionId]?.has(safeBookIdx)) {
    return { books: partialBibleCache[versionId], isFull: false };
  }

  // Fast progressive path: fetch ~3.5KB meta.json + ~30KB active book JSON in parallel
  try {
    const [meta, activeBook] = await Promise.all([
      fetchJsonWithTimeout<BibleBookMeta[]>(`/data/bible/${versionId}/meta.json`, 10000),
      fetchJsonWithTimeout<BibleBook>(`/data/bible/${versionId}/${safeBookIdx}.json`, 10000),
    ]);

    if (Array.isArray(meta) && meta.length === 66 && activeBook && Array.isArray(activeBook.chapters)) {
      const existing = partialBibleCache[versionId];
      const tracker = loadedBooksTracker[versionId] || new Set<number>();

      const sparseBooks: BibleBook[] = meta.map((m, idx) => {
        if (idx === safeBookIdx) return activeBook;
        if (existing && existing[idx] && tracker.has(idx)) return existing[idx];
        return {
          abbrev: m.abbrev,
          name: m.name,
          chapters: Array.from({ length: m.chapterCount }, () => [] as string[]),
        };
      });

      tracker.add(safeBookIdx);
      loadedBooksTracker[versionId] = tracker;
      partialBibleCache[versionId] = sparseBooks;

      return { books: sparseBooks, isFull: false };
    }
  } catch {
    // Fall through to full JSON load below
  }

  // Fallback to full monolithic JSON if split files unavailable
  const full = await ensureFullBibleLoaded(versionId, fullDataUrl);
  return { books: full, isFull: true };
}

export async function loadBibleBook(
  versionId: string,
  targetBookIdx: number,
  fullDataUrl: string
): Promise<BibleBook[]> {
  if (fullBibleCache[versionId]) {
    return fullBibleCache[versionId];
  }

  const safeIdx = Math.max(0, Math.min(65, targetBookIdx));
  if (partialBibleCache[versionId] && loadedBooksTracker[versionId]?.has(safeIdx)) {
    return partialBibleCache[versionId];
  }

  try {
    const bookData = await fetchJsonWithTimeout<BibleBook>(
      `/data/bible/${versionId}/${safeIdx}.json`,
      10000
    );

    if (bookData && Array.isArray(bookData.chapters)) {
      const current = partialBibleCache[versionId];
      if (current && current.length === 66) {
        const nextBooks = [...current];
        nextBooks[safeIdx] = bookData;
        partialBibleCache[versionId] = nextBooks;
        if (!loadedBooksTracker[versionId]) {
          loadedBooksTracker[versionId] = new Set<number>();
        }
        loadedBooksTracker[versionId].add(safeIdx);
        return nextBooks;
      }
    }
  } catch {
    // Fallback to full Bible fetch
  }

  return ensureFullBibleLoaded(versionId, fullDataUrl);
}

export function ensureFullBibleLoaded(
  versionId: string,
  fullDataUrl: string
): Promise<BibleBook[]> {
  if (fullBibleCache[versionId]) {
    buildSearchIndex(versionId, fullBibleCache[versionId]);
    return Promise.resolve(fullBibleCache[versionId]);
  }

  const existingPromise = fullLoadPromises[versionId];
  if (existingPromise) {
    return existingPromise;
  }

  const promise = (async () => {
    try {
      const data = await fetchJsonWithTimeout<BibleBook[]>(fullDataUrl, 25000);
      if (!Array.isArray(data) || data.length === 0) {
        throw new Error('Invalid Bible payload');
      }

      fullBibleCache[versionId] = data;
      partialBibleCache[versionId] = data;
      loadedBooksTracker[versionId] = new Set(data.map((_, idx) => idx));
      buildSearchIndex(versionId, data);
      void saveStoredBibleVersion(versionId, data);

      return data;
    } finally {
      delete fullLoadPromises[versionId];
    }
  })();

  fullLoadPromises[versionId] = promise;
  return promise;
}

export function searchBibleFast(
  versionId: string,
  books: BibleBook[],
  rawQuery: string,
  limit = 60
): BibleSearchMatch[] {
  const clean = rawQuery.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!clean) return [];

  const index = buildSearchIndex(versionId, books);
  const exactMatches: BibleSearchMatch[] = [];
  const tokenMatches: BibleSearchMatch[] = [];

  const tokens = clean.split(' ').filter((t) => t.length > 0);
  const isMultiWord = tokens.length > 1;

  for (let i = 0; i < index.length; i++) {
    const entry = index[i];
    if (entry.lower.includes(clean)) {
      exactMatches.push({
        bookIndex: entry.b,
        bookName: entry.bookName,
        chapterIndex: entry.c,
        verseIndex: entry.v,
        text: entry.text,
      });
      if (exactMatches.length >= limit) break;
    } else if (isMultiWord && exactMatches.length + tokenMatches.length < limit) {
      let allPresent = true;
      for (let t = 0; t < tokens.length; t++) {
        if (!entry.lower.includes(tokens[t])) {
          allPresent = false;
          break;
        }
      }
      if (allPresent) {
        tokenMatches.push({
          bookIndex: entry.b,
          bookName: entry.bookName,
          chapterIndex: entry.c,
          verseIndex: entry.v,
          text: entry.text,
        });
      }
    }
  }

  if (exactMatches.length >= limit) {
    return exactMatches.slice(0, limit);
  }
  return [...exactMatches, ...tokenMatches].slice(0, limit);
}
