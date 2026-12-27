'use client';

import { useState, useEffect, useCallback } from 'react';
import {
  Users,
  Download,
  RefreshCw,
  Mail,
  Calendar,
  CheckCircle2,
  XCircle,
  Trash2,
  ChevronLeft,
  ChevronRight
} from 'lucide-react';
import {
  getNewslettersPaginated,
  updateNewsletterSubscriber,
  deleteNewsletterSubscriber
} from '../../../lib/adminApi';
import { escapeCsvCell } from '../../../lib/safeUrl';

function formatIstDate(val) {
  if (!val) return '—';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata'
  });
}

export default function NewsletterPage() {
  const [subscribers, setSubscribers] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 50, total: 0, pages: 1 });
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState(null);

  const fetchSubscribers = useCallback(async (page = 1) => {
    try {
      setLoading(true);
      setError(null);
      const res = await getNewslettersPaginated({ page, limit: 50 });
      setSubscribers(Array.isArray(res.data) ? res.data : []);
      setPagination({
        page: res.page || page,
        limit: res.limit || 50,
        total: res.total ?? (res.data?.length || 0),
        pages: res.pages || 1
      });
    } catch (err) {
      console.error('Failed to load subscribers:', err);
      setError(err.message || 'Failed to load newsletter subscribers');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchSubscribers(1);
  }, [fetchSubscribers]);

  const handleToggleActive = async (sub) => {
    const id = sub._id || sub.id;
    setBusyId(id);
    setError(null);
    try {
      await updateNewsletterSubscriber(id, { isActive: !sub.isActive });
      await fetchSubscribers(pagination.page);
    } catch (err) {
      setError(err.message || 'Failed to update subscriber status.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (sub) => {
    const id = sub._id || sub.id;
    if (!window.confirm(`Permanently delete subscriber ${sub.email}?`)) return;
    setBusyId(id);
    setError(null);
    try {
      await deleteNewsletterSubscriber(id);
      await fetchSubscribers(pagination.page);
    } catch (err) {
      setError(err.message || 'Failed to delete subscriber.');
    } finally {
      setBusyId(null);
    }
  };

  const exportToCSV = () => {
    if (!subscribers.length) return;
    const headers = ['Email', 'Name', 'Status', 'Subscribed Date'];
    const rows = subscribers.map((sub) => [
      escapeCsvCell(sub.email),
      escapeCsvCell(sub.name || ''),
      escapeCsvCell(sub.isActive ? 'Active' : 'Unsubscribed'),
      escapeCsvCell(formatIstDate(sub.createdAt))
    ]);

    const csv = [headers.map(escapeCsvCell).join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `unfoldinn_subscribers_p${pagination.page}_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const activeCount = subscribers.filter((s) => s.isActive).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-white p-6 rounded-2xl border border-slate-200/80 shadow-sm">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#D97724]/10 text-[#D97724] flex items-center justify-center font-bold">
              <Users size={18} />
            </div>
            Newsletter Subscribers
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Manage subscribed audience and export subscriber lists for mentorship newsletters.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => fetchSubscribers(pagination.page)}
            className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-600 bg-white hover:bg-slate-50 rounded-xl border border-slate-200 shadow-sm transition-colors"
            title="Refresh list"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            Refresh
          </button>
          <button
            type="button"
            onClick={exportToCSV}
            disabled={!subscribers.length}
            className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-gradient-to-r from-[#D97724] to-[#E07A28] hover:opacity-95 rounded-xl shadow-sm transition-all disabled:opacity-50"
          >
            <Download size={14} />
            Export Page CSV
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm flex items-center justify-between">
          <span>{error}</span>
          <button type="button" onClick={() => fetchSubscribers(pagination.page)} className="text-xs font-semibold underline">
            Retry
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">Total Subscribers</p>
          <p className="text-2xl font-bold text-slate-900 mt-1">{pagination.total}</p>
        </div>
        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">Active (This Page)</p>
          <p className="text-2xl font-bold text-emerald-600 mt-1">{activeCount}</p>
        </div>
        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">Unsubscribed (This Page)</p>
          <p className="text-2xl font-bold text-slate-400 mt-1">{subscribers.length - activeCount}</p>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
        {loading ? (
          <div className="p-12 text-center">
            <div className="w-8 h-8 border-4 border-[#D97724] border-t-transparent rounded-full animate-spin mx-auto mb-3" />
            <p className="text-slate-500 text-xs">Loading subscribers...</p>
          </div>
        ) : subscribers.length === 0 ? (
          <div className="p-12 text-center text-gray-500">
            <Mail className="mx-auto text-gray-400 mb-3" size={36} />
            <p className="font-medium text-gray-800">No subscribers yet</p>
            <p className="text-sm mt-1">When visitors subscribe through the website footer, they will appear here.</p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="bg-gray-50 border-b border-gray-200 text-gray-600 font-medium">
                    <th className="py-3.5 px-4">Email</th>
                    <th className="py-3.5 px-4">Name</th>
                    <th className="py-3.5 px-4">Status</th>
                    <th className="py-3.5 px-4">Date Subscribed</th>
                    <th className="py-3.5 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {subscribers.map((sub) => {
                    const id = sub._id || sub.id;
                    const busy = busyId === id;
                    return (
                      <tr key={id} className="hover:bg-gray-50/80 transition-colors">
                        <td className="py-3.5 px-4 font-medium text-gray-900">
                          <div className="flex items-center gap-2">
                            <Mail size={16} className="text-gray-400 shrink-0" />
                            <span>{sub.email}</span>
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-gray-600">{sub.name || '—'}</td>
                        <td className="py-3.5 px-4">
                          {sub.isActive ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-[#BDD9BF]/40 text-[#2E4052] border border-[#BDD9BF]">
                              <CheckCircle2 size={12} className="text-[#2E4052]" />
                              Active
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-gray-100 text-gray-600">
                              <XCircle size={12} />
                              Inactive
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-gray-500 text-xs">
                          <div className="flex items-center gap-1.5 whitespace-nowrap">
                            <Calendar size={14} className="text-gray-400" />
                            <span>{formatIstDate(sub.createdAt)}</span>
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleToggleActive(sub)}
                              className="px-2.5 py-1 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                            >
                              {sub.isActive ? 'Deactivate' : 'Activate'}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleDelete(sub)}
                              aria-label={`Delete ${sub.email}`}
                              className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                            >
                              <Trash2 size={15} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {pagination.pages > 1 && (
              <div className="px-6 py-4 border-t border-slate-100 flex items-center justify-between bg-slate-50/50 text-xs text-slate-600">
                <span>
                  Page {pagination.page} of {pagination.pages} ({pagination.total} total)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={pagination.page <= 1}
                    onClick={() => fetchSubscribers(pagination.page - 1)}
                    aria-label="Previous page"
                    className="p-1.5 rounded-lg border border-slate-200 bg-white disabled:opacity-40 hover:bg-slate-50"
                  >
                    <ChevronLeft size={16} />
                  </button>
                  <button
                    type="button"
                    disabled={pagination.page >= pagination.pages}
                    onClick={() => fetchSubscribers(pagination.page + 1)}
                    aria-label="Next page"
                    className="p-1.5 rounded-lg border border-slate-200 bg-white disabled:opacity-40 hover:bg-slate-50"
                  >
                    <ChevronRight size={16} />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
