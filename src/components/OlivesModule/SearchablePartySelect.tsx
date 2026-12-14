import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search, UserPlus, X } from 'lucide-react';
import { Party } from '../../types/stock';
import { Language, isRtlLang, tr } from '../../lib/i18n';

export function normalizePartySearchText(input: string): string {
  return (input || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Filters and ranks parties so prefix matches on name ("from the first letter")
 * appear immediately at the top, followed by word-prefix, substring, code, and phone matches.
 */
export function filterAndRankParties(parties: Party[], rawQuery: string): Party[] {
  const q = normalizePartySearchText(rawQuery);
  if (!q) return parties;

  const ranked: Array<{ party: Party; rank: number }> = [];

  for (const party of parties) {
    const normName = normalizePartySearchText(party.name || '');
    const normCode = normalizePartySearchText(party.code || '');
    const normPhone = normalizePartySearchText(party.phone || '');

    let rank = -1;
    if (normName.startsWith(q)) {
      rank = 0;
    } else if (normName.split(' ').some((word) => word.startsWith(q))) {
      rank = 1;
    } else if (normCode.startsWith(q) || normName.includes(q)) {
      rank = 2;
    } else if (normCode.includes(q) || normPhone.includes(q)) {
      rank = 3;
    }

    if (rank !== -1) {
      ranked.push({ party, rank });
    }
  }

  ranked.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    return (a.party.name || '').localeCompare(b.party.name || '', undefined, {
      sensitivity: 'base',
    });
  });

  return ranked.map((entry) => entry.party);
}

interface SearchablePartySelectProps {
  parties: Party[];
  value: string;
  onChange: (partyId: string) => void;
  lang: Language;
  disabled?: boolean;
  emptyLabel?: string;
  onQuickAddProducer?: (suggestedName: string) => void;
}

export const SearchablePartySelect: React.FC<SearchablePartySelectProps> = ({
  parties,
  value,
  onChange,
  lang,
  disabled = false,
  emptyLabel,
  onQuickAddProducer,
}) => {
  const isRtl = isRtlLang(lang);
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(0);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const selectedParty = useMemo(
    () => parties.find((p) => p.id === value) || null,
    [parties, value]
  );

  const filteredParties = useMemo(
    () => filterAndRankParties(parties, searchQuery),
    [parties, searchQuery]
  );

  useEffect(() => {
    if (!isOpen) return;
    setHighlightedIndex(0);
    const timer = window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 10);
    return () => window.clearTimeout(timer);
  }, [isOpen]);

  useEffect(() => {
    setHighlightedIndex(0);
  }, [searchQuery]);

  useEffect(() => {
    if (!isOpen) return;
    const handleOutsidePointerDown = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('pointerdown', handleOutsidePointerDown);
    return () => document.removeEventListener('pointerdown', handleOutsidePointerDown);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const el = optionRefs.current[highlightedIndex];
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [highlightedIndex, isOpen]);

  const handleSelectParty = (partyId: string) => {
    onChange(partyId);
    setIsOpen(false);
    setSearchQuery('');
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (filteredParties.length > 0) {
        setHighlightedIndex((prev) => (prev + 1) % filteredParties.length);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (filteredParties.length > 0) {
        setHighlightedIndex((prev) => (prev - 1 + filteredParties.length) % filteredParties.length);
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      const target = filteredParties[highlightedIndex];
      if (target) {
        handleSelectParty(target.id);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setIsOpen(false);
    }
  };

  return (
    <div ref={containerRef} className="relative z-30">
      <button
        type="button"
        disabled={disabled}
        onClick={() => {
          if (disabled) return;
          setIsOpen((prev) => {
            const next = !prev;
            if (next) setSearchQuery('');
            return next;
          });
        }}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        className={`w-full px-3 py-2.5 bg-[#120f1e]/90 border rounded-xl text-xs font-semibold text-white flex items-center justify-between gap-2 transition cursor-pointer disabled:opacity-50 ${
          isOpen
            ? 'border-violet-400 ring-2 ring-violet-500/25'
            : 'border-violet-300/20 hover:border-violet-300/40'
        }`}
      >
        <span className="truncate text-start">
          {selectedParty ? (
            <>
              <span className="font-bold text-white">{selectedParty.name}</span>{' '}
              <span className="font-mono text-violet-300/80">({selectedParty.code})</span>
              {selectedParty.phone ? (
                <span className="text-violet-300/65 font-mono"> · {selectedParty.phone}</span>
              ) : null}
            </>
          ) : (
            <span className="text-violet-300/60">
              {emptyLabel ||
                (parties.length === 0
                  ? tr(lang, '-- Aucun producteur enregistré --', '-- لا يوجد فلاحون مسجلون --')
                  : tr(lang, '-- Sélectionner un client / producteur --', '-- اختر الحريف / الفلاح --'))}
            </span>
          )}
        </span>
        <ChevronDown
          className={`w-4 h-4 text-violet-300/80 shrink-0 transition-transform duration-150 ${
            isOpen ? 'rotate-180 text-violet-200' : ''
          }`}
        />
      </button>

      {isOpen && (
        <div
          role="listbox"
          className="absolute left-0 right-0 top-full mt-1.5 bg-[#161228] border border-violet-300/25 rounded-2xl shadow-2xl overflow-hidden z-40"
        >
          {/* Search input right inside the dropdown */}
          <div className="p-2 border-b border-violet-300/15 bg-[#1c1730]/95 flex items-center gap-2">
            <div className="relative flex-1">
              <Search
                className={`w-3.5 h-3.5 text-violet-300/70 absolute ${
                  isRtl ? 'right-2.5' : 'left-2.5'
                } top-1/2 -translate-y-1/2 pointer-events-none`}
              />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={handleSearchKeyDown}
                placeholder={tr(
                  lang,
                  'Rechercher client (nom, code, tél)...',
                  'ابحث عن الحريف (الاسم، الرمز، الهاتف)...'
                )}
                className={`w-full ${
                  isRtl ? 'pr-8 pl-7' : 'pl-8 pr-7'
                } py-2 bg-[#110e1d] border border-violet-300/25 focus:border-violet-400 focus:outline-none rounded-xl text-xs font-medium text-white placeholder-violet-300/45`}
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    searchInputRef.current?.focus();
                  }}
                  aria-label={tr(lang, 'Effacer la recherche', 'مسح البحث')}
                  className={`absolute ${
                    isRtl ? 'left-2' : 'right-2'
                  } top-1/2 -translate-y-1/2 text-violet-300/60 hover:text-white p-0.5 cursor-pointer`}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <span className="px-2 py-1 rounded-lg bg-white/[0.06] border border-violet-300/15 text-[10px] font-mono font-bold text-violet-200/80 shrink-0 tabular-nums">
              {filteredParties.length}/{parties.length}
            </span>
          </div>

          {/* Matching clients list */}
          <div className="max-h-56 sm:max-h-64 overflow-y-auto p-1.5 space-y-0.5">
            {filteredParties.length === 0 ? (
              <div className="py-5 px-3 text-center space-y-2.5">
                <p className="text-xs text-violet-300/70">
                  {parties.length === 0
                    ? tr(lang, 'Aucun client enregistré.', 'لا يوجد أي حريف مسجل.')
                    : tr(
                        lang,
                        'Aucun client trouvé pour "{q}".',
                        'لم يتم العثور على حريف لـ "{q}".',
                        { q: searchQuery.trim() }
                      )}
                </p>
                {onQuickAddProducer && searchQuery.trim() && (
                  <button
                    type="button"
                    onClick={() => {
                      const suggested = searchQuery.trim();
                      setIsOpen(false);
                      setSearchQuery('');
                      onQuickAddProducer(suggested);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600/85 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold transition cursor-pointer"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>
                      {tr(
                        lang,
                        'Ajouter "{name}"',
                        'إضافة "{name}"',
                        { name: searchQuery.trim() }
                      )}
                    </span>
                  </button>
                )}
              </div>
            ) : (
              filteredParties.map((party, idx) => {
                const isSelected = party.id === value;
                const isHighlighted = idx === highlightedIndex;
                return (
                  <button
                    key={party.id}
                    ref={(el) => {
                      optionRefs.current[idx] = el;
                    }}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setHighlightedIndex(idx)}
                    onClick={() => handleSelectParty(party.id)}
                    className={`w-full px-3 py-2 rounded-xl text-xs flex items-center justify-between gap-2 transition cursor-pointer min-h-[38px] ${
                      isSelected
                        ? 'bg-emerald-500/20 border border-emerald-400/40 text-emerald-100'
                        : isHighlighted
                        ? 'bg-violet-500/20 border border-violet-400/30 text-white'
                        : 'border border-transparent text-violet-100 hover:bg-white/[0.06]'
                    }`}
                  >
                    <div className="min-w-0 text-start flex-1">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-bold truncate">{party.name}</span>
                        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white/[0.07] text-violet-200/80 shrink-0">
                          {party.code}
                        </span>
                      </div>
                      {party.phone && (
                        <div className="text-[10.5px] font-mono text-violet-300/65 truncate mt-0.5" dir="ltr">
                          {party.phone}
                        </div>
                      )}
                    </div>
                    {isSelected && <Check className="w-4 h-4 text-emerald-300 shrink-0" />}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
