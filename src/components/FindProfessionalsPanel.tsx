import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Heart,
  MapPin,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Star,
  UserCheck,
  X,
} from 'lucide-react';
import { SERVICE_CATEGORIES } from '../data/categories';
import { fairMatchScore } from '../data/sampleData';
import { Button, Card, Dialog, EmptyState, Input, Select, StatusBadge } from './ui';
import type { ProfessionalProfile } from '../types';

export type ProSortOption = 'fair' | 'nearest' | 'rating' | 'lowest_fee';

interface FindProfessionalsPanelProps {
  professionals: ProfessionalProfile[];
  mode: 'guest' | 'customer';
  isDemoData: boolean;
  savedIds?: string[];
  initialCategoryId?: string;
  onToggleSave?: (proId: string) => void;
  onSelectForRequest?: (pro: ProfessionalProfile) => void;
  onGuestSignIn?: () => void;
  onGuestExploreDemo?: () => void;
}

export const FindProfessionalsPanel: React.FC<FindProfessionalsPanelProps> = ({
  professionals,
  mode,
  isDemoData,
  savedIds = [],
  initialCategoryId = 'ALL',
  onToggleSave,
  onSelectForRequest,
  onGuestSignIn,
  onGuestExploreDemo,
}) => {
  const [queryText, setQueryText] = useState('');
  const [categoryId, setCategoryId] = useState(initialCategoryId || 'ALL');
  const [availableOnly, setAvailableOnly] = useState(false);
  const [eligibleOnly, setEligibleOnly] = useState(true);
  const [sortBy, setSortBy] = useState<ProSortOption>('fair');
  const [detailPro, setDetailPro] = useState<ProfessionalProfile | null>(null);

  const savedSet = useMemo(() => new Set(savedIds), [savedIds]);

  const categoryNameMap = useMemo(() => {
    const map = new Map<string, string>();
    SERVICE_CATEGORIES.forEach((c) => map.set(c.id, c.nameEn));
    return map;
  }, []);

  const filteredPros = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    const list = professionals.filter((pro) => {
      if (eligibleOnly && !pro.isEligible) return false;
      if (availableOnly && pro.availability !== 'AVAILABLE') return false;
      if (categoryId !== 'ALL') {
        const matchesCat =
          pro.primaryCategory === categoryId || pro.secondaryCategories.includes(categoryId);
        if (!matchesCat) return false;
      }
      if (q) {
        const catLabel = categoryNameMap.get(pro.primaryCategory) || pro.primaryCategory;
        const haystack = [
          pro.displayName,
          catLabel,
          pro.locality,
          pro.description,
          ...pro.subcategories,
          ...pro.skills,
          ...pro.serviceAreas,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    const sortCat = categoryId === 'ALL' ? '' : categoryId;
    return [...list].sort((a, b) => {
      if (sortBy === 'nearest') return a.distanceKm - b.distanceKm;
      if (sortBy === 'rating') return b.rating - a.rating || b.completedJobs - a.completedJobs;
      if (sortBy === 'lowest_fee') return a.visitCharge - b.visitCharge;
      return fairMatchScore(b, sortCat) - fairMatchScore(a, sortCat);
    });
  }, [availableOnly, categoryId, categoryNameMap, eligibleOnly, professionals, queryText, sortBy]);

  const activeFiltersCount =
    (queryText.trim() ? 1 : 0) +
    (categoryId !== 'ALL' ? 1 : 0) +
    (availableOnly ? 1 : 0) +
    (!eligibleOnly ? 1 : 0);

  const resetFilters = () => {
    setQueryText('');
    setCategoryId('ALL');
    setAvailableOnly(false);
    setEligibleOnly(true);
    setSortBy('fair');
  };

  return (
    <div className="space-y-4">
      <Card padding="md" className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-lg font-bold text-[var(--ink)]">
                Find Professionals
              </h2>
              {isDemoData && <StatusBadge tone="warning" label="Sample Directory" />}
            </div>
            <p className="mt-1 text-xs leading-relaxed text-[var(--muted)]">
              Search directly by skill, service, name, or neighbourhood — no automated assistant required.
            </p>
          </div>
          <p className="text-xs font-medium text-[var(--muted)]">
            {filteredPros.length} {filteredPros.length === 1 ? 'professional' : 'professionals'} found
          </p>
        </div>

        <div className="grid gap-3 md:grid-cols-12">
          <div className="relative md:col-span-5">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted)]"
              aria-hidden="true"
            />
            <Input
              aria-label="Search professionals by name, skill, or area"
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              placeholder="Search plumber, AC, MCB, Indiranagar..."
              className="pl-9 pr-9"
            />
            {queryText && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setQueryText('')}
                className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink)] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          <div className="md:col-span-4">
            <Select
              aria-label="Filter by service category"
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
            >
              <option value="ALL">All service categories</option>
              {SERVICE_CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nameEn}
                </option>
              ))}
            </Select>
          </div>

          <div className="md:col-span-3">
            <Select
              aria-label="Sort professionals"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as ProSortOption)}
            >
              <option value="fair">Sort: Fair match</option>
              <option value="nearest">Sort: Nearest</option>
              <option value="rating">Sort: Top rated</option>
              <option value="lowest_fee">Sort: Lowest visit charge</option>
            </Select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--muted)]">
            <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Filters:</span>
          </span>
          <label className="inline-flex min-h-[36px] cursor-pointer items-center gap-2 rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] px-3 text-[var(--ink)]">
            <input
              type="checkbox"
              checked={availableOnly}
              onChange={(e) => setAvailableOnly(e.target.checked)}
              className="h-4 w-4 accent-[var(--brand)]"
            />
            <span>Available now</span>
          </label>
          <label className="inline-flex min-h-[36px] cursor-pointer items-center gap-2 rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] px-3 text-[var(--ink)]">
            <input
              type="checkbox"
              checked={eligibleOnly}
              onChange={(e) => setEligibleOnly(e.target.checked)}
              className="h-4 w-4 accent-[var(--brand)]"
            />
            <span>Eligible profiles only</span>
          </label>
          {activeFiltersCount > 0 && (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex min-h-[36px] items-center px-2 font-semibold text-[var(--brand)] hover:underline cursor-pointer"
            >
              Reset filters
            </button>
          )}
        </div>
      </Card>

      {filteredPros.length === 0 ? (
        <EmptyState
          title="No matching professionals found"
          description="Try broadening your search, choosing another category, or disabling the availability filter."
          actionLabel="Show all professionals"
          onAction={resetFilters}
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {filteredPros.map((pro) => {
            const isSaved = savedSet.has(pro.uid);
            const catLabel = categoryNameMap.get(pro.primaryCategory) || pro.primaryCategory;
            return (
              <Card key={pro.uid} padding="md" className="flex flex-col justify-between gap-4">
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <img
                        src={pro.photoUrl}
                        alt={pro.displayName}
                        className="h-12 w-12 shrink-0 rounded-xl border border-[var(--line)] object-cover"
                      />
                      <div className="min-w-0">
                        <h3 className="truncate font-display text-base font-bold text-[var(--ink)]">
                          {pro.displayName}
                        </h3>
                        <p className="truncate text-xs text-[var(--muted)]">
                          {catLabel} · {pro.yearsExperience} yrs experience
                        </p>
                      </div>
                    </div>

                    {mode === 'customer' && onToggleSave && (
                      <button
                        type="button"
                        aria-label={isSaved ? `Remove ${pro.displayName} from saved` : `Save ${pro.displayName}`}
                        aria-pressed={isSaved}
                        onClick={() => onToggleSave(pro.uid)}
                        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition-colors cursor-pointer ${
                          isSaved
                            ? 'border-[var(--brand)] bg-[var(--brand-soft)] text-[var(--brand)]'
                            : 'border-[var(--line)] text-[var(--muted)] hover:border-[var(--brand)] hover:text-[var(--brand)]'
                        }`}
                      >
                        <Heart className={`h-4 w-4 ${isSaved ? 'fill-current' : ''}`} aria-hidden="true" />
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge
                      tone={pro.isEligible ? 'success' : 'warning'}
                      label={pro.isEligible ? pro.verificationStatus : 'Pending Review'}
                    />
                    <StatusBadge
                      tone={pro.availability === 'AVAILABLE' ? 'info' : 'neutral'}
                      label={pro.availability === 'AVAILABLE' ? 'Available' : pro.availability}
                    />
                    {pro.isDemo && <StatusBadge tone="neutral" label="Sample" />}
                  </div>

                  <p className="text-xs leading-relaxed text-[var(--muted)] line-clamp-2">
                    {pro.description || 'Residential and commercial service specialist.'}
                  </p>

                  <div className="grid grid-cols-2 gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] p-3 text-xs">
                    <div className="flex items-center gap-1.5 text-[var(--ink)]">
                      <MapPin className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]" aria-hidden="true" />
                      <span className="truncate">{pro.locality}</span>
                    </div>
                    <div className="flex items-center gap-1.5 text-[var(--ink)]">
                      <Star className="h-3.5 w-3.5 shrink-0 text-[var(--amber)]" aria-hidden="true" />
                      <span>
                        {pro.rating > 0 ? `${pro.rating.toFixed(1)} (${pro.completedJobs} jobs)` : 'New profile'}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 text-[var(--ink)]">
                      <Clock className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]" aria-hidden="true" />
                      <span>~{pro.expectedArrivalMin} min arrival</span>
                    </div>
                    <div className="font-semibold text-[var(--ink)]">
                      ₹{pro.visitCharge} visit charge
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 border-t border-[var(--line)] pt-3">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setDetailPro(pro)}
                  >
                    View Profile
                  </Button>

                  {mode === 'customer' && onSelectForRequest ? (
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={!pro.isEligible}
                      onClick={() => onSelectForRequest(pro)}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>{pro.isEligible ? 'Request Service' : 'Not Eligible Yet'}</span>
                    </Button>
                  ) : (
                    <>
                      {onGuestSignIn && (
                        <Button variant="primary" size="sm" onClick={onGuestSignIn}>
                          Sign In to Book
                        </Button>
                      )}
                      {onGuestExploreDemo && (
                        <Button variant="secondary" size="sm" onClick={onGuestExploreDemo}>
                          Explore Demo
                        </Button>
                      )}
                    </>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Profile Detail Dialog */}
      <Dialog
        open={Boolean(detailPro)}
        onClose={() => setDetailPro(null)}
        title={detailPro?.displayName || 'Professional Profile'}
        description={
          detailPro
            ? `${categoryNameMap.get(detailPro.primaryCategory) || detailPro.primaryCategory} · ${detailPro.locality}`
            : undefined
        }
        maxWidthClass="max-w-lg"
        variant="fullscreen-mobile"
      >
        {detailPro && (
          <div className="space-y-4 text-sm">
            <div className="flex items-center gap-3">
              <img
                src={detailPro.photoUrl}
                alt={detailPro.displayName}
                className="h-14 w-14 rounded-xl border border-[var(--line)] object-cover"
              />
              <div className="space-y-1">
                <div className="flex flex-wrap gap-2">
                  <StatusBadge
                    tone={detailPro.isEligible ? 'success' : 'warning'}
                    label={detailPro.verificationStatus}
                  />
                  {detailPro.isDemo && <StatusBadge tone="warning" label="Sample Profile" />}
                </div>
                <p className="text-xs text-[var(--muted)]">{detailPro.verificationSnapshotLabel}</p>
              </div>
            </div>

            <p className="leading-relaxed text-[var(--ink)]">{detailPro.description}</p>

            <div className="grid grid-cols-2 gap-3 rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] p-3 text-xs">
              <div>
                <p className="text-[var(--muted)]">Standard Visit Charge</p>
                <p className="mt-0.5 font-bold text-[var(--ink)]">₹{detailPro.visitCharge}</p>
              </div>
              <div>
                <p className="text-[var(--muted)]">Working Hours</p>
                <p className="mt-0.5 font-semibold text-[var(--ink)]">{detailPro.workingHours}</p>
              </div>
              <div>
                <p className="text-[var(--muted)]">Completed Jobs</p>
                <p className="mt-0.5 font-semibold text-[var(--ink)]">{detailPro.completedJobs}</p>
              </div>
              <div>
                <p className="text-[var(--muted)]">Confirmed Resolutions</p>
                <p className="mt-0.5 font-semibold text-[var(--ink)]">{detailPro.confirmedResolutions}</p>
              </div>
            </div>

            {detailPro.skills.length > 0 && (
              <div>
                <p className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-[var(--ink)]">
                  <UserCheck className="h-3.5 w-3.5 text-[var(--brand)]" aria-hidden="true" />
                  <span>Key Skills</span>
                </p>
                <ul className="list-disc space-y-1 pl-5 text-xs text-[var(--muted)]">
                  {detailPro.skills.map((skill) => (
                    <li key={skill}>{skill}</li>
                  ))}
                </ul>
              </div>
            )}

            {detailPro.serviceAreas.length > 0 && (
              <div>
                <p className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-[var(--ink)]">
                  <ShieldCheck className="h-3.5 w-3.5 text-[var(--brand)]" aria-hidden="true" />
                  <span>Service Areas</span>
                </p>
                <p className="text-xs text-[var(--muted)]">{detailPro.serviceAreas.join(', ')}</p>
              </div>
            )}

            <div className="flex flex-wrap justify-end gap-2 border-t border-[var(--line)] pt-4">
              <Button variant="outline" size="sm" onClick={() => setDetailPro(null)}>
                Close
              </Button>
              {mode === 'customer' && onSelectForRequest && detailPro.isEligible && (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    const target = detailPro;
                    setDetailPro(null);
                    onSelectForRequest(target);
                  }}
                >
                  Request Service
                </Button>
              )}
              {mode === 'guest' && onGuestSignIn && (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    setDetailPro(null);
                    onGuestSignIn();
                  }}
                >
                  Sign In to Book
                </Button>
              )}
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
};
