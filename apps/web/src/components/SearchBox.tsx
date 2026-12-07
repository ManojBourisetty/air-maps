import { useEffect, useRef, useState } from 'react';
import type { SearchResult } from '@air-maps/core';
import { api } from '../api';

const KIND_ICON: Record<string, string> = { airport: '✈', vertiport: 'H', waypoint: '◇', flight: '➤', spaceport: '🚀', region: '🌐' };

interface Props {
  placeholder: string;
  value?: string;
  placesOnly?: boolean;
  autoFocusKey?: boolean;
  onPick(r: SearchResult): void;
  className?: string;
  leading?: React.ReactNode;
  trailing?: React.ReactNode;
}

/** Google-style search with debounced suggestions and keyboard navigation. */
export function SearchBox({ placeholder, value, placesOnly, autoFocusKey, onPick, className, leading, trailing }: Props) {
  const [q, setQ] = useState(value ?? '');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => setQ(value ?? ''), [value]);

  useEffect(() => {
    if (!open || !q.trim()) return setResults([]);
    const id = setTimeout(async () => {
      try {
        const r = await api.search(q);
        setResults(placesOnly ? r.filter((x) => x.kind === 'airport' || x.kind === 'vertiport') : r);
        setActive(0);
      } catch {
        setResults([]);
      }
    }, 120);
    return () => clearTimeout(id);
  }, [q, open, placesOnly]);

  useEffect(() => {
    if (!autoFocusKey) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '/' && document.activeElement?.tagName !== 'INPUT') {
        e.preventDefault();
        input.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [autoFocusKey]);

  const pick = (r: SearchResult) => {
    setQ(r.title);
    setOpen(false);
    input.current?.blur();
    onPick(r);
  };

  return (
    <div className={`searchbox ${className ?? ''} ${open && results.length ? 'open' : ''}`}>
      <div className="searchbox-row">
        {leading}
        <input
          ref={input}
          value={q}
          placeholder={placeholder}
          aria-label={placeholder}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') setActive((a) => Math.min(results.length - 1, a + 1));
            else if (e.key === 'ArrowUp') setActive((a) => Math.max(0, a - 1));
            else if (e.key === 'Enter' && results[active]) pick(results[active]);
            else if (e.key === 'Escape') input.current?.blur();
          }}
        />
        {q && (
          <button className="icon-btn" aria-label="Clear" onClick={() => { setQ(''); setResults([]); input.current?.focus(); }}>
            ✕
          </button>
        )}
        {trailing}
      </div>
      {open && results.length > 0 && (
        <ul className="suggestions" role="listbox">
          {results.map((r, i) => (
            <li key={`${r.kind}-${r.id}`} role="option" aria-selected={i === active} className={i === active ? 'active' : ''} onMouseDown={() => pick(r)}>
              <span className={`sug-icon sug-${r.kind}`}>{KIND_ICON[r.kind]}</span>
              <span>
                <b>{r.title}</b>
                <small>{r.subtitle}</small>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
