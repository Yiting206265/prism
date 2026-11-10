'use client';

import { useEffect, useRef, useState } from 'react';
import { categoryGroups, getCategory } from '@/lib/categories';

interface Props {
  selected: string;
  onChange: (category: string) => void;
  counts?: Record<string, number>;
  countsLoading?: boolean;
  date?: string | null;
  /** Keep the full list open. Collapsing it while the page is still short
   *  pulls the scroll position back and the bar snaps open and shut. */
  holdOpen?: boolean;
}

const GROUPS = categoryGroups();

export default function CategorySelector({
  selected,
  onChange,
  counts = {},
  date = null,
  holdOpen = false,
}: Props) {
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [isExpandedWhileSticky, setIsExpandedWhileSticky] = useState(false);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const holdOpenRef = useRef(holdOpen);
  holdOpenRef.current = holdOpen;
  const selectedCategory = getCategory(selected);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    const strip = stripRef.current;
    if (!sentinel || !strip) return;

    const mobileQuery = window.matchMedia('(max-width: 640px)');
    let observer: IntersectionObserver;

    const sync = () => {
      if (holdOpenRef.current) {
        setIsCollapsed(false);
        setIsExpandedWhileSticky(false);
        return;
      }

      const headerHeight = mobileQuery.matches ? 48 : 64;
      const top = sentinel.getBoundingClientRect().top;
      const passedHeader = top < headerHeight - 1;

      if (!passedHeader) {
        // A small buffer so a one-frame layout shift cannot snap the list back open.
        if (top > headerHeight + 32) {
          setIsCollapsed(false);
          setIsExpandedWhileSticky(false);
        }
        return;
      }

      const compactHeight = mobileQuery.matches ? 44 : 48;
      const heightLoss = Math.max(0, strip.offsetHeight - compactHeight);
      const maxScrollAfter =
        document.documentElement.scrollHeight - window.innerHeight - heightLoss;
      const scrollNeeded = window.scrollY + top - headerHeight + 8;
      // Collapsing removes the tall list from the page. If that would pull
      // the scroll position back up over this sentinel, the bar opens and
      // closes in a loop. Wait until the page is long enough.
      if (maxScrollAfter >= scrollNeeded) setIsCollapsed(true);
    };

    const observeAtHeaderEdge = () => {
      observer?.disconnect();
      const headerHeight = mobileQuery.matches ? 48 : 64;

      observer = new IntersectionObserver(sync, {
        rootMargin: `-${headerHeight}px 0px 0px 0px`,
        threshold: 0,
      });

      observer.observe(sentinel);
      sync();
    };

    observeAtHeaderEdge();
    mobileQuery.addEventListener('change', observeAtHeaderEdge);
    window.addEventListener('resize', sync);
    window.visualViewport?.addEventListener('resize', sync);

    return () => {
      observer.disconnect();
      mobileQuery.removeEventListener('change', observeAtHeaderEdge);
      window.removeEventListener('resize', sync);
      window.visualViewport?.removeEventListener('resize', sync);
    };
  }, [holdOpen]);

  const showFullSelector = !isCollapsed || isExpandedWhileSticky;

  const handleCategoryChange = (category: string) => {
    onChange(category);
    if (isCollapsed) setIsExpandedWhileSticky(false);
  };

  return (
    <>
      <div ref={sentinelRef} className="cat-strip-sentinel" aria-hidden="true" />
      <div
        ref={stripRef}
        className={`cat-strip${isCollapsed ? ' is-collapsed' : ''}${
          isExpandedWhileSticky ? ' is-expanded' : ''
        }`}
      >
        {isCollapsed && (
          <div className="cat-strip-compact">
            <div className="cat-current">
              <span className="cat-current-name">
                {selectedCategory?.name ?? selected}
              </span>
            </div>
            <button
              type="button"
              className="cat-expand-btn"
              aria-expanded={isExpandedWhileSticky}
              aria-controls="category-options"
              onClick={() => setIsExpandedWhileSticky((expanded) => !expanded)}
            >
              {isExpandedWhileSticky ? 'Close' : 'All categories'}
              <span className="cat-expand-icon" aria-hidden="true">
                {isExpandedWhileSticky ? '−' : '+'}
              </span>
            </button>
          </div>
        )}

        {showFullSelector && (
          <div id="category-options" className="cat-strip-inner">
            {GROUPS.map((group) => (
              <div key={group.label} className="cat-row">
                <span className="cat-group-lbl" aria-hidden="true">
                  {group.label}
                </span>
                <div className="cat-row-scroll" role="tablist" aria-label={`${group.label} categories`}>
                  {group.categories.map((cat) => {
                    const count = counts[cat.id];
                    const hasCount = typeof count === 'number';
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        role="tab"
                        aria-selected={selected === cat.id}
                        className={`cat-btn${selected === cat.id ? ' active' : ''}`}
                        onClick={() => handleCategoryChange(cat.id)}
                        title={
                          hasCount
                            ? date
                              ? `${cat.label} — ${count.toLocaleString()} papers on ${date}`
                              : `${cat.label} — ${count.toLocaleString()} new today`
                            : cat.label
                        }
                      >
                        {cat.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
