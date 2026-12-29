import React, { useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Search, X } from 'lucide-react';
import { getCategoryName, SERVICE_CATEGORIES, type ServiceCategory } from '../data/categories';
import { getCategoryMedia, getSubtypeMedia, buildSubtypeKey } from '../data/serviceMediaManifest';
import { getLanguageMeta, tr } from '../data/i18n';
import { SafeImage } from './SafeImage';
import { Button } from './ui';

export interface VisualServiceDiscoveryProps {
  lang: string;
  selectedCategoryId?: string;
  selectedSubcategory?: string;
  onSelectCategory?: (categoryId: string) => void;
  onSelectService: (categoryId: string, subcategory: string) => void;
  onExploreCategoryPros?: (categoryId: string) => void;
  mode?: 'browse' | 'picker';
  heading?: string;
  subtitle?: string;
  compact?: boolean;
}

export const VisualServiceDiscovery: React.FC<VisualServiceDiscoveryProps> = ({
  lang,
  selectedCategoryId,
  selectedSubcategory,
  onSelectCategory,
  onSelectService,
  onExploreCategoryPros,
  mode = 'browse',
  heading,
  subtitle,
  compact = false,
}) => {
  const isRtl = getLanguageMeta(lang).dir === 'rtl';
  const [phaseFilter, setPhaseFilter] = useState<'ALL' | 1 | 2 | 3 | 4>('ALL');
  const [query, setQuery] = useState('');
  const [activeCatId, setActiveCatId] = useState<string | null>(
    mode === 'picker' && selectedCategoryId ? selectedCategoryId : null
  );

  const activeCategory: ServiceCategory | undefined = useMemo(
    () => (activeCatId ? SERVICE_CATEGORIES.find((c) => c.id === activeCatId) : undefined),
    [activeCatId]
  );

  const trimmedQuery = query.trim().toLowerCase();

  const filteredCategories = useMemo(() => {
    return SERVICE_CATEGORIES.filter((cat) => {
      if (phaseFilter !== 'ALL' && cat.phase !== phaseFilter) return false;
      if (!trimmedQuery) return true;
      const localizedName = getCategoryName(cat.id, lang).toLowerCase();
      if (
        localizedName.includes(trimmedQuery) ||
        cat.nameEn.toLowerCase().includes(trimmedQuery) ||
        cat.nameHi.toLowerCase().includes(trimmedQuery) ||
        cat.shortDesc.toLowerCase().includes(trimmedQuery)
      ) {
        return true;
      }
      return cat.subcategories.some((sub) => sub.toLowerCase().includes(trimmedQuery));
    });
  }, [lang, phaseFilter, trimmedQuery]);

  const matchingSubtypesAcrossAll = useMemo(() => {
    if (!trimmedQuery || activeCategory) return [];
    const results: Array<{ category: ServiceCategory; subcategory: string; key: string }> = [];
    for (const cat of SERVICE_CATEGORIES) {
      if (phaseFilter !== 'ALL' && cat.phase !== phaseFilter) continue;
      for (const sub of cat.subcategories) {
        const media = getSubtypeMedia(cat.id, sub);
        if (
          sub.toLowerCase().includes(trimmedQuery) ||
          (media?.shortDescription.toLowerCase().includes(trimmedQuery) ?? false)
        ) {
          results.push({ category: cat, subcategory: sub, key: buildSubtypeKey(cat.id, sub) });
        }
      }
    }
    return results.slice(0, 12);
  }, [activeCategory, phaseFilter, trimmedQuery]);

  const handleOpenCategory = (catId: string) => {
    setActiveCatId(catId);
    onSelectCategory?.(catId);
  };

  const handleBackToCategories = () => {
    setActiveCatId(null);
  };

  const phaseTabs: Array<{ id: 'ALL' | 1 | 2 | 3 | 4; label: string }> = [
    { id: 'ALL', label: 'All' },
    { id: 1, label: 'Phase 1' },
    { id: 2, label: 'Phase 2' },
    { id: 3, label: 'Phase 3' },
    { id: 4, label: 'Phase 4' },
  ];

  const totalSubtypesCount = SERVICE_CATEGORIES.reduce((s, c) => s + c.subcategories.length, 0);

  return (
    <div className="w-full space-y-6" data-testid="visual-service-discovery">
      {(heading || subtitle) && !activeCategory && (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div className="max-w-2xl">
            {heading && (
              <h2 className="font-display text-2xl font-bold tracking-tight text-[var(--ink)] sm:text-3xl">
                {heading}
              </h2>
            )}
            {subtitle && (
              <p className="mt-2 text-[15px] leading-relaxed text-[var(--muted)] sm:text-base">
                {subtitle}
              </p>
            )}
          </div>
          <p className="text-sm font-medium text-[var(--muted)] shrink-0">
            {SERVICE_CATEGORIES.length} categories · {totalSubtypesCount} services
          </p>
        </div>
      )}

      {/* Search + Phase Filter Bar (Step 1) */}
      {!activeCategory && (
        <div className="flex flex-col gap-4">
          <div className="relative w-full">
            <Search
              className="pointer-events-none absolute start-3.5 top-1/2 h-4.5 w-4.5 -translate-y-1/2 text-[var(--muted)]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search plumbing, AC leak, lock, laptop, cleaning…"
              aria-label="Search service categories and work types"
              data-testid="visual-discovery-search"
              className="min-h-[48px] w-full rounded-xl border border-[var(--line)] bg-[var(--surface)] ps-11 pe-11 text-base text-[var(--ink)] placeholder:text-[var(--muted)]/85 transition-colors hover:border-[var(--brand)]/60 focus:border-[var(--brand)]"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear search"
                className="absolute end-1.5 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink)] cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>

          <div
            role="tablist"
            aria-label="Filter services by rollout phase"
            className="flex flex-wrap items-center gap-1 border-b border-[var(--line)]"
          >
            {phaseTabs.map((tab) => {
              const active = phaseFilter === tab.id;
              return (
                <button
                  key={String(tab.id)}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setPhaseFilter(tab.id)}
                  className={`relative min-h-[44px] px-3.5 text-[15px] font-medium transition-colors cursor-pointer sm:px-4 ${
                    active
                      ? 'text-[var(--brand)] font-semibold'
                      : 'text-[var(--muted)] hover:text-[var(--ink)]'
                  }`}
                >
                  {tab.label}
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-2 bottom-0 h-[2px] rounded-full bg-[var(--brand)]"
                    />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Step 2: Subtype Drilldown */}
      {activeCategory ? (
        <div className="space-y-6" data-testid={`visual-subtype-view-${activeCategory.id}`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Button
              variant="outline"
              size="md"
              onClick={handleBackToCategories}
              data-testid="visual-discovery-back"
              className="min-h-[44px]"
            >
              <ArrowLeft
                className={`h-4 w-4 shrink-0 ${isRtl ? 'rotate-180' : ''}`}
                aria-hidden="true"
              />
              <span>All categories</span>
            </Button>

            {onExploreCategoryPros && (
              <Button
                variant="secondary"
                size="md"
                onClick={() => onExploreCategoryPros(activeCategory.id)}
                className="min-h-[44px]"
              >
                <span>{tr(lang, 'findProsButton')}</span>
                <ArrowRight
                  className={`h-4 w-4 shrink-0 ${isRtl ? 'rotate-180' : ''}`}
                  aria-hidden="true"
                />
              </Button>
            )}
          </div>

          {/* Selected Category Editorial Header */}
          {(() => {
            const catMedia = getCategoryMedia(activeCategory.id);
            const catName = getCategoryName(activeCategory.id, lang);
            return (
              <div className="grid items-center gap-5 overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--surface)] sm:grid-cols-12">
                <div className="aspect-[4/3] w-full overflow-hidden bg-[var(--surface-subtle)] sm:col-span-5 sm:h-full">
                  <SafeImage
                    src={catMedia?.imageUrl || ''}
                    alt={catMedia?.altText || catName}
                    width={catMedia?.width || 1200}
                    height={catMedia?.height || 896}
                    objectPosition={catMedia?.objectPosition}
                    fallbackMode="service"
                    fallbackLabel={catName}
                    loading="eager"
                    showSkeleton
                    containerClassName="h-full w-full"
                    className="h-full w-full object-cover"
                  />
                </div>
                <div className="p-5 sm:col-span-7 sm:p-6">
                  <p className="text-sm font-medium text-[var(--brand)]">
                    Phase {activeCategory.phase} · {activeCategory.subcategories.length} services
                    {activeCategory.pilotActive ? ' · Sample open' : ' · Expanding soon'}
                  </p>
                  <h3 className="font-display mt-1.5 text-2xl font-bold text-[var(--ink)] sm:text-3xl">
                    {catName}
                  </h3>
                  <p className="mt-2 max-w-xl text-[15px] leading-relaxed text-[var(--muted)] sm:text-base">
                    {catMedia?.shortDescription || activeCategory.shortDesc}
                  </p>
                  <p className="mt-4 text-sm font-medium text-[var(--ink)]">
                    Choose the exact work needed below:
                  </p>
                </div>
              </div>
            );
          })()}

          {/* Subtype Visual Grid — Every subtype gets its OWN distinct asset */}
          <div
            className={`grid gap-4 ${
              compact ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3' : 'grid-cols-1 min-[480px]:grid-cols-2 lg:grid-cols-4'
            }`}
          >
            {activeCategory.subcategories.map((sub) => {
              const media = getSubtypeMedia(activeCategory.id, sub);
              const isSelected =
                selectedCategoryId === activeCategory.id && selectedSubcategory === sub;
              return (
                <button
                  key={buildSubtypeKey(activeCategory.id, sub)}
                  type="button"
                  onClick={() => onSelectService(activeCategory.id, sub)}
                  aria-pressed={isSelected}
                  data-testid={`subtype-card-${activeCategory.id}-${media?.key.split(':')[1]}`}
                  className={`group flex h-full min-h-[44px] flex-col overflow-hidden rounded-2xl border text-start transition-colors duration-150 cursor-pointer ${
                    isSelected
                      ? 'border-[var(--brand)] bg-[var(--surface)] ring-2 ring-[var(--brand)]/25'
                      : 'border-[var(--line)] bg-[var(--surface)] hover:border-[var(--brand)]/70'
                  }`}
                >
                  <div className="relative aspect-[4/3] w-full overflow-hidden border-b border-[var(--line)]/60 bg-[var(--surface-subtle)]">
                    <SafeImage
                      src={media?.imageUrl || ''}
                      alt={media?.altText || sub}
                      width={media?.width || 480}
                      height={media?.height || 360}
                      fallbackMode="service"
                      fallbackLabel={sub}
                      loading="lazy"
                      showSkeleton
                      containerClassName="h-full w-full"
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                    />
                    {isSelected && (
                      <span
                        className="absolute end-2.5 top-2.5 flex h-7 w-7 items-center justify-center rounded-full bg-[var(--brand)] text-[var(--brand-ink)]"
                        aria-hidden="true"
                      >
                        <Check className="h-4 w-4" />
                      </span>
                    )}
                  </div>
                  <div className="flex flex-1 flex-col justify-between p-4">
                    <div>
                      <h4 className="font-display text-[15px] font-bold leading-snug text-[var(--ink)] sm:text-base">
                        {sub}
                      </h4>
                      <p className="mt-1.5 text-sm leading-relaxed text-[var(--muted)]">
                        {media?.shortDescription}
                      </p>
                    </div>
                    <div className="mt-3 flex items-center justify-between gap-2 text-sm font-semibold text-[var(--brand)]">
                      <span>{mode === 'picker' ? (isSelected ? 'Selected' : 'Select') : 'Choose service'}</span>
                      <ArrowRight
                        className={`h-4 w-4 shrink-0 transition-transform group-hover:translate-x-0.5 ${
                          isRtl ? 'rotate-180 group-hover:-translate-x-0.5' : ''
                        }`}
                        aria-hidden="true"
                      />
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="space-y-8">
          {/* Direct subtype matches when searching */}
          {matchingSubtypesAcrossAll.length > 0 && (
            <div className="space-y-3">
              <p className="text-sm font-semibold text-[var(--ink)]">
                Exact matching services ({matchingSubtypesAcrossAll.length})
              </p>
              <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
                {matchingSubtypesAcrossAll.map(({ category, subcategory, key }) => {
                  const media = getSubtypeMedia(category.id, subcategory);
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => onSelectService(category.id, subcategory)}
                      className="group flex items-center gap-3 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-3 text-start transition-colors hover:border-[var(--brand)] cursor-pointer min-h-[72px]"
                    >
                      <div className="h-14 w-16 shrink-0 overflow-hidden rounded-xl border border-[var(--line)]/60 bg-[var(--surface-subtle)]">
                        <SafeImage
                          src={media?.imageUrl || ''}
                          alt={media?.altText || subcategory}
                          width={480}
                          height={360}
                          fallbackMode="service"
                          loading="lazy"
                          className="h-full w-full object-cover"
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[15px] font-bold text-[var(--ink)]">
                          {subcategory}
                        </p>
                        <p className="truncate text-sm text-[var(--muted)]">
                          {getCategoryName(category.id, lang)}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Step 1: Category Photo Grid */}
          {filteredCategories.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[var(--line)] bg-[var(--surface-subtle)] px-6 py-12 text-center">
              <p className="font-display text-lg font-bold text-[var(--ink)]">
                No matching service found
              </p>
              <p className="mt-1.5 text-[15px] text-[var(--muted)]">
                Try a simpler word like pipe, switch, AC, lock, sofa, or laptop.
              </p>
              <Button
                variant="outline"
                size="md"
                className="mt-5 min-h-[44px]"
                onClick={() => {
                  setQuery('');
                  setPhaseFilter('ALL');
                }}
              >
                Show all {SERVICE_CATEGORIES.length} categories
              </Button>
            </div>
          ) : (
            <div
              className={`grid gap-5 ${
                compact
                  ? 'grid-cols-1 min-[480px]:grid-cols-2 lg:grid-cols-3'
                  : 'grid-cols-1 min-[480px]:grid-cols-2 lg:grid-cols-4'
              }`}
            >
              {filteredCategories.map((cat) => {
                const media = getCategoryMedia(cat.id);
                const catName = getCategoryName(cat.id, lang);
                const isSelected = selectedCategoryId === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => handleOpenCategory(cat.id)}
                    data-testid={`category-card-${cat.id}`}
                    className={`group flex h-full min-h-[44px] flex-col overflow-hidden rounded-2xl border text-start transition-colors duration-150 cursor-pointer ${
                      isSelected
                        ? 'border-[var(--brand)] bg-[var(--surface)] ring-2 ring-[var(--brand)]/25'
                        : 'border-[var(--line)] bg-[var(--surface)] hover:border-[var(--brand)]/70'
                    }`}
                  >
                    <div className="aspect-[4/3] w-full overflow-hidden border-b border-[var(--line)]/60 bg-[var(--surface-subtle)]">
                      <SafeImage
                        src={media?.imageUrl || ''}
                        alt={media?.altText || catName}
                        width={media?.width || 1200}
                        height={media?.height || 896}
                        objectPosition={media?.objectPosition}
                        fallbackMode="service"
                        fallbackLabel={catName}
                        loading="lazy"
                        showSkeleton
                        containerClassName="h-full w-full"
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                      />
                    </div>
                    <div className="flex flex-1 flex-col justify-between p-4 sm:p-5">
                      <div>
                        <p className="text-xs font-medium text-[var(--muted)]">
                          Phase {cat.phase} · {cat.subcategories.length} services
                          {cat.pilotActive ? ' · Sample open' : ''}
                        </p>
                        <h3 className="font-display mt-1.5 text-lg font-bold leading-snug text-[var(--ink)]">
                          {catName}
                        </h3>
                        <p className="mt-1.5 text-sm leading-relaxed text-[var(--muted)]">
                          {media?.shortDescription || cat.shortDesc}
                        </p>
                      </div>
                      <div className="mt-4 flex items-center justify-between gap-2 border-t border-[var(--line)]/70 pt-3 text-sm font-semibold text-[var(--brand)]">
                        <span>Explore options</span>
                        <ArrowRight
                          className={`h-4 w-4 shrink-0 transition-transform group-hover:translate-x-0.5 ${
                            isRtl ? 'rotate-180 group-hover:-translate-x-0.5' : ''
                          }`}
                          aria-hidden="true"
                        />
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
