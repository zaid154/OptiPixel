import React, { useState, useMemo, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Search, Folder, Sparkles, Calendar, X, Check } from 'lucide-react';

function getSectionLabel(ef) {
  const rel = (ef?.relPath || '').trim();
  if (!rel || rel.startsWith('📁')) return 'Special Archives';
  const parts = rel.split(/\s*>\s*/).filter(Boolean);
  if (parts.length <= 1) return 'Top-Level Event Folders';
  return parts.slice(0, -1).join(' > ');
}

function getTopGroupKey(ef) {
  const rel = (ef?.relPath || '').trim();
  if (!rel || rel.startsWith('📁')) return 'Special';
  const parts = rel.split(/\s*>\s*/).filter(Boolean);
  return parts.length <= 1 ? 'Top-Level' : parts[0];
}

export default function DestinationFolderPicker({
  file,
  eventFolders = [],
  value = '',
  onChange,
  rootDir = '',
  compact = false,
  placeholder = '-- Choose destination folder --',
  className = ''
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeSection, setActiveSection] = useState('ALL');
  const [coords, setCoords] = useState({ top: 0, left: 0, width: 320, openUp: false });

  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const inputRef = useRef(null);

  const cleanRoot = (rootDir || '').replace(/[\\/]+$/, '');
  const screenshotsPath = cleanRoot ? `${cleanRoot}\\Screenshots` : '';
  const lowerVal = (value || '').toLowerCase();

  const selectedLabel = useMemo(() => {
    if (!value) return placeholder;
    if (file?.suggestedFolder && file.suggestedFolder.toLowerCase() === lowerVal) {
      return `★ ${file.suggestedFolderName} (${file.suggestedRelPath || file.suggestedFolderName})`;
    }
    if (file?.dateMatchedFolder && file.dateMatchedFolder.toLowerCase() === lowerVal) {
      return `📅 ${file.dateMatchedFolderName} (${file.dateMatchedRelPath || file.dateMatchedFolderName})`;
    }
    if (screenshotsPath && screenshotsPath.toLowerCase() === lowerVal) {
      return '📁 Screenshots (Dedicated Archive)';
    }
    const found = eventFolders.find((ef) => ef.path?.toLowerCase() === lowerVal);
    if (found) return `${found.name} — (${found.relPath})`;
    return value.split(/[/\\]/).pop() || value;
  }, [value, lowerVal, file, eventFolders, screenshotsPath, placeholder]);

  const topSections = useMemo(() => {
    const counts = new Map();
    for (const ef of eventFolders) {
      const key = getTopGroupKey(ef);
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    return Array.from(counts.entries()).map(([name, count]) => ({ name, count }));
  }, [eventFolders]);

  const specialItems = useMemo(() => {
    const items = [];
    const seen = new Set();

    if (file?.suggestedFolder) {
      seen.add(file.suggestedFolder.toLowerCase());
      items.push({
        kind: 'suggested',
        path: file.suggestedFolder,
        name: file.suggestedFolderName || file.suggestedFolder.split(/[/\\]/).pop(),
        sub: file.suggestedRelPath || '',
        badge: 'AI Suggested'
      });
    }

    if (file?.dateMatchedFolder && !seen.has(file.dateMatchedFolder.toLowerCase())) {
      seen.add(file.dateMatchedFolder.toLowerCase());
      items.push({
        kind: 'date',
        path: file.dateMatchedFolder,
        name: file.dateMatchedFolderName || file.dateMatchedFolder.split(/[/\\]/).pop(),
        sub: file.dateMatchedRelPath || '',
        badge: 'Date Match'
      });
    }

    if (screenshotsPath && !seen.has(screenshotsPath.toLowerCase())) {
      seen.add(screenshotsPath.toLowerCase());
      items.push({
        kind: 'screenshots',
        path: screenshotsPath,
        name: 'Screenshots',
        sub: 'Dedicated Archive',
        badge: 'Archive'
      });
    }

    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (it) =>
        it.name.toLowerCase().includes(q) ||
        it.sub.toLowerCase().includes(q) ||
        it.badge.toLowerCase().includes(q)
    );
  }, [file, screenshotsPath, query]);

  const visibleSpecialItems = activeSection === 'ALL' ? specialItems : [];

  const groupedFolders = useMemo(() => {
    const specialSet = new Set([
      file?.suggestedFolder?.toLowerCase(),
      file?.dateMatchedFolder?.toLowerCase(),
      screenshotsPath ? screenshotsPath.toLowerCase() : null
    ].filter(Boolean));

    const q = query.trim().toLowerCase();
    const groups = new Map();

    for (const ef of eventFolders) {
      if (!ef?.path) continue;
      if (specialSet.has(ef.path.toLowerCase())) continue;

      const topKey = getTopGroupKey(ef);
      if (activeSection !== 'ALL' && topKey !== activeSection) continue;

      if (q) {
        const hay = `${ef.name || ''} ${ef.relPath || ''}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }

      const secLabel = getSectionLabel(ef);
      if (!groups.has(secLabel)) groups.set(secLabel, []);
      groups.get(secLabel).push(ef);
    }

    return Array.from(groups.entries());
  }, [eventFolders, file, screenshotsPath, activeSection, query]);

  const updatePosition = () => {
    if (!triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const desiredWidth = Math.max(rect.width, 320);
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUp = spaceBelow < 320 && rect.top > 320;
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - desiredWidth - 12));
    setCoords({
      top: openUp ? rect.top - 6 : rect.bottom + 6,
      left,
      width: Math.min(desiredWidth, window.innerWidth - 24),
      openUp
    });
  };

  useEffect(() => {
    if (!isOpen) return;
    updatePosition();
    setTimeout(() => inputRef.current?.focus(), 10);

    const handleOutside = (e) => {
      if (
        triggerRef.current?.contains(e.target) ||
        menuRef.current?.contains(e.target)
      ) {
        return;
      }
      setIsOpen(false);
    };
    const handleKey = (e) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    const handleScrollOrResize = (e) => {
      if (menuRef.current && menuRef.current.contains(e.target)) return;
      updatePosition();
    };

    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    window.addEventListener('resize', handleScrollOrResize);
    window.addEventListener('scroll', handleScrollOrResize, true);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('scroll', handleScrollOrResize, true);
    };
  }, [isOpen]);

  const handleSelect = (destPath) => {
    onChange?.(destPath);
    setIsOpen(false);
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          const next = !isOpen;
          if (next) {
            setQuery('');
            setActiveSection('ALL');
          }
          setIsOpen(next);
        }}
        title={selectedLabel}
        className={`w-full text-left font-semibold rounded-lg border transition cursor-pointer shadow-2xs font-mono flex items-center justify-between gap-1.5 ${
          compact ? 'text-xs px-2 py-1' : 'text-xs px-2.5 py-1.5'
        } ${
          value
            ? 'border-emerald-300 bg-emerald-50/80 hover:bg-emerald-50 text-emerald-950'
            : 'border-slate-300 bg-white hover:bg-slate-50 text-slate-700'
        } ${className}`}
      >
        <span className="truncate">{selectedLabel}</span>
        <ChevronDown className={`w-3.5 h-3.5 shrink-0 text-slate-500 transition ${isOpen ? 'rotate-180' : ''}`} />
      </button>

      {isOpen &&
        createPortal(
          <div
            ref={menuRef}
            onClick={(e) => e.stopPropagation()}
            style={{
              position: 'fixed',
              top: coords.top,
              left: coords.left,
              width: coords.width,
              transform: coords.openUp ? 'translateY(-100%)' : 'none',
              zIndex: 9999
            }}
            className="bg-white border border-slate-300 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[340px] text-slate-800 animate-in fade-in duration-100"
          >
            {/* Search Input */}
            <div className="p-2 border-b border-slate-200 bg-slate-50 space-y-1.5">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                <input
                  ref={inputRef}
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search folder or section (e.g. 5th sem, NSP)..."
                  className="w-full pl-8 pr-7 py-1.5 text-xs rounded-lg border border-slate-300 bg-white text-slate-800 placeholder-slate-400 focus:outline-none focus:border-emerald-500 font-mono"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    className="absolute right-2 top-1.5 p-0.5 rounded hover:bg-slate-200 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>

              {/* Quick Section Filter Chips */}
              {topSections.length > 1 && (
                <div className="flex items-center gap-1 overflow-x-auto pb-0.5 no-scrollbar">
                  <button
                    type="button"
                    onClick={() => setActiveSection('ALL')}
                    className={`px-2 py-0.5 rounded-md text-[10px] font-bold shrink-0 cursor-pointer transition ${
                      activeSection === 'ALL'
                        ? 'bg-emerald-600 text-white'
                        : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    All Sections
                  </button>
                  {topSections.map((sec) => (
                    <button
                      key={sec.name}
                      type="button"
                      onClick={() => setActiveSection(sec.name)}
                      className={`px-2 py-0.5 rounded-md text-[10px] font-semibold shrink-0 cursor-pointer transition ${
                        activeSection === sec.name
                          ? 'bg-amber-600 text-white'
                          : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      {sec.name} ({sec.count})
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Scrollable Options */}
            <div className="flex-1 overflow-y-auto p-1.5 space-y-2 text-xs">
              {visibleSpecialItems.length > 0 && (
                <div className="space-y-0.5">
                  <div className="px-2 py-0.5 text-[9.5px] font-bold uppercase tracking-wider text-emerald-700">
                    Recommended Destinations
                  </div>
                  {visibleSpecialItems.map((it) => {
                    const isSelected = it.path.toLowerCase() === lowerVal;
                    return (
                      <button
                        key={it.path}
                        type="button"
                        onClick={() => handleSelect(it.path)}
                        className={`w-full text-left px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 transition cursor-pointer ${
                          isSelected ? 'bg-emerald-600 text-white' : 'hover:bg-emerald-50 text-slate-800'
                        }`}
                      >
                        <div className="min-w-0 flex items-center gap-1.5">
                          {it.kind === 'suggested' ? (
                            <Sparkles className={`w-3.5 h-3.5 shrink-0 ${isSelected ? 'text-amber-200' : 'text-amber-500'}`} />
                          ) : it.kind === 'date' ? (
                            <Calendar className={`w-3.5 h-3.5 shrink-0 ${isSelected ? 'text-sky-200' : 'text-sky-600'}`} />
                          ) : (
                            <Folder className={`w-3.5 h-3.5 shrink-0 ${isSelected ? 'text-emerald-100' : 'text-emerald-600'}`} />
                          )}
                          <div className="min-w-0">
                            <div className="font-bold truncate">{it.name}</div>
                            {it.sub && (
                              <div className={`text-[10px] font-mono truncate ${isSelected ? 'text-emerald-100' : 'text-slate-500'}`}>
                                {it.sub}
                              </div>
                            )}
                          </div>
                        </div>
                        <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded shrink-0 ${
                          isSelected ? 'bg-white/20 text-white' : 'bg-emerald-100 text-emerald-800'
                        }`}>
                          {it.badge}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {groupedFolders.length === 0 && visibleSpecialItems.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-400 font-mono">
                  {query ? `No folder matching "${query}"` : 'No folders in this section'}
                </div>
              ) : (
                groupedFolders.map(([sectionLabel, list]) => (
                  <div key={sectionLabel} className="space-y-0.5">
                    <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-500 bg-slate-100/90 rounded-md sticky top-0 z-10 flex items-center justify-between">
                      <span className="truncate">{sectionLabel}</span>
                      <span className="font-mono text-[9.5px] text-slate-400 shrink-0">{list.length}</span>
                    </div>
                    {list.map((ef) => {
                      const isSelected = ef.path.toLowerCase() === lowerVal;
                      return (
                        <button
                          key={ef.path}
                          type="button"
                          onClick={() => handleSelect(ef.path)}
                          className={`w-full text-left px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 transition cursor-pointer ${
                            isSelected ? 'bg-emerald-600 text-white' : 'hover:bg-slate-100 text-slate-800'
                          }`}
                        >
                          <div className="min-w-0 flex items-center gap-1.5">
                            <Folder className={`w-3.5 h-3.5 shrink-0 ${isSelected ? 'text-white' : 'text-amber-500'}`} />
                            <div className="min-w-0">
                              <div className="font-semibold truncate">{ef.name}</div>
                              {ef.relPath && ef.relPath !== ef.name && (
                                <div className={`text-[10px] font-mono truncate ${isSelected ? 'text-emerald-100' : 'text-slate-400'}`}>
                                  {ef.relPath}
                                </div>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {ef.fileCount > 0 && (
                              <span className={`text-[9.5px] font-mono ${isSelected ? 'text-emerald-100' : 'text-slate-400'}`}>
                                {ef.fileCount}
                              </span>
                            )}
                            {isSelected && <Check className="w-3.5 h-3.5 text-white" />}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ))
              )}
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
