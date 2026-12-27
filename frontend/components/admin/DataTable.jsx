'use client';

import { useEffect, useState } from 'react';
import { Search, ChevronLeft, ChevronRight } from 'lucide-react';

export default function DataTable({
  columns,
  data = [],
  isLoading,
  emptyMessage = 'No records found.',
  onRowClick,
  searchable = true,
  searchPlaceholder = 'Search...',
  searchKey = 'name',
  searchKeys,
  itemsPerPage = 10,
  serverPagination = null
}) {
  const [searchTerm, setSearchTerm] = useState('');
  const [currentPage, setCurrentPage] = useState(1);

  const safeData = Array.isArray(data) ? data : [];
  const keys = Array.isArray(searchKeys) && searchKeys.length > 0 ? searchKeys : [searchKey];
  const normalizedQuery = searchTerm.trim().toLowerCase();

  const filteredData =
    searchable && normalizedQuery && !serverPagination
      ? safeData.filter((item) =>
          keys.some((k) => {
            const val = item?.[k];
            if (val === null || val === undefined) return false;
            return String(val).toLowerCase().includes(normalizedQuery);
          })
        )
      : safeData;

  useEffect(() => {
    setCurrentPage(1);
  }, [safeData.length, normalizedQuery]);

  const isServer = Boolean(serverPagination);
  const effectivePage = isServer ? serverPagination.page || 1 : currentPage;
  const effectiveLimit = isServer ? serverPagination.limit || itemsPerPage : itemsPerPage;
  const totalCount = isServer ? serverPagination.total ?? safeData.length : filteredData.length;
  const totalPages = isServer
    ? Math.max(1, serverPagination.pages || Math.ceil(totalCount / effectiveLimit))
    : Math.max(1, Math.ceil(filteredData.length / effectiveLimit));
  const clampedPage = Math.min(effectivePage, totalPages);
  const startIndex = (clampedPage - 1) * effectiveLimit;
  const currentData = isServer ? safeData : filteredData.slice(startIndex, startIndex + effectiveLimit);

  const handleSearch = (e) => {
    const nextVal = e.target.value;
    setSearchTerm(nextVal);
    setCurrentPage(1);
    if (isServer && serverPagination.onSearchChange) {
      serverPagination.onSearchChange(nextVal);
    }
  };

  const handlePageChange = (nextPage) => {
    const target = Math.max(1, Math.min(totalPages, nextPage));
    if (isServer && serverPagination.onPageChange) {
      serverPagination.onPageChange(target);
    } else {
      setCurrentPage(target);
    }
  };

  return (
    <div className="bg-white dark:bg-[#111724] rounded-2xl shadow-sm border border-slate-200/90 dark:border-slate-800/90 overflow-hidden">
      {searchable && (
        <div className="p-4 sm:p-5 border-b border-slate-100 dark:border-slate-800/80 bg-slate-50/50 dark:bg-[#151D2E]/60 flex flex-wrap items-center justify-between gap-3">
          <div className="relative w-full sm:w-80">
            <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
              <Search size={16} className="text-slate-400 dark:text-slate-500" />
            </div>
            <input
              type="text"
              placeholder={searchPlaceholder}
              value={searchTerm}
              onChange={handleSearch}
              className="block w-full pl-9 pr-3.5 py-2 bg-white dark:bg-[#0E1420] border border-slate-200 dark:border-slate-700/80 rounded-xl text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-[#D97724]/25 focus:border-[#D97724] transition-all"
            />
          </div>
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {totalCount} record{totalCount === 1 ? '' : 's'} found
          </div>
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-slate-50 dark:bg-[#151D2E] border-b border-slate-200/80 dark:border-slate-800/90 text-slate-500 dark:text-slate-400 text-xs font-semibold uppercase tracking-wider">
              {columns.map((col, i) => (
                <th key={col.key || i} className="px-6 py-3.5 whitespace-nowrap">
                  {col.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-sm">
            {isLoading ? (
              Array.from({ length: 5 }).map((_, i) => (
                <tr key={i}>
                  {columns.map((_, j) => (
                    <td key={j} className="px-6 py-4">
                      <div className="h-4 bg-slate-100 dark:bg-slate-800 rounded-md animate-pulse w-3/4" />
                    </td>
                  ))}
                </tr>
              ))
            ) : currentData.length > 0 ? (
              currentData.map((row, i) => (
                <tr
                  key={row._id || row.id || i}
                  onClick={() => onRowClick && onRowClick(row)}
                  className={`hover:bg-[#FAF7F0]/60 dark:hover:bg-slate-800/45 transition-colors ${onRowClick ? 'cursor-pointer' : ''}`}
                >
                  {columns.map((col, j) => (
                    <td key={col.key || j} className="px-6 py-4 text-slate-800 dark:text-slate-200">
                      {col.render ? col.render(row[col.key], row) : row[col.key]}
                    </td>
                  ))}
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={columns.length} className="px-6 py-12 text-center text-slate-400 dark:text-slate-500 text-sm">
                  {emptyMessage}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <div className="px-6 py-4 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between bg-slate-50/50 dark:bg-[#151D2E]/60">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Showing <span className="font-semibold text-slate-700 dark:text-slate-200">{totalCount === 0 ? 0 : startIndex + 1}</span> to{' '}
            <span className="font-semibold text-slate-700 dark:text-slate-200">{Math.min(startIndex + effectiveLimit, totalCount)}</span> of{' '}
            <span className="font-semibold text-slate-700 dark:text-slate-200">{totalCount}</span>
          </p>
          <div className="flex items-center gap-2">
            <span className="text-xs text-slate-500 dark:text-slate-400 mr-1">
              Page {clampedPage} / {totalPages}
            </span>
            <button
              type="button"
              onClick={() => handlePageChange(clampedPage - 1)}
              disabled={clampedPage <= 1}
              aria-label="Previous page"
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0E1420] text-slate-600 dark:text-slate-300 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors shadow-sm"
            >
              <ChevronLeft size={16} />
            </button>
            <button
              type="button"
              onClick={() => handlePageChange(clampedPage + 1)}
              disabled={clampedPage >= totalPages}
              aria-label="Next page"
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0E1420] text-slate-600 dark:text-slate-300 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors shadow-sm"
            >
              <ChevronRight size={16} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
