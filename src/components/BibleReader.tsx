import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  BookOpen,
  Search,
  ChevronLeft,
  ChevronRight,
  Copy,
  Check,
  X,
  ArrowLeft,
  Highlighter,
  Share2,
  Monitor,
} from 'lucide-react';
import { getStoredUsageMode, UsageModePreference } from '../utils/typography';
import {
  getLiveProjectorState,
  LiveProjectorState,
  projectBibleVerse,
  subscribeLiveProjector,
} from '../utils/projectorBus';
import { getSafeHighlightSegments } from '../utils/searchSanitizer';
import {
  BibleBook,
  BibleSearchMatch,
  ensureFullBibleLoaded,
  getCachedBibleBooks,
  isBibleBookReady,
  isFullBibleReady,
  loadBibleBook,
  loadBibleInitial,
  searchBibleFast,
} from '../services/bibleStore';

export type { BibleBook };

export interface BibleVersionOption {
  id: string;
  label: string;
  fullName: string;
  dataUrl: string;
  available: boolean;
}

export const BIBLE_VERSIONS: BibleVersionOption[] = [
  {
    id: 'kjv',
    label: 'KJV',
    fullName: 'King James Version',
    dataUrl: '/data/bible/kjv.json',
    available: true,
  },
  {
    id: 'esv',
    label: 'ESV',
    fullName: 'English Standard Version',
    dataUrl: '/data/bible/esv.json',
    available: true,
  },
  {
    id: 'gnt',
    label: 'GNT',
    fullName: 'Good News Bible',
    dataUrl: '/data/bible/gnt.json',
    available: true,
  },
  {
    id: 'bemba',
    label: 'Bemba',
    fullName: 'Ishiwi Lyakwa Lesa',
    dataUrl: '/data/bible/bemba.json',
    available: true,
  },
];

// Canonical English + Bemba book aliases indexed 0..65 so reference jumps work in any language
const BOOK_SEARCH_ALIASES: string[][] = [
  ['genesis', 'gen', 'gn', 'ukutendeka'],
  ['exodus', 'exod', 'ex', 'ukufuma'],
  ['leviticus', 'lev', 'lv', 'ubwina lebi', 'abena lebi', 'abena levi'],
  ['numbers', 'num', 'nm', 'impendwa', 'numeri'],
  ['deuteronomy', 'deut', 'dt', 'amalango', 'amafunde'],
  ['joshua', 'josh', 'js', 'yoshua'],
  ['judges', 'judg', 'jz', 'abapingushi', 'bapingushi'],
  ['ruth', 'rt', 'ruti'],
  ['1 samuel', '1 sam', '1 sm', '1 samwele'],
  ['2 samuel', '2 sam', '2 sm', '2 samwele'],
  ['1 kings', '1 kgs', '1 rs', '1 ishamfumu', '1 bakamfumu'],
  ['2 kings', '2 kgs', '2 rs', '2 ishamfumu', '2 bakamfumu'],
  ['1 chronicles', '1 chr', '1 cr', '1 imilandu'],
  ['2 chronicles', '2 chr', '2 cr', '2 imilandu'],
  ['ezra', 'ed', 'esira'],
  ['nehemiah', 'neh', 'ne', 'nehemia'],
  ['esther', 'est', 'et', 'esita', 'esta'],
  ['job', 'jó', 'yobo'],
  ['psalms', 'psalm', 'ps', 'sl', 'amalumbo', 'ilumbo'],
  ['proverbs', 'prov', 'pv', 'amapinda'],
  ['ecclesiastes', 'eccl', 'ec', 'kasambilisha', 'kasambilizya'],
  ['song of solomon', 'song of songs', 'song', 'ct', 'ulwimbo lwa nyimbo', 'olwimbo'],
  ['isaiah', 'isa', 'is', 'esaya', 'yesaya'],
  ['jeremiah', 'jer', 'jr', 'yeremia', 'yeremiya'],
  ['lamentations', 'lam', 'lm', 'ukulila', 'inyimbo sha bulanda'],
  ['ezekiel', 'ezek', 'ez', 'esekiele'],
  ['daniel', 'dan', 'dn', 'daniele', 'danieli'],
  ['hosea', 'hos', 'os'],
  ['joel', 'jl', 'yoele'],
  ['amos', 'am', 'amose'],
  ['obadiah', 'obad', 'ob', 'obadia'],
  ['jonah', 'jon', 'jn', 'yona'],
  ['micah', 'mic', 'mq', 'mika', 'mikaya'],
  ['nahum', 'nah', 'na', 'nahumu'],
  ['habakkuk', 'hab', 'hc', 'habakuki'],
  ['zephaniah', 'zeph', 'sf', 'sefania'],
  ['haggai', 'hag', 'ag', 'hagai'],
  ['zechariah', 'zech', 'zc', 'sekaria', 'zakaria'],
  ['malachi', 'mal', 'ml', 'malaki'],
  ['matthew', 'matt', 'mt', 'mateo', 'matayo'],
  ['mark', 'mk', 'mc', 'marko'],
  ['luke', 'lk', 'lc', 'luka'],
  ['john', 'jn', 'jo', 'yoani', 'yohane'],
  ['acts', 'atos', 'imilimo'],
  ['romans', 'rom', 'rm', 'abena roma', 'abaroma'],
  ['1 corinthians', '1 cor', '1 co', '1 abena korinti', '1 abakorinti'],
  ['2 corinthians', '2 cor', '2 co', '2 abena korinti', '2 abakorinti', '2 abakorinto'],
  ['galatians', 'gal', 'gl', 'abena galatia', 'abagalatia'],
  ['ephesians', 'eph', 'ef', 'abena efese', 'abaefeso', 'efese'],
  ['philippians', 'phil', 'fp', 'abena filipi', 'abafilipi', 'filipi'],
  ['colossians', 'col', 'cl', 'abena kolose', 'abakolose', 'kolose'],
  ['1 thessalonians', '1 thess', '1 ts', '1 abena tesalonika', '1 abatesalonika'],
  ['2 thessalonians', '2 thess', '2 ts', '2 abena tesalonika', '2 abatesalonika'],
  ['1 timothy', '1 tim', '1 tm', '1 timote', '1 timoteo'],
  ['2 timothy', '2 tim', '2 tm', '2 timote', '2 timoteo'],
  ['titus', 'tit', 'tt', 'tito'],
  ['philemon', 'phlm', 'fm', 'filemone'],
  ['hebrews', 'heb', 'hb', 'abahebere', 'abena hebere', 'abahebri', 'ahebere'],
  ['james', 'jas', 'tg', 'yakobo'],
  ['1 peter', '1 pet', '1 pe', '1 petro', '1 petelo'],
  ['2 peter', '2 pet', '2 pe', '2 petro', '2 petelo'],
  ['1 john', '1 jn', '1 jo', '1 yoani', '1 yohane'],
  ['2 john', '2 jn', '2 jo', '2 yoani', '2 yohane'],
  ['3 john', '3 jn', '3 jo', '3 yoani', '3 yohane'],
  ['jude', 'jd', 'yuda'],
  ['revelation', 'rev', 'ap', 'ukusokolola', 'ubusokololo'],
];

type SearchMatch = BibleSearchMatch;

interface BibleReaderProps {
  onBackToHymns: () => void;
  initialQuery?: string;
}

const OLD_TESTAMENT_COUNT = 39;
const MAX_SELECTED_VERSES = 10;
const STORAGE_BOOK_KEY = 'hymnal_bible_book_idx';
const STORAGE_CHAPTER_KEY = 'hymnal_bible_chapter_idx';
const STORAGE_VERSION_KEY = 'hymnal_bible_version';
const STORAGE_HIGHLIGHTS_KEY = 'hymnal_bible_highlights';

function formatVerseRanges(nums: number[]): string {
  if (nums.length === 0) return '';
  const sorted = [...nums].sort((a, b) => a - b);
  const ranges: string[] = [];
  let start = sorted[0];
  let end = sorted[0];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] === end + 1) {
      end = sorted[i];
    } else {
      ranges.push(start === end ? `${start}` : `${start}–${end}`);
      start = sorted[i];
      end = sorted[i];
    }
  }
  ranges.push(start === end ? `${start}` : `${start}–${end}`);
  return ranges.join(', ');
}

type HighlightColorId = 'amber' | 'emerald' | 'sky' | 'rose';

const HIGHLIGHT_COLORS: {
  id: HighlightColorId;
  label: string;
  swatchClass: string;
  rowClass: string;
}[] = [
  {
    id: 'amber',
    label: 'Gold',
    swatchClass: 'bg-amber-300 dark:bg-amber-600 border-amber-500',
    rowClass: 'bg-amber-100/80 dark:bg-amber-900/35',
  },
  {
    id: 'emerald',
    label: 'Green',
    swatchClass: 'bg-emerald-300 dark:bg-emerald-600 border-emerald-500',
    rowClass: 'bg-emerald-100/75 dark:bg-emerald-900/35',
  },
  {
    id: 'sky',
    label: 'Blue',
    swatchClass: 'bg-sky-300 dark:bg-sky-600 border-sky-500',
    rowClass: 'bg-sky-100/75 dark:bg-sky-900/35',
  },
  {
    id: 'rose',
    label: 'Rose',
    swatchClass: 'bg-rose-300 dark:bg-rose-600 border-rose-500',
    rowClass: 'bg-rose-100/75 dark:bg-rose-900/35',
  },
];

export const BibleReader: React.FC<BibleReaderProps> = ({
  onBackToHymns,
  initialQuery = '',
}) => {
  const [selectedVersion, setSelectedVersion] = useState<string>(() => {
    try {
      return localStorage.getItem(STORAGE_VERSION_KEY) || 'kjv';
    } catch {
      return 'kjv';
    }
  });

  const [books, setBooks] = useState<BibleBook[] | null>(() =>
    getCachedBibleBooks(
      (() => {
        try {
          return localStorage.getItem(STORAGE_VERSION_KEY) || 'kjv';
        } catch {
          return 'kjv';
        }
      })()
    )
  );
  const [isLoading, setIsLoading] = useState<boolean>(books === null);
  const [isLoadingBook, setIsLoadingBook] = useState<boolean>(false);
  const [isFullReady, setIsFullReady] = useState<boolean>(false);
  const [isSearching, setIsSearching] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState<number>(0);

  const [bookIdx, setBookIdx] = useState<number>(() => {
    try {
      const saved = parseInt(localStorage.getItem(STORAGE_BOOK_KEY) || '0', 10);
      return isNaN(saved) || saved < 0 || saved > 65 ? 0 : saved;
    } catch {
      return 0;
    }
  });

  const [chapterIdx, setChapterIdx] = useState<number>(() => {
    try {
      const saved = parseInt(localStorage.getItem(STORAGE_CHAPTER_KEY) || '0', 10);
      return isNaN(saved) || saved < 0 ? 0 : saved;
    } catch {
      return 0;
    }
  });

  const [highlightedVerse, setHighlightedVerse] = useState<number | null>(null);
  const [selectedVerses, setSelectedVerses] = useState<number[]>([]);
  const [savedHighlights, setSavedHighlights] = useState<Record<string, HighlightColorId>>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_HIGHLIGHTS_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });
  const [searchInput, setSearchInput] = useState<string>(initialQuery);
  const [searchResults, setSearchResults] = useState<SearchMatch[] | null>(null);
  const [isCopied, setIsCopied] = useState<boolean>(false);
  const [isShared, setIsShared] = useState<boolean>(false);
  const [selectionNotice, setSelectionNotice] = useState<string | null>(null);
  const [showBookPicker, setShowBookPicker] = useState<boolean>(false);
  const [testamentFilter, setTestamentFilter] = useState<'all' | 'ot' | 'nt'>('all');
  const [usageMode, setUsageMode] = useState<UsageModePreference>(() => getStoredUsageMode());
  const [liveState, setLiveState] = useState<LiveProjectorState>(() => getLiveProjectorState());
  const highlightedVerseRef = useRef<HTMLDivElement | null>(null);
  const bookIdxRef = useRef<number>(bookIdx);
  bookIdxRef.current = bookIdx;

  const versionInfo = useMemo(
    () => BIBLE_VERSIONS.find((v) => v.id === selectedVersion) || BIBLE_VERSIONS[0],
    [selectedVersion]
  );

  // Fast progressive Bible load: opens current book in ~20-50ms, then hydrates full Bible + search index in background
  useEffect(() => {
    let mounted = true;
    const cached = getCachedBibleBooks(versionInfo.id);
    if (cached && isBibleBookReady(versionInfo.id, bookIdxRef.current)) {
      setBooks(cached);
      setIsLoading(false);
      setIsFullReady(isFullBibleReady(versionInfo.id));
      setLoadError(null);
    } else {
      // Clear stale books from previous version so old book title never flashes under new version
      setBooks(null);
      setIsLoading(true);
      setIsFullReady(false);
      setLoadError(null);
    }

    loadBibleInitial(versionInfo.id, bookIdxRef.current, versionInfo.dataUrl)
      .then(({ books: initialBooks, isFull }) => {
        if (!mounted) return;
        setBooks(initialBooks);
        setIsFullReady(isFull);
        setIsLoading(false);
        setLoadError(null);

        if (!isFull) {
          ensureFullBibleLoaded(versionInfo.id, versionInfo.dataUrl)
            .then((fullBooks) => {
              if (!mounted) return;
              setBooks(fullBooks);
              setIsFullReady(true);
            })
            .catch(() => {
              // Active book is already readable; full search/offline cache will retry if needed
            });
        }
      })
      .catch(() => {
        if (!mounted) return;
        setLoadError(
          `Unable to load ${versionInfo.fullName} (${versionInfo.label}). Please check your connection and try again.`
        );
        setIsLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, [versionInfo.id, versionInfo.dataUrl, versionInfo.fullName, versionInfo.label, reloadNonce]);

  // Ensure the selected book is loaded on demand if user jumps before background full-Bible hydration completes
  useEffect(() => {
    if (!books || isLoading || isBibleBookReady(versionInfo.id, bookIdx)) {
      setIsLoadingBook(false);
      return;
    }

    let mounted = true;
    setIsLoadingBook(true);
    loadBibleBook(versionInfo.id, bookIdx, versionInfo.dataUrl)
      .then((updatedBooks) => {
        if (!mounted) return;
        setBooks(updatedBooks);
        setIsFullReady(isFullBibleReady(versionInfo.id));
        setIsLoadingBook(false);
      })
      .catch(() => {
        if (!mounted) return;
        setIsLoadingBook(false);
        setLoadError(
          `Unable to load ${books[bookIdx]?.name || 'this book'} in ${versionInfo.label}. Please check your connection.`
        );
      });

    return () => {
      mounted = false;
    };
  }, [bookIdx, books, isLoading, versionInfo.id, versionInfo.dataUrl, versionInfo.label]);

  // Persist current reading position
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_BOOK_KEY, String(bookIdx));
      localStorage.setItem(STORAGE_CHAPTER_KEY, String(chapterIdx));
      localStorage.setItem(STORAGE_VERSION_KEY, selectedVersion);
    } catch {
      // ignore
    }
  }, [bookIdx, chapterIdx, selectedVersion]);

  // Sync Bible version & highlights when changed from Settings
  useEffect(() => {
    const handleBibleSettingsChange = () => {
      try {
        const storedVer = localStorage.getItem(STORAGE_VERSION_KEY);
        if (storedVer && BIBLE_VERSIONS.some((v) => v.id === storedVer)) {
          setSelectedVersion(storedVer);
        }
        const rawHighlights = localStorage.getItem(STORAGE_HIGHLIGHTS_KEY);
        setSavedHighlights(rawHighlights ? JSON.parse(rawHighlights) : {});
      } catch {
        // ignore storage errors
      }
    };
    window.addEventListener('hymnal-bible-settings-change', handleBibleSettingsChange);

    const handleGlobalSettingsChange = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (detail?.usageMode === 'projector' || detail?.usageMode === 'personal') {
        setUsageMode(detail.usageMode as UsageModePreference);
      }
    };
    window.addEventListener('hymnal-settings-change', handleGlobalSettingsChange);

    const unsubscribeLive = subscribeLiveProjector((next) => {
      setLiveState(next);
    });

    return () => {
      window.removeEventListener('hymnal-bible-settings-change', handleBibleSettingsChange);
      window.removeEventListener('hymnal-settings-change', handleGlobalSettingsChange);
      unsubscribeLive();
    };
  }, []);

  const currentBook = books ? books[bookIdx] || books[0] : null;
  const safeChapterIdx =
    currentBook && chapterIdx < currentBook.chapters.length ? chapterIdx : 0;
  const currentVerses = currentBook ? currentBook.chapters[safeChapterIdx] || [] : [];

  // Smoothly scroll jumped/searched verse into view once chapter renders
  useEffect(() => {
    if (isLoading || searchResults || highlightedVerse === null) return;
    const rafId = requestAnimationFrame(() => {
      highlightedVerseRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    return () => cancelAnimationFrame(rafId);
  }, [highlightedVerse, bookIdx, safeChapterIdx, isLoading, searchResults]);

  const handleSelectBook = (idx: number) => {
    setBookIdx(idx);
    setChapterIdx(0);
    setHighlightedVerse(null);
    setSelectedVerses([]);
    setSearchResults(null);
    setShowBookPicker(false);
  };

  const handleSelectChapter = (chIdx: number) => {
    setChapterIdx(chIdx);
    setHighlightedVerse(null);
    setSelectedVerses([]);
    setSearchResults(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handlePrevChapter = () => {
    if (!books) return;
    if (safeChapterIdx > 0) {
      handleSelectChapter(safeChapterIdx - 1);
    } else if (bookIdx > 0) {
      const prevBook = books[bookIdx - 1];
      setBookIdx(bookIdx - 1);
      setChapterIdx(prevBook.chapters.length - 1);
      setHighlightedVerse(null);
      setSelectedVerses([]);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleNextChapter = () => {
    if (!books || !currentBook) return;
    if (safeChapterIdx < currentBook.chapters.length - 1) {
      handleSelectChapter(safeChapterIdx + 1);
    } else if (bookIdx < books.length - 1) {
      setBookIdx(bookIdx + 1);
      setChapterIdx(0);
      setHighlightedVerse(null);
      setSelectedVerses([]);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const parsedRefSuggestion = useMemo(() => {
    if (!books) return null;
    const raw = searchInput.trim();
    if (!raw) return null;

    // Normalize punctuation ("Ps. 23:1", "1John 4:8", "John 3 16")
    const normalized = raw
      .replace(/[.]/g, ' ')
      .replace(/^([1-3])([a-zA-Z])/, '$1 $2')
      .replace(/\s+/g, ' ')
      .trim();

    const refMatch = normalized.match(
      /^([1-3]?\s*[a-zA-Z]+(?:\s+[a-zA-Z]+)*)\s+(\d+)(?:[:\s](\d+))?$/
    );
    if (!refMatch) return null;

    const [, bookQuery, chapStr, verseStr] = refMatch;
    const bq = bookQuery.toLowerCase().trim().replace(/\s+/g, ' ');

    let matchedBookIdx = books.findIndex((b, idx) => {
      const nameLower = b.name.toLowerCase();
      const aliases = BOOK_SEARCH_ALIASES[idx] || [];
      return (
        nameLower === bq ||
        b.abbrev.toLowerCase() === bq ||
        aliases.some((alias) => alias === bq)
      );
    });

    if (matchedBookIdx < 0 && bq.length >= 2) {
      matchedBookIdx = books.findIndex((b, idx) => {
        const nameLower = b.name.toLowerCase();
        if (
          nameLower.startsWith(bq) ||
          (nameLower.length >= 4 && bq.startsWith(nameLower)) ||
          (bq.startsWith('song') && nameLower.startsWith('song'))
        ) {
          return true;
        }
        const aliases = BOOK_SEARCH_ALIASES[idx] || [];
        return aliases.some(
          (alias) => alias.startsWith(bq) || (alias.length >= 5 && bq.startsWith(alias))
        );
      });
    }

    if (matchedBookIdx < 0) return null;
    const targetBook = books[matchedBookIdx];
    const ch = Math.max(0, Math.min(targetBook.chapters.length - 1, parseInt(chapStr, 10) - 1));
    const targetVerse = verseStr ? Math.max(1, parseInt(verseStr, 10)) : null;
    return {
      bookIdx: matchedBookIdx,
      bookName: targetBook.name,
      chapterIdx: ch,
      verseNum: targetVerse,
    };
  }, [books, searchInput]);

  // Live instant keyword search once full Bible index is ready (>= 3 chars)
  useEffect(() => {
    if (!books || !isFullReady) return;
    const raw = searchInput.trim();
    if (!raw) {
      setSearchResults(null);
      return;
    }
    if (parsedRefSuggestion || raw.length < 3) {
      return;
    }
    const timer = window.setTimeout(() => {
      const matches = searchBibleFast(versionInfo.id, books, raw, 60);
      setSearchResults(matches);
    }, 110);
    return () => window.clearTimeout(timer);
  }, [searchInput, books, isFullReady, parsedRefSuggestion, versionInfo.id]);

  const jumpToParsedRef = (ref: NonNullable<typeof parsedRefSuggestion>) => {
    setBookIdx(ref.bookIdx);
    setChapterIdx(ref.chapterIdx);
    setHighlightedVerse(ref.verseNum);
    setSelectedVerses([]);
    setSearchResults(null);
    setShowBookPicker(false);
  };

  const handleSearchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!books) return;
    const raw = searchInput.trim();
    if (!raw) {
      setSearchResults(null);
      return;
    }

    if (parsedRefSuggestion) {
      jumpToParsedRef(parsedRefSuggestion);
      return;
    }

    let searchableBooks = books;
    if (!isFullBibleReady(versionInfo.id)) {
      setIsSearching(true);
      try {
        searchableBooks = await ensureFullBibleLoaded(versionInfo.id, versionInfo.dataUrl);
        setBooks(searchableBooks);
        setIsFullReady(true);
      } catch {
        setIsSearching(false);
        return;
      }
      setIsSearching(false);
    }

    const matches = searchBibleFast(versionInfo.id, searchableBooks, raw, 60);
    setSearchResults(matches);
  };

  const showNotice = (msg: string) => {
    setSelectionNotice(msg);
    setTimeout(() => setSelectionNotice((prev) => (prev === msg ? null : prev)), 2200);
  };

  const handleToggleMarkVerse = (verseNum: number) => {
    setIsCopied(false);
    setIsShared(false);
    setSelectedVerses((prev) => {
      if (prev.includes(verseNum)) {
        return prev.filter((v) => v !== verseNum);
      }
      if (prev.length >= MAX_SELECTED_VERSES) {
        showNotice(`Maximum ${MAX_SELECTED_VERSES} verses can be marked at once`);
        return prev;
      }
      return [...prev, verseNum].sort((a, b) => a - b);
    });
  };

  const handleApplyHighlight = (color: HighlightColorId | null) => {
    if (selectedVerses.length === 0) return;
    setSavedHighlights((prev) => {
      const next = { ...prev };
      for (const verseNum of selectedVerses) {
        const key = `${bookIdx}-${safeChapterIdx}-${verseNum}`;
        if (color === null) {
          delete next[key];
        } else {
          next[key] = color;
        }
      }
      try {
        localStorage.setItem(STORAGE_HIGHLIGHTS_KEY, JSON.stringify(next));
      } catch {
        // ignore storage quota
      }
      return next;
    });
    // Dismiss options immediately after highlighting/clearing
    setSelectedVerses([]);
    setSelectionNotice(null);
    setIsCopied(false);
    setIsShared(false);
  };

  const buildSelectedPayload = () => {
    if (!currentBook || selectedVerses.length === 0) return null;
    const sorted = [...selectedVerses].sort((a, b) => a - b);
    const citation = `${currentBook.name} ${safeChapterIdx + 1}:${formatVerseRanges(sorted)} (${versionInfo.label})`;
    if (sorted.length === 1) {
      const text = (currentVerses[sorted[0] - 1] || '').trim() || '—';
      return { citation, body: `"${text}" — ${citation}` };
    }
    const lines = sorted.map((vNum) => `${vNum} ${(currentVerses[vNum - 1] || '').trim() || '—'}`);
    return { citation, body: `${lines.join('\n')}\n— ${citation}` };
  };

  const handleCopySelected = () => {
    const payload = buildSelectedPayload();
    if (!payload) return;
    navigator.clipboard?.writeText(payload.body).catch(() => {});
    setIsCopied(true);
    setTimeout(() => setIsCopied(false), 1800);
  };

  const handleShareSelected = async () => {
    const payload = buildSelectedPayload();
    if (!payload) return;

    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({
          title: payload.citation,
          text: payload.body,
        });
        return;
      } catch {
        // Fallback to copy if share cancelled or unavailable
      }
    }

    navigator.clipboard?.writeText(payload.body).catch(() => {});
    setIsShared(true);
    setTimeout(() => setIsShared(false), 1800);
  };

  const anySelectedHighlighted = selectedVerses.some(
    (vNum) => Boolean(savedHighlights[`${bookIdx}-${safeChapterIdx}-${vNum}`])
  );

  const handleOpenProjector = (startVerse?: number) => {
    if (usageMode !== 'projector' || !currentBook || currentVerses.length === 0) return;
    const candidate =
      startVerse ??
      (selectedVerses.length > 0 ? Math.min(...selectedVerses) : highlightedVerse ?? 1);
    const clampedVerse = Math.max(1, Math.min(currentVerses.length, candidate));
    projectBibleVerse({
      bookIdx,
      bookName: currentBook.name,
      chapterIdx: safeChapterIdx,
      verseNum: clampedVerse,
      verses: currentVerses,
      versionLabel: versionInfo.label,
    });
    setHighlightedVerse(clampedVerse);
    setSelectedVerses([]);
    setSelectionNotice(null);
  };

  const filteredBooks = useMemo(() => {
    if (!books) return [];
    return books
      .map((b, idx) => ({ book: b, idx }))
      .filter(({ idx }) => {
        if (testamentFilter === 'ot') return idx < OLD_TESTAMENT_COUNT;
        if (testamentFilter === 'nt') return idx >= OLD_TESTAMENT_COUNT;
        return true;
      });
  }, [books, testamentFilter]);

  return (
    <div className="w-full">
      {/* Top Toolbar */}
      <div className="w-full bg-white dark:bg-stone-900 border-b border-stone-200 dark:border-stone-800 px-4 py-4 sm:px-6 sm:py-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onBackToHymns}
              className="h-10 px-3 rounded-xl border border-stone-200 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-800 text-xs font-medium text-stone-700 dark:text-stone-300 flex items-center gap-1.5 transition-colors shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Hymns</span>
            </button>

            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs text-stone-500 dark:text-stone-400">
                <BookOpen className="w-3.5 h-3.5 text-amber-900 dark:text-amber-400 shrink-0" />
                <span>Holy Bible</span>
                <span aria-hidden="true">·</span>
                <span>{versionInfo.fullName}</span>
              </div>
              <h2 className="font-display text-xl sm:text-2xl font-bold text-stone-900 dark:text-stone-100 truncate">
                {currentBook ? `${currentBook.name} ${safeChapterIdx + 1}` : `Holy Bible (${versionInfo.label})`}
              </h2>
            </div>
          </div>

          {/* Bible Version Selector & Projector Launch */}
          <div className="flex flex-wrap items-center gap-2">
            {usageMode === 'projector' && currentBook && currentVerses.length > 0 && !isLoading && !loadError && (
              <button
                type="button"
                onClick={() => handleOpenProjector()}
                className="h-10 px-3.5 rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-100 hover:bg-stone-200 dark:bg-stone-800 dark:hover:bg-stone-700 text-xs font-semibold text-stone-800 dark:text-stone-100 flex items-center gap-1.5 transition-colors"
                title="Project current verse live"
              >
                <Monitor className="w-3.5 h-3.5 text-amber-900 dark:text-amber-400" />
                <span>Projector</span>
              </button>
            )}

            <label htmlFor="bible-version-select" className="text-xs text-stone-500 dark:text-stone-400">
              Version
            </label>
            <select
              id="bible-version-select"
              value={selectedVersion}
              onChange={(e) => {
                setSelectedVersion(e.target.value);
                setSelectedVerses([]);
                setSearchResults(null);
              }}
              className="h-10 px-3 rounded-xl bg-stone-100 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 text-xs font-semibold text-stone-900 dark:text-stone-100 focus:outline-hidden focus:ring-2 focus:ring-amber-800/30"
            >
              {BIBLE_VERSIONS.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label} — {v.fullName}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Navigation Controls & Reference Search */}
        <div className="mt-4 pt-4 border-t border-stone-200/70 dark:border-stone-800 grid grid-cols-1 lg:grid-cols-12 gap-3">
          {/* Book + Chapter selectors */}
          <div className="lg:col-span-6 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowBookPicker(!showBookPicker)}
              className="h-10 px-4 rounded-xl bg-amber-900 hover:bg-amber-950 dark:bg-amber-800 dark:hover:bg-amber-700 text-white text-xs font-semibold transition-colors"
            >
              {currentBook ? currentBook.name : 'Select Book'}
            </button>

            {currentBook && (
              <select
                aria-label="Select Chapter"
                value={safeChapterIdx}
                onChange={(e) => handleSelectChapter(parseInt(e.target.value, 10))}
                className="h-10 px-3 rounded-xl bg-stone-100 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 text-xs font-semibold text-stone-900 dark:text-stone-100"
              >
                {currentBook.chapters.map((_, idx) => (
                  <option key={idx} value={idx}>
                    Chapter {idx + 1}
                  </option>
                ))}
              </select>
            )}

            <div className="flex items-center gap-1 ml-auto sm:ml-0">
              <button
                type="button"
                onClick={handlePrevChapter}
                disabled={!books || (bookIdx === 0 && safeChapterIdx === 0)}
                aria-label="Previous chapter"
                className="w-10 h-10 rounded-xl border border-stone-200 dark:border-stone-700 flex items-center justify-center text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 disabled:opacity-30 transition-colors"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={handleNextChapter}
                disabled={
                  !books ||
                  !currentBook ||
                  (bookIdx === books.length - 1 && safeChapterIdx === currentBook.chapters.length - 1)
                }
                aria-label="Next chapter"
                className="w-10 h-10 rounded-xl border border-stone-200 dark:border-stone-700 flex items-center justify-center text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 disabled:opacity-30 transition-colors"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Search reference or keyword */}
          <div className="lg:col-span-6 space-y-2">
            <form onSubmit={handleSearchSubmit} className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
                <input
                  type="text"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Jump or search (e.g. John 3:16, Psalm 23, shepherd)..."
                  className="w-full h-10 pl-9 pr-8 rounded-xl bg-stone-100 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 text-xs sm:text-sm text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-hidden focus:ring-2 focus:ring-amber-800/30"
                />
                {searchInput && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchInput('');
                      setSearchResults(null);
                    }}
                    aria-label="Clear Bible search"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-600"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <button
                type="submit"
                disabled={isSearching}
                className="h-10 px-4 rounded-xl bg-stone-900 hover:bg-stone-800 dark:bg-stone-100 dark:hover:bg-stone-200 text-white dark:text-stone-900 text-xs font-semibold transition-colors shrink-0 disabled:opacity-50"
              >
                {isSearching ? 'Searching...' : 'Go'}
              </button>
            </form>

            {parsedRefSuggestion && (
              <button
                type="button"
                onClick={() => jumpToParsedRef(parsedRefSuggestion)}
                className="w-full px-3 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/50 dark:hover:bg-amber-950/80 border border-amber-200 dark:border-amber-800/60 text-left text-xs font-semibold text-amber-900 dark:text-amber-300 flex items-center justify-between transition-colors"
              >
                <span>
                  Jump to {parsedRefSuggestion.bookName} {parsedRefSuggestion.chapterIdx + 1}
                  {parsedRefSuggestion.verseNum ? `:${parsedRefSuggestion.verseNum}` : ''}
                </span>
                <span className="text-[11px] opacity-75">Enter ↵</span>
              </button>
            )}
          </div>
        </div>

        {/* Collapsible 66-Book Picker */}
        {showBookPicker && books && (
          <div className="mt-4 pt-4 border-t border-stone-200/70 dark:border-stone-800 space-y-3">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-1 p-1 bg-stone-100 dark:bg-stone-800 rounded-xl">
                {[
                  { id: 'all', label: 'All (66)' },
                  { id: 'ot', label: 'Old Testament (39)' },
                  { id: 'nt', label: 'New Testament (27)' },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setTestamentFilter(tab.id as 'all' | 'ot' | 'nt')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                      testamentFilter === tab.id
                        ? 'bg-white dark:bg-stone-900 text-stone-900 dark:text-stone-100 shadow-xs'
                        : 'text-stone-600 dark:text-stone-400 hover:text-stone-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setShowBookPicker(false)}
                className="text-xs text-stone-500 hover:text-stone-800 dark:hover:text-stone-200"
              >
                Close
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-1.5 max-h-[300px] overflow-y-auto pr-1">
              {filteredBooks.map(({ book, idx }) => {
                const isActive = idx === bookIdx;
                return (
                  <button
                    key={book.abbrev}
                    type="button"
                    onClick={() => handleSelectBook(idx)}
                    className={`px-3 py-2 rounded-lg text-left text-xs font-medium transition-colors truncate ${
                      isActive
                        ? 'bg-amber-900 text-white'
                        : 'bg-stone-50 dark:bg-stone-800/70 text-stone-800 dark:text-stone-200 hover:bg-amber-50 dark:hover:bg-amber-950/40'
                    }`}
                  >
                    {book.name}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Loading / Error State */}
      {(isLoading || isLoadingBook || isSearching) && (
        <div className="w-full bg-white dark:bg-stone-900 border-b border-stone-200 dark:border-stone-800 p-10 text-center text-sm text-stone-500 dark:text-stone-400">
          {isSearching
            ? `Indexing ${versionInfo.fullName} (${versionInfo.label}) for search...`
            : `Loading ${versionInfo.fullName} (${versionInfo.label})...`}
        </div>
      )}

      {loadError && (
        <div className="w-full bg-white dark:bg-stone-900 border-b border-stone-200 dark:border-stone-800 p-8 text-center space-y-3">
          <p className="text-sm text-red-700 dark:text-red-400">{loadError}</p>
          <button
            type="button"
            onClick={() => {
              setLoadError(null);
              setReloadNonce((n) => n + 1);
            }}
            className="h-9 px-4 rounded-xl bg-amber-900 hover:bg-amber-950 text-white text-xs font-semibold transition-colors"
          >
            Try Again
          </button>
        </div>
      )}

      {/* Search Results View */}
      {!isLoading && !isSearching && !loadError && searchResults && (
        <div className="w-full bg-white dark:bg-stone-900 border-b border-stone-200 dark:border-stone-800 px-4 py-5 sm:px-6 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-serif text-base font-bold text-stone-900 dark:text-stone-100">
              Search Results ({searchResults.length}
              {searchResults.length === 60 ? '+' : ''})
            </h3>
            <button
              type="button"
              onClick={() => setSearchResults(null)}
              className="text-xs font-semibold text-amber-900 dark:text-amber-400 hover:underline"
            >
              Back to chapter
            </button>
          </div>

          {searchResults.length === 0 ? (
            <p className="text-sm text-stone-500 dark:text-stone-400 py-4">
              No verses matched "{searchInput}". Try a reference like "John 3:16" or a shorter phrase.
            </p>
          ) : (
            <div className="divide-y divide-stone-200/70 dark:divide-stone-800">
              {searchResults.map((m) => {
                const segments = getSafeHighlightSegments(m.text, searchInput);
                return (
                  <button
                    key={`${m.bookIndex}-${m.chapterIndex}-${m.verseIndex}`}
                    type="button"
                    onClick={() => {
                      const targetVerse = m.verseIndex + 1;
                      setBookIdx(m.bookIndex);
                      setChapterIdx(m.chapterIndex);
                      setHighlightedVerse(targetVerse);
                      setSelectedVerses([]);
                      setSearchResults(null);
                    }}
                    className="w-full text-left py-3 hover:bg-stone-50 dark:hover:bg-stone-800/40 px-2 rounded-lg transition-colors"
                  >
                    <div className="text-xs font-semibold text-amber-900 dark:text-amber-400">
                      {m.bookName} {m.chapterIndex + 1}:{m.verseIndex + 1}
                    </div>
                    <p className="text-sm text-stone-800 dark:text-stone-200 mt-1 leading-relaxed">
                      {segments.map((seg, i) =>
                        seg.isMatch ? (
                          <mark
                            key={i}
                            className="bg-amber-200 dark:bg-amber-900/60 text-stone-900 dark:text-stone-100 rounded px-0.5"
                          >
                            {seg.text}
                          </mark>
                        ) : (
                          seg.text
                        )
                      )}
                    </p>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Chapter Verses Reader */}
      {!isLoading && !isLoadingBook && !isSearching && !loadError && !searchResults && currentBook && (
        <article
          className={`w-full bg-white dark:bg-stone-900 border-b border-stone-200 dark:border-stone-800 px-4 py-5 sm:px-8 sm:py-8 ${
            selectedVerses.length > 0 ? 'pb-32 sm:pb-28' : usageMode === 'projector' ? 'pb-24' : ''
          }`}
        >
          <header className="pb-5 mb-6 border-b border-stone-200/70 dark:border-stone-800 flex items-baseline justify-between gap-4 flex-wrap">
            <div>
              <h3 className="font-display text-2xl sm:text-3xl font-bold text-stone-900 dark:text-stone-100">
                {currentBook.name} {safeChapterIdx + 1}
              </h3>
              <p className="text-xs text-stone-500 dark:text-stone-400 mt-1">
                {usageMode === 'projector'
                  ? `${versionInfo.fullName} · ${currentVerses.length} verses · Tap a verse to select, then click Project to send it live`
                  : `${versionInfo.fullName} · ${currentVerses.length} verses · Tap a verse to highlight, copy, or share`}
              </p>
            </div>
          </header>

          <div
            className="w-full space-y-2.5"
            style={{
              fontFamily: 'var(--hymn-font-family, inherit)',
              fontSize: 'var(--hymn-verse-size, 1.0625rem)',
              lineHeight: 'var(--hymn-line-height, 1.7)',
              fontWeight: 'var(--hymn-font-weight, 400)' as React.CSSProperties['fontWeight'],
            }}
          >
            {currentVerses.map((verseText, idx) => {
              const verseNum = idx + 1;
              const vKey = `${bookIdx}-${safeChapterIdx}-${verseNum}`;
              const userColorId = savedHighlights[vKey];
              const userColorObj = HIGHLIGHT_COLORS.find((c) => c.id === userColorId);
              const isJumpHighlighted = highlightedVerse === verseNum;
              const isSelected = selectedVerses.includes(verseNum);
              const isProjectedLive =
                usageMode === 'projector' &&
                liveState.kind === 'bible' &&
                !liveState.isBlank &&
                liveState.bible?.bookIdx === bookIdx &&
                liveState.bible?.chapterIdx === safeChapterIdx &&
                liveState.bible?.verseNum === verseNum;

              const rowBgClass = isProjectedLive
                ? 'bg-emerald-50/90 dark:bg-emerald-950/35 ring-1 ring-emerald-600/50'
                : userColorObj
                ? userColorObj.rowClass
                : isJumpHighlighted || isSelected
                ? 'bg-amber-50/90 dark:bg-amber-950/30'
                : 'hover:bg-stone-50 dark:hover:bg-stone-800/30';

              return (
                <div
                  key={verseNum}
                  ref={isJumpHighlighted ? highlightedVerseRef : undefined}
                  className={`rounded-xl transition-colors ${rowBgClass} ${
                    isSelected && !isProjectedLive ? 'ring-1 ring-amber-800/45 dark:ring-amber-400/50' : ''
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleToggleMarkVerse(verseNum)}
                    aria-pressed={isSelected || isProjectedLive}
                    className="w-full text-left flex items-start gap-3 px-2.5 py-2 rounded-xl cursor-pointer"
                  >
                    <span
                      className={`w-7 shrink-0 text-right font-mono tabular-nums text-xs font-semibold pt-1.5 select-none ${
                        isProjectedLive
                          ? 'text-emerald-700 dark:text-emerald-400 font-bold'
                          : isSelected
                          ? 'text-amber-950 dark:text-amber-300 underline decoration-2 underline-offset-4'
                          : 'text-amber-900/80 dark:text-amber-400/90'
                      }`}
                    >
                      {verseNum}
                    </span>
                    <span
                      className={`flex-1 text-stone-900 dark:text-stone-100 ${
                        isSelected
                          ? 'underline decoration-dotted decoration-amber-800/70 dark:decoration-amber-400/70 underline-offset-4'
                          : ''
                      }`}
                    >
                      {verseText.trim() ? (
                        verseText
                      ) : (
                        <span className="italic text-stone-400 dark:text-stone-500">—</span>
                      )}
                    </span>
                    {isProjectedLive && (
                      <span className="shrink-0 mt-1 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md bg-emerald-600 text-white">
                        Live
                      </span>
                    )}
                  </button>
                </div>
              );
            })}
          </div>

          <footer className="mt-8 pt-5 border-t border-stone-200/70 dark:border-stone-800 flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={handlePrevChapter}
              disabled={!books || (bookIdx === 0 && safeChapterIdx === 0)}
              className="h-10 px-4 rounded-xl border border-stone-200 dark:border-stone-700 hover:bg-stone-100 dark:hover:bg-stone-800 text-xs font-semibold text-stone-700 dark:text-stone-300 flex items-center gap-1.5 disabled:opacity-30 transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>Previous Chapter</span>
            </button>

            <button
              type="button"
              onClick={handleNextChapter}
              disabled={
                !books ||
                (bookIdx === books.length - 1 && safeChapterIdx === currentBook.chapters.length - 1)
              }
              className="h-10 px-4 rounded-xl bg-amber-900 hover:bg-amber-950 dark:bg-amber-800 dark:hover:bg-amber-700 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-30 transition-colors"
            >
              <span>Next Chapter</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </footer>
        </article>
      )}

      {/* Floating Multi-Verse Action Bar (up to 10 verses) */}
      {selectedVerses.length > 0 && currentBook && (
        <div
          className={`fixed left-1/2 -translate-x-1/2 w-[calc(100%-1.5rem)] max-w-2xl ${
            usageMode === 'projector' ? 'bottom-[7rem] sm:bottom-[4.75rem] z-[56]' : 'bottom-3 z-30'
          }`}
        >
          {selectionNotice && (
            <div className="mb-2 mx-auto w-fit px-3 py-1.5 rounded-lg bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-xs font-medium shadow-md">
              {selectionNotice}
            </div>
          )}

          <div className="bg-white/95 dark:bg-stone-900/95 backdrop-blur-md border border-stone-200 dark:border-stone-700 rounded-2xl shadow-2xl px-3.5 py-3 flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <div className="font-semibold text-stone-900 dark:text-stone-100 truncate">
                {currentBook.name} {safeChapterIdx + 1}:{formatVerseRanges(selectedVerses)}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="text-stone-500 dark:text-stone-400 font-mono tabular-nums">
                  {selectedVerses.length}/{MAX_SELECTED_VERSES} marked
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedVerses([]);
                    setSelectionNotice(null);
                  }}
                  aria-label="Clear selected verses"
                  className="w-7 h-7 rounded-lg flex items-center justify-center text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100 hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-stone-200/70 dark:border-stone-800">
              {/* Highlight Color Swatches (tapping applies color & closes bar immediately) */}
              <div className="flex items-center gap-1.5">
                <Highlighter className="w-4 h-4 text-stone-500 dark:text-stone-400 mr-0.5 shrink-0" />
                {HIGHLIGHT_COLORS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => handleApplyHighlight(c.id)}
                    aria-label={`Highlight marked verses in ${c.label}`}
                    title={`Highlight ${c.label}`}
                    className={`w-8 h-8 rounded-full border transition-transform hover:scale-110 active:scale-95 flex items-center justify-center ${c.swatchClass}`}
                  />
                ))}
                {anySelectedHighlighted && (
                  <button
                    type="button"
                    onClick={() => handleApplyHighlight(null)}
                    className="h-8 px-2.5 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-xs font-medium text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors ml-0.5"
                  >
                    Clear
                  </button>
                )}
              </div>

              {/* Project, Copy & Share Actions */}
              <div className="flex items-center gap-2 ml-auto">
                {usageMode === 'projector' && (
                  <button
                    type="button"
                    onClick={() => handleOpenProjector(Math.min(...selectedVerses))}
                    className="h-9 px-3 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 hover:bg-stone-100 dark:hover:bg-stone-800 text-xs font-semibold text-stone-800 dark:text-stone-200 flex items-center gap-1.5 transition-colors"
                  >
                    <Monitor className="w-3.5 h-3.5 text-amber-900 dark:text-amber-400" />
                    <span>Project</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleCopySelected}
                  className="h-9 px-3 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 hover:bg-stone-100 dark:hover:bg-stone-800 text-xs font-semibold text-stone-800 dark:text-stone-200 flex items-center gap-1.5 transition-colors"
                >
                  {isCopied ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleShareSelected}
                  className="h-9 px-3 rounded-lg bg-amber-900 hover:bg-amber-950 dark:bg-amber-800 dark:hover:bg-amber-700 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors"
                >
                  {isShared ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>Ready to Share</span>
                    </>
                  ) : (
                    <>
                      <Share2 className="w-3.5 h-3.5" />
                      <span>Share</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
