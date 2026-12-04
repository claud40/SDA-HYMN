import React, { useState, useEffect, useMemo, useDeferredValue } from 'react';
import { BookOpen, X } from 'lucide-react';
import { SAMPLE_HYMNS, Hymn, CATEGORIES_LIST } from './data/hymns';
import { useHymnalDB } from './hooks/useHymnalDB';
import { Header } from './components/Header';
import { HymnCard } from './components/HymnCard';
import { HymnReader } from './components/HymnReader';
import { NumericDialpadModal } from './components/NumericDialpadModal';
import { SabbathServicePlanner } from './components/SabbathServicePlanner';
import { TopicsIndex } from './components/TopicsIndex';
import { MobileBottomNav } from './components/MobileBottomNav';
import { SettingsModal } from './components/SettingsModal';
import { SplashScreen } from './components/SplashScreen';
import { OfflineIndicator } from './components/OfflineIndicator';
import { BibleReader } from './components/BibleReader';
import { ChooseLanguageModal } from './components/ChooseLanguageModal';
import { ProjectorCanvas } from './components/ProjectorCanvas';
import { ProjectorControlDock } from './components/ProjectorControlDock';
import { getHymnalLanguageConfig } from './data/languages';
import { applyThemeToDOM, getStoredThemePreference } from './utils/theme';
import {
  applyTypographyToDOM,
  getStoredTypography,
  getStoredUsageMode,
  UsageModePreference,
} from './utils/typography';
import {
  getLiveProjectorState,
  LiveProjectorState,
  stepProjectorSlide,
  subscribeLiveProjector,
} from './utils/projectorBus';
import { sanitizeSearchQuery, scoreHymnMatch, MAX_SEARCH_LENGTH } from './utils/searchSanitizer';

export default function App() {
  // Opening splash screen (disabled by default so hymnal opens immediately)
  const [showSplash, setShowSplash] = useState<boolean>(false);

  // Navigation tabs: 'catalog' | 'topics' | 'favorites' | 'service' | 'bible'
  const [activeTab, setActiveTab] = useState<'catalog' | 'topics' | 'favorites' | 'service' | 'bible'>('catalog');

  // Search & Filtering
  const [searchQuery, setSearchQuery] = useState<string>('');
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [sortBy, setSortBy] = useState<'number' | 'title'>('number');

  // Currently opened hymn in reader
  const [activeHymn, setActiveHymn] = useState<Hymn | null>(null);

  // Fast numeric dialpad modal
  const [isDialpadOpen, setIsDialpadOpen] = useState<boolean>(false);

  // Settings modal
  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);

  // Choose hymnal language modal
  const [isLanguageModalOpen, setIsLanguageModalOpen] = useState<boolean>(false);

  // Typography settings state for app-wide reactive rendering
  const [typography, setTypography] = useState(() => getStoredTypography());
  const [usageMode, setUsageMode] = useState<UsageModePreference>(() => getStoredUsageMode());
  const [liveProjectorState, setLiveProjectorState] = useState<LiveProjectorState>(() =>
    getLiveProjectorState()
  );
  const [isLocalCleanScreenOpen, setIsLocalCleanScreenOpen] = useState<boolean>(false);

  // Initialize theme and typography on app mount and listen for real-time changes
  useEffect(() => {
    applyThemeToDOM(getStoredThemePreference());
    applyTypographyToDOM(getStoredTypography());

    const handleTypographyChange = (e: any) => {
      if (e.detail) {
        setTypography({ ...e.detail });
      }
    };

    const handleSettingsChange = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (detail?.usageMode === 'projector' || detail?.usageMode === 'personal') {
        setUsageMode(detail.usageMode as UsageModePreference);
        if (detail.usageMode === 'personal') {
          setIsLocalCleanScreenOpen(false);
        }
      }
    };

    const handleOpenLocalScreen = () => {
      setIsLocalCleanScreenOpen(true);
    };

    window.addEventListener('hymnal-typography-change', handleTypographyChange);
    window.addEventListener('hymnal-settings-change', handleSettingsChange);
    window.addEventListener('kristu-open-local-projector-screen', handleOpenLocalScreen);
    const unsubscribeLive = subscribeLiveProjector((next) => {
      setLiveProjectorState(next);
    });

    return () => {
      window.removeEventListener('hymnal-typography-change', handleTypographyChange);
      window.removeEventListener('hymnal-settings-change', handleSettingsChange);
      window.removeEventListener('kristu-open-local-projector-screen', handleOpenLocalScreen);
      unsubscribeLive();
    };
  }, []);

  // Native IndexedDB storage for hymns, favorites, and recent history
  const {
    hymns,
    activeLanguage,
    isLoadingLanguage,
    switchLanguage,
    favorites,
    recentHymns,
    toggleFavorite,
    recordRecentHymn,
    clearRecentHistory,
  } = useHymnalDB();

  const handleSelectLanguage = async (lang: typeof activeLanguage) => {
    await switchLanguage(lang);
    setActiveHymn(null);
    setSelectedCategory('all');
    if (activeTab === 'bible') {
      setActiveTab('catalog');
    }
  };

  const handleOpenHymn = (hymn: Hymn) => {
    setActiveHymn(hymn);
    recordRecentHymn(hymn);
  };

  const handleSearchChange = (query: string) => {
    // Safely clamp input length and treat as plain text
    if (typeof query !== 'string') {
      setSearchQuery('');
      return;
    }
    setSearchQuery(query.slice(0, MAX_SEARCH_LENGTH));
  };

  // Filter and sort hymns safely with pre-indexed plain-text matching
  const filteredHymns = useMemo(() => {
    const cleanLower = sanitizeSearchQuery(deferredSearchQuery).toLowerCase();
    const favSet = activeTab === 'favorites' ? new Set(favorites) : null;

    if (!cleanLower) {
      return hymns
        .filter((hymn) => {
          if (favSet && !favSet.has(hymn.id)) return false;
          if (selectedCategory !== 'all' && hymn.category !== selectedCategory) return false;
          return true;
        })
        .sort((a, b) => (sortBy === 'number' ? a.number - b.number : a.title.localeCompare(b.title)));
    }

    const scored: Array<{ hymn: Hymn; score: number }> = [];
    for (let i = 0; i < hymns.length; i++) {
      const hymn = hymns[i];
      if (favSet && !favSet.has(hymn.id)) continue;
      if (selectedCategory !== 'all' && hymn.category !== selectedCategory) continue;
      const score = scoreHymnMatch(hymn, cleanLower);
      if (score > 0) {
        scored.push({ hymn, score });
      }
    }

    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return sortBy === 'number'
        ? a.hymn.number - b.hymn.number
        : a.hymn.title.localeCompare(b.hymn.title);
    });

    return scored.map((entry) => entry.hymn);
  }, [hymns, deferredSearchQuery, selectedCategory, sortBy, activeTab, favorites]);

  const activeFavoritesCount = useMemo(
    () => hymns.filter((h) => favorites.includes(h.id)).length,
    [hymns, favorites]
  );

  const activeCategoryInfo = useMemo(
    () => (selectedCategory !== 'all' ? CATEGORIES_LIST.find((c) => c.id === selectedCategory) || null : null),
    [selectedCategory]
  );

  // Reader Prev / Next Navigation Handlers
  const currentHymnIndex = activeHymn
    ? hymns.findIndex((h) => h.id === activeHymn.id)
    : -1;
  const hasPrev = currentHymnIndex > 0;
  const hasNext = currentHymnIndex >= 0 && currentHymnIndex < hymns.length - 1;

  const handleNavigatePrev = () => {
    if (hasPrev) {
      handleOpenHymn(hymns[currentHymnIndex - 1]);
    }
  };

  const handleNavigateNext = () => {
    if (hasNext) {
      handleOpenHymn(hymns[currentHymnIndex + 1]);
    }
  };

  const handleSelectTopicFromIndex = (topicId: string) => {
    setSelectedCategory(topicId);
    setActiveTab('catalog');
  };

  useEffect(() => {
    if (activeTab === 'bible') {
      window.scrollTo({ top: 0 });
    }
  }, [activeTab]);

  return (
    <div className={`min-h-screen bg-[#FAF8F5] dark:bg-stone-950 text-stone-900 dark:text-stone-100 flex flex-col font-hymn-sans overflow-x-hidden ${
      activeTab === 'bible'
        ? usageMode === 'projector'
          ? 'pb-24'
          : 'pb-8'
        : usageMode === 'projector'
        ? 'pb-[calc(8.5rem+env(safe-area-inset-bottom))] md:pb-24'
        : 'pb-[calc(4.5rem+env(safe-area-inset-bottom))] md:pb-8'
    }`}>
      {/* Top Bar Header strictly following 3-Zone Top Bar Contract (hidden in focused Bible reader view) */}
      {activeTab !== 'bible' && (
        <Header
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          onOpenDialpad={() => setIsDialpadOpen(true)}
          onOpenSettings={() => setIsSettingsOpen(true)}
          onOpenChooseLanguage={() => setIsLanguageModalOpen(true)}
          activeLanguage={activeLanguage}
          favoritesCount={activeFavoritesCount}
          searchQuery={searchQuery}
          onSearchChange={handleSearchChange}
          onSelectCategory={(categoryId) => {
            setSelectedCategory(categoryId);
            setActiveTab('catalog');
          }}
        />
      )}

      {/* Main Content Area */}
      <main
        className={
          activeTab === 'bible'
            ? 'flex-1 w-full px-0 py-0'
            : 'flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-8'
        }
      >

        {/* View Switcher: Catalog vs Topics vs Favorites vs Service vs Bible */}
        {activeTab === 'bible' ? (
          <BibleReader onBackToHymns={() => setActiveTab('catalog')} />
        ) : activeTab === 'service' ? (
          <SabbathServicePlanner onSelectHymn={handleOpenHymn} allHymns={hymns} />
        ) : activeTab === 'topics' ? (
          <TopicsIndex
            onSelectTopic={handleSelectTopicFromIndex}
            onSelectHymn={handleOpenHymn}
            allHymns={hymns}
          />
        ) : (
          <section>
            {activeTab === 'catalog' && activeCategoryInfo && (
              <div className="mb-4 px-4 py-3 rounded-xl bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-amber-900 dark:text-amber-400">
                    Category {activeCategoryInfo.number} · {activeCategoryInfo.name}
                  </div>
                  <div className="text-xs text-stone-500 dark:text-stone-400 truncate">
                    {activeCategoryInfo.bemba} ({filteredHymns.length} {filteredHymns.length === 1 ? 'hymn' : 'hymns'})
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedCategory('all')}
                  className="shrink-0 h-8 px-3 rounded-lg bg-stone-100 hover:bg-stone-200 dark:bg-stone-800 dark:hover:bg-stone-700 text-xs font-medium text-stone-700 dark:text-stone-300 flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>All Hymns</span>
                </button>
              </div>
            )}

            {/* Hymn Cards Grid */}
            {filteredHymns.length > 0 ? (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(225px,1fr))] gap-2.5 sm:gap-3">
                {filteredHymns.map((hymn) => (
                  <HymnCard
                    key={hymn.id}
                    hymn={hymn}
                    isFavorite={favorites.includes(hymn.id)}
                    onToggleFavorite={toggleFavorite}
                    onSelect={handleOpenHymn}
                    searchQuery={deferredSearchQuery}
                  />
                ))}
              </div>
            ) : (
              /* Clean Empty State */
              <div className="py-16 text-center bg-white dark:bg-stone-900 rounded-2xl border border-stone-200 dark:border-stone-800 p-8">
                <BookOpen className="w-10 h-10 mx-auto text-stone-300 dark:text-stone-600 mb-3" />
                <h3 className="font-serif text-lg font-semibold text-stone-800 dark:text-stone-200">
                  Tapali Inyimbo Yasangwamo
                </h3>
                <p className="text-sm text-stone-500 dark:text-stone-400 mt-1 max-w-md mx-auto">
                  {activeTab === 'favorites'
                    ? 'Tamusangile inyimbo pa malumbo yenu. Tinyeni akacishi ka bookmark pa nyimbo imo ine.'
                    : `Tapali inyimbo ikwete amashiwi aya: "${sanitizeSearchQuery(searchQuery).slice(0, 40)}". Esheni ukulemba nambala iili ngo 1, 7, 18, 33, 72.`}
                </p>
                <button
                  onClick={() => {
                    setSearchQuery('');
                    setSelectedCategory('all');
                  }}
                  className="mt-4 px-4 py-2 rounded-lg bg-stone-100 hover:bg-stone-200 dark:bg-stone-800 dark:hover:bg-stone-700 text-xs font-medium text-stone-700 dark:text-stone-300 transition-colors"
                >
                  Bwelelani pa nyimbo shonse (Reset filters)
                </button>
              </div>
            )}
          </section>
        )}
      </main>

      {/* Reader Screen Modal (When hymn is selected) */}
      {activeHymn && (
        <HymnReader
          hymn={activeHymn}
          isFavorite={favorites.includes(activeHymn.id)}
          onToggleFavorite={toggleFavorite}
          onClose={() => setActiveHymn(null)}
          onNavigatePrev={handleNavigatePrev}
          onNavigateNext={handleNavigateNext}
          onOpenDialpad={() => setIsDialpadOpen(true)}
          onOpenSettings={() => setIsSettingsOpen(true)}
          hasPrev={hasPrev}
          hasNext={hasNext}
          totalHymnsCount={hymns.length}
          languageLabel={getHymnalLanguageConfig(activeLanguage).label}
        />
      )}

      {/* Fast Numeric Keypad Modal */}
      <NumericDialpadModal
        isOpen={isDialpadOpen}
        onClose={() => setIsDialpadOpen(false)}
        allHymns={hymns}
        onSelectHymn={(hymn) => {
          handleOpenHymn(hymn);
          setIsDialpadOpen(false);
        }}
      />

      {/* Settings Modal */}
      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        favorites={favorites}
        recentHymns={recentHymns}
        allHymns={hymns}
        activeLanguage={activeLanguage}
        onSelectLanguage={handleSelectLanguage}
        onOpenBible={() => {
          setActiveTab('bible');
          setIsSettingsOpen(false);
        }}
        onSelectHymn={(hymn) => {
          handleOpenHymn(hymn);
          setIsSettingsOpen(false);
        }}
        onViewFavorites={() => {
          setActiveTab('favorites');
          setIsSettingsOpen(false);
        }}
        onClearRecentHistory={clearRecentHistory}
        onShowSplashScreen={() => setShowSplash(true)}
      />

      {/* Choose Hymnal Language Modal */}
      <ChooseLanguageModal
        isOpen={isLanguageModalOpen}
        activeLanguage={activeLanguage}
        isLoading={isLoadingLanguage}
        onSelectLanguage={handleSelectLanguage}
        onClose={() => setIsLanguageModalOpen(false)}
      />

      {/* Mobile-First Bottom Navigation Bar */}
      {activeTab !== 'bible' && (
        <MobileBottomNav
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          onOpenDialpad={() => setIsDialpadOpen(true)}
          onOpenSettings={() => setIsSettingsOpen(true)}
          favoritesCount={activeFavoritesCount}
        />
      )}

      {/* App Opening Screen with Seventh-day Adventist Logo */}
      {showSplash && (
        <SplashScreen onFinish={() => setShowSplash(false)} />
      )}

      {/* Control Device Operator Dock (ONLY shown when Settings is in Projector Mode; NEVER on /projector display) */}
      {usageMode === 'projector' &&
        !isSettingsOpen &&
        !isDialpadOpen &&
        !isLanguageModalOpen &&
        !isLocalCleanScreenOpen && (
          <ProjectorControlDock
            state={liveProjectorState}
            onOpenCleanFullView={() => setIsLocalCleanScreenOpen(true)}
            hasBottomNavOffset={activeTab !== 'bible' && !activeHymn}
          />
        )}

      {/* Clean Full-Screen Projector Preview (Zero controls on screen; Esc or double-click returns to control) */}
      {usageMode === 'projector' && isLocalCleanScreenOpen && (
        <ProjectorCanvas
          state={liveProjectorState}
          isFullViewport
          onStepSlide={(delta) => stepProjectorSlide(delta)}
          onRequestClose={() => setIsLocalCleanScreenOpen(false)}
        />
      )}

      {/* Offline Status Indicator */}
      <OfflineIndicator />
    </div>
  );
}
