'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, Check, Clock, ChevronRight, Globe, Sun, Sunset, Moon } from 'lucide-react';
import {
  STANDARD_TIME_SLOTS,
  getIstTodayIso,
  addDaysToIsoDate,
  getUpcomingIstDays,
  formatIstDateDisplay
} from '../lib/istDate';

function splitSlotLabel(slot) {
  const match = String(slot || '').match(/^(.+?)\s*\(([^)]+)\)\s*$/);
  if (match) {
    return { timeRange: match[1].trim(), period: match[2].trim() };
  }
  return { timeRange: String(slot || ''), period: '' };
}

function getTimeGroup(slot) {
  const lower = String(slot || '').toLowerCase();
  if (lower.includes('morning') || /\b(0?[6-9]|1[01]):\d{2}\s*am\b/.test(lower)) return 'Morning';
  if (lower.includes('afternoon') || /\b(12|0?[1-4]):\d{2}\s*pm\b/.test(lower)) return 'Afternoon';
  return 'Evening';
}

const GROUP_META = {
  Morning: { label: 'Morning', Icon: Sun },
  Afternoon: { label: 'Afternoon', Icon: Sunset },
  Evening: { label: 'Evening', Icon: Moon }
};

function getUnavailableLabel(info) {
  if (!info || info.available !== false) return '';
  if (info.reason === 'past') return 'Passed';
  if (info.reason === 'mentor_unavailable') return 'Unavailable';
  return 'Booked';
}

/**
 * Apple HIG-inspired inline Date & Time Slot Picker.
 * Strictly synchronized to IST (Asia/Kolkata) so users in any timezone can never pick a past IST date.
 */
export default function AppleSlotPicker({
  selectedDate,
  selectedTime,
  onDateChange,
  onTimeChange,
  slotStatusMap = {},
  slots = STANDARD_TIME_SLOTS,
  loading = false,
  error = null,
  onRetry = null
}) {
  const todayIso = getIstTodayIso();
  const tomorrowIso = addDaysToIsoDate(todayIso, 1);
  const upcomingDays = useMemo(() => getUpcomingIstDays(14), [todayIso]);
  const [showCustomDate, setShowCustomDate] = useState(false);
  const autoAdvancedRef = useRef(false);
  const onDateChangeRef = useRef(onDateChange);

  useEffect(() => {
    onDateChangeRef.current = onDateChange;
  }, [onDateChange]);

  // Ensure initial date is always valid IST today (never empty or yesterday)
  useEffect(() => {
    if (!selectedDate || selectedDate < todayIso) {
      onDateChangeRef.current?.(todayIso);
    }
  }, [selectedDate, todayIso]);

  const effectiveDate = selectedDate && selectedDate >= todayIso ? selectedDate : todayIso;
  const isInStrip = upcomingDays.some((d) => d.iso === effectiveDate);

  const slotList = useMemo(() => {
    const dynamicSlots = Object.keys(slotStatusMap || {});
    return dynamicSlots.length > 0 ? dynamicSlots : slots;
  }, [slotStatusMap, slots]);

  const availableCount = useMemo(() => {
    if (error) return 0;
    return slotList.filter((slot) => {
      const info = slotStatusMap[slot];
      return !info || info.available !== false;
    }).length;
  }, [slotList, slotStatusMap, error]);

  // If today has zero remaining slots after live check, seamlessly jump to tomorrow once
  useEffect(() => {
    if (
      !loading &&
      !error &&
      !autoAdvancedRef.current &&
      effectiveDate === todayIso &&
      Object.keys(slotStatusMap || {}).length > 0 &&
      availableCount === 0
    ) {
      autoAdvancedRef.current = true;
      onDateChangeRef.current?.(tomorrowIso);
    }
  }, [loading, error, effectiveDate, todayIso, tomorrowIso, slotStatusMap, availableCount]);

  const groupedSlots = useMemo(() => {
    const groups = { Morning: [], Afternoon: [], Evening: [] };
    for (const slot of slotList) {
      groups[getTimeGroup(slot)].push(slot);
    }
    return Object.entries(groups).filter(([, list]) => list.length > 0);
  }, [slotList]);

  return (
    <div className="space-y-5">
      {/* Apple-style Date Section Header */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-400 dark:text-slate-500">
              Select Date
            </p>
            <p className="text-sm font-semibold text-slate-900 dark:text-white tracking-tight mt-0.5">
              {formatIstDateDisplay(effectiveDate, { weekday: 'long', month: 'long', includeYear: true })}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-slate-100 dark:bg-white/10 text-slate-600 dark:text-slate-300">
              <Globe size={11} className="text-[#D97724]" />
              IST (India)
            </span>
            <button
              type="button"
              onClick={() => setShowCustomDate((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-all border ${
                showCustomDate || !isInStrip
                  ? 'border-[#1E1B2E] dark:border-white bg-[#1E1B2E] text-white dark:bg-white dark:text-[#1E1B2E]'
                  : 'border-slate-200 dark:border-white/15 bg-white dark:bg-white/5 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/10'
              }`}
            >
              <Calendar size={12} />
              {!isInStrip ? formatIstDateDisplay(effectiveDate) : 'Calendar'}
            </button>
          </div>
        </div>

        {/* Horizontal Apple Calendar Strip (14 upcoming IST days) */}
        <div
          className="flex gap-2 overflow-x-auto pb-1.5 -mx-1 px-1 snap-x snap-mandatory"
          style={{ scrollbarWidth: 'none' }}
        >
          {upcomingDays.map((day) => {
            const isSelected = effectiveDate === day.iso;
            return (
              <button
                key={day.iso}
                type="button"
                onClick={() => {
                  onDateChange(day.iso);
                  setShowCustomDate(false);
                }}
                aria-pressed={isSelected}
                className={`snap-start shrink-0 w-[68px] min-h-[78px] rounded-[20px] px-2 py-2.5 flex flex-col items-center justify-center gap-0.5 transition-all duration-200 border ${
                  isSelected
                    ? 'bg-[#1E1B2E] dark:bg-white text-white dark:text-[#1E1B2E] border-transparent shadow-md shadow-slate-900/15 scale-[1.02]'
                    : 'bg-white/90 dark:bg-white/[0.04] text-slate-700 dark:text-slate-200 border-slate-200/80 dark:border-white/10 hover:border-slate-300 dark:hover:border-white/25 hover:bg-slate-50/80 dark:hover:bg-white/[0.08]'
                }`}
              >
                <span
                  className={`text-[10px] font-semibold uppercase tracking-wider ${
                    isSelected
                      ? 'text-amber-300 dark:text-[#D97724]'
                      : day.isToday
                      ? 'text-[#D97724]'
                      : 'text-slate-400 dark:text-slate-500'
                  }`}
                >
                  {day.isToday ? 'Today' : day.weekdayShort}
                </span>
                <span className="text-xl font-bold leading-tight tabular-nums tracking-tight">
                  {day.dayNum}
                </span>
                <span
                  className={`text-[10px] font-medium ${
                    isSelected ? 'text-white/75 dark:text-slate-500' : 'text-slate-400 dark:text-slate-500'
                  }`}
                >
                  {day.monthShort}
                </span>
              </button>
            );
          })}
        </div>

        {/* Optional Native Calendar Picker for dates > 14 days out */}
        {showCustomDate && (
          <div className="p-3.5 rounded-2xl bg-slate-50/90 dark:bg-white/[0.04] border border-slate-200/80 dark:border-white/10 flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
              Pick any future date (IST):
            </span>
            <input
              type="date"
              min={todayIso}
              value={effectiveDate}
              onChange={(e) => {
                const next = e.target.value;
                if (next && next >= todayIso) {
                  onDateChange(next);
                }
              }}
              className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-white/15 bg-white dark:bg-[#1E1B2E] text-sm font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#D97724]/30 tabular-nums"
            />
          </div>
        )}
      </div>

      {/* Apple-style Grouped Time Slots */}
      <div className="space-y-4 pt-1">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-400 dark:text-slate-500">
            <Clock size={12} className="text-[#D97724]" />
            Available Times · 45 min
          </span>
          {!loading && (
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 tabular-nums">
              {availableCount} {availableCount === 1 ? 'slot' : 'slots'} open
            </span>
          )}
        </div>

        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {[1, 2, 3, 4].map((n) => (
              <div
                key={n}
                className="h-[52px] rounded-2xl bg-slate-100 dark:bg-white/[0.06] animate-pulse"
              />
            ))}
          </div>
        ) : error ? (
          <div role="alert" className="p-5 rounded-2xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-500/30 text-center space-y-3">
            <p className="text-sm font-medium text-red-700 dark:text-red-300">
              {error}
            </p>
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#1E1B2E] dark:bg-white text-white dark:text-[#1E1B2E] text-xs font-semibold hover:opacity-90 transition-opacity"
              >
                Retry Live Availability
              </button>
            )}
          </div>
        ) : availableCount === 0 ? (
          <div className="p-5 rounded-2xl bg-slate-50/90 dark:bg-white/[0.04] border border-slate-200/70 dark:border-white/10 text-center space-y-3">
            <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
              No open slots left on {formatIstDateDisplay(effectiveDate)}.
            </p>
            <button
              type="button"
              onClick={() => onDateChange(addDaysToIsoDate(effectiveDate, 1))}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#1E1B2E] dark:bg-white text-white dark:text-[#1E1B2E] text-xs font-semibold hover:opacity-90 transition-opacity"
            >
              Check {formatIstDateDisplay(addDaysToIsoDate(effectiveDate, 1))}
              <ChevronRight size={14} />
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {groupedSlots.map(([groupKey, groupList]) => {
              const { label, Icon } = GROUP_META[groupKey];
              return (
                <div key={groupKey} className="space-y-2">
                  <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400">
                    <Icon size={13} className="text-[#D97724]/80" />
                    {label}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {groupList.map((slot) => {
                      const info = slotStatusMap[slot];
                      const unavailable = Boolean(info && info.available === false);
                      const reasonLabel = getUnavailableLabel(info);
                      const isSelected = selectedTime === slot;
                      const { timeRange } = splitSlotLabel(slot);

                      return (
                        <button
                          key={slot}
                          type="button"
                          disabled={unavailable}
                          onClick={() => onTimeChange(slot)}
                          aria-pressed={isSelected}
                          className={`min-h-[48px] px-4 py-2.5 rounded-2xl border text-left transition-all duration-150 flex items-center justify-between gap-2 ${
                            unavailable
                              ? 'border-slate-100 dark:border-white/5 bg-slate-50/70 dark:bg-white/[0.02] text-slate-400 dark:text-slate-600 cursor-not-allowed'
                              : isSelected
                              ? 'border-[#D97724] bg-[#D97724]/[0.09] dark:bg-[#D97724]/20 text-slate-900 dark:text-white shadow-sm ring-1 ring-[#D97724]/30'
                              : 'border-slate-200/90 dark:border-white/10 bg-white dark:bg-white/[0.04] text-slate-800 dark:text-slate-100 hover:border-slate-300 dark:hover:border-white/25 hover:bg-slate-50/70 dark:hover:bg-white/[0.08]'
                          }`}
                        >
                          <span
                            className={`text-[13px] font-semibold tabular-nums tracking-tight ${
                              unavailable ? 'line-through' : ''
                            }`}
                          >
                            {timeRange}
                          </span>

                          {unavailable ? (
                            <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-slate-200/70 dark:bg-white/10 text-slate-500 dark:text-slate-400">
                              {reasonLabel}
                            </span>
                          ) : isSelected ? (
                            <span className="w-5 h-5 rounded-full bg-[#D97724] text-white flex items-center justify-center shrink-0">
                              <Check size={12} strokeWidth={3} />
                            </span>
                          ) : (
                            <span className="w-2 h-2 rounded-full bg-emerald-500/70 shrink-0" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
