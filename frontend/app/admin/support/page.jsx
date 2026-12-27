'use client';

import { useEffect, useState, useCallback } from 'react';
import { getSupportTicketsPaginated, updateSupportTicket, deleteSupportTicket } from '../../../lib/adminApi';
import { isSafeActionUrl } from '../../../lib/safeUrl';
import DataTable from '../../../components/admin/DataTable';
import StatusBadge from '../../../components/admin/StatusBadge';
import Modal from '../../../components/admin/Modal';
import { Mail, ExternalLink, Trash2 } from 'lucide-react';

export default function AdminSupportPage() {
  const [tickets, setTickets] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 50, total: 0, pages: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [modalError, setModalError] = useState('');
  const [selectedTicket, setSelectedTicket] = useState(null);
  const [statusFilter, setStatusFilter] = useState('all');
  const [editForm, setEditForm] = useState({ status: 'open', priority: 'medium', adminNotes: '' });
  const [saving, setSaving] = useState(false);

  const fetchData = useCallback(async (page = 1) => {
    setLoading(true);
    setError('');
    try {
      const query = statusFilter !== 'all' ? `status=${encodeURIComponent(statusFilter)}` : '';
      const res = await getSupportTicketsPaginated({ page, limit: 50, query });
      setTickets(Array.isArray(res.data) ? res.data : []);
      setPagination({
        page: res.page || page,
        limit: res.limit || 50,
        total: res.total ?? (res.data?.length || 0),
        pages: res.pages || 1
      });
    } catch (err) {
      console.error('Error fetching support tickets:', err);
      setError(err.message || 'Failed to load support tickets.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    fetchData(1);
  }, [fetchData]);

  const handleRowClick = (row) => {
    setSelectedTicket(row);
    setModalError('');
    const normalizedStatus = row.status === 'investigating' ? 'in_progress' : (row.status || 'open');
    setEditForm({
      status: normalizedStatus,
      priority: row.priority || 'medium',
      adminNotes: row.adminNotes || ''
    });
  };

  const handleSave = async () => {
    if (!selectedTicket) return;
    setSaving(true);
    setModalError('');
    try {
      await updateSupportTicket(selectedTicket._id || selectedTicket.id, editForm);
      setSelectedTicket(null);
      await fetchData(pagination.page);
    } catch (err) {
      setModalError(err.message || 'Failed to update ticket.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id, e) => {
    e?.stopPropagation();
    if (!window.confirm('Are you sure you want to remove this support ticket?')) return;
    setModalError('');
    setError('');
    try {
      await deleteSupportTicket(id);
      if ((selectedTicket?._id || selectedTicket?.id) === id) setSelectedTicket(null);
      await fetchData(pagination.page);
    } catch (err) {
      setModalError(err.message || 'Failed to delete ticket.');
      setError(err.message || 'Failed to delete ticket.');
    }
  };

  const formatCategory = (cat) => {
    if (!cat) return 'General';
    return String(cat).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  };

  const columns = [
    {
      key: 'subject',
      label: 'Subject',
      render: (val, row) => (
        <div className="max-w-[240px]">
          <span className="font-semibold text-[#5B4632] block truncate">{val}</span>
          <span className="text-xs text-gray-500 font-mono block">{formatCategory(row.category)}</span>
        </div>
      )
    },
    { key: 'name', label: 'Reported By' },
    { key: 'email', label: 'Email' },
    {
      key: 'priority',
      label: 'Priority',
      render: (val) => {
        const colors = {
          low: 'bg-gray-100 text-gray-700',
          medium: 'bg-blue-100 text-blue-800',
          high: 'bg-orange-100 text-orange-800',
          urgent: 'bg-red-100 text-red-800 font-bold'
        };
        return (
          <span className={`px-2.5 py-0.5 rounded-full text-xs font-mono uppercase tracking-wider ${colors[val] || colors.medium}`}>
            {val || 'medium'}
          </span>
        );
      }
    },
    { key: 'status', label: 'Status', render: (val) => <StatusBadge status={val} /> },
    {
      key: 'createdAt',
      label: 'Date',
      render: (val) => (val ? new Date(val).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' }) : '—')
    }
  ];

  const isSafeExternalPageUrl = (url) => {
    if (!url) return false;
    return /^https?:\/\//i.test(String(url)) || isSafeActionUrl(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-5 rounded-2xl border border-gray-200 shadow-sm">
        <div>
          <h1 className="text-xl font-serif font-bold text-[#5B4632]">Website Support &amp; Bug Tickets</h1>
          <p className="text-xs text-gray-500 mt-0.5">Manage user bug reports, technical queries, and platform issues.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {['all', 'open', 'in_progress', 'resolved', 'closed'].map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 rounded-lg text-xs font-mono uppercase tracking-wider transition-colors ${
                statusFilter === st
                  ? 'bg-[#5B4632] text-white font-bold'
                  : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
              }`}
            >
              {st.replace('_', ' ')}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div role="alert" className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm flex items-center justify-between">
          <span>{error}</span>
          <button type="button" onClick={() => fetchData(pagination.page)} className="text-xs font-semibold underline">
            Retry
          </button>
        </div>
      )}

      <DataTable
        columns={columns}
        data={tickets}
        isLoading={loading}
        onRowClick={handleRowClick}
        searchPlaceholder="Search by subject, name, or email..."
        searchKeys={['subject', 'name', 'email']}
        serverPagination={{
          ...pagination,
          onPageChange: (nextPage) => fetchData(nextPage)
        }}
      />

      <Modal
        isOpen={!!selectedTicket}
        onClose={() => setSelectedTicket(null)}
        title="Support Ticket Details"
        actions={
          <div className="flex items-center justify-between w-full">
            <button
              type="button"
              onClick={(e) => handleDelete(selectedTicket._id || selectedTicket.id, e)}
              className="text-red-600 hover:text-red-800 text-xs font-mono flex items-center gap-1.5 px-3 py-2 rounded-lg hover:bg-red-50"
            >
              <Trash2 size={14} /> Delete Ticket
            </button>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setSelectedTicket(null)}
                className="px-4 py-2 text-gray-600 hover:bg-gray-100 rounded-lg text-sm font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSave}
                disabled={saving}
                className="px-5 py-2 bg-[#D97724] hover:bg-[#c66a1e] text-white font-bold rounded-lg transition-all shadow-sm text-sm disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save Ticket Status'}
              </button>
            </div>
          </div>
        }
      >
        {selectedTicket && (
          <div className="space-y-6">
            {modalError && (
              <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
                {modalError}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm bg-gray-50 p-4 rounded-xl border border-gray-200">
              <div>
                <span className="text-gray-500 block text-xs">Reported By:</span>
                <span className="font-semibold text-gray-900">{selectedTicket.name}</span>
              </div>
              <div>
                <span className="text-gray-500 block text-xs">Email:</span>
                <a href={`mailto:${selectedTicket.email}`} className="font-semibold text-blue-600 flex items-center gap-1 hover:underline">
                  {selectedTicket.email} <ExternalLink size={13} />
                </a>
              </div>
              <div>
                <span className="text-gray-500 block text-xs">Phone:</span>
                <span className="font-medium text-gray-900">{selectedTicket.phone || 'N/A'}</span>
              </div>
              <div>
                <span className="text-gray-500 block text-xs">Category:</span>
                <span className="font-medium text-gray-900">{formatCategory(selectedTicket.category)}</span>
              </div>
              {selectedTicket.pageUrl && (
                <div className="col-span-1 sm:col-span-2">
                  <span className="text-gray-500 block text-xs">Affected Page URL:</span>
                  {isSafeExternalPageUrl(selectedTicket.pageUrl) ? (
                    <a
                      href={selectedTicket.pageUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs font-mono text-blue-600 underline truncate block"
                    >
                      {selectedTicket.pageUrl}
                    </a>
                  ) : (
                    <span className="text-xs font-mono text-gray-700 truncate block">{selectedTicket.pageUrl}</span>
                  )}
                </div>
              )}
              {selectedTicket.deviceInfo && (
                <div className="col-span-1 sm:col-span-2">
                  <span className="text-gray-500 block text-xs">Device &amp; Browser Context:</span>
                  <span className="text-xs text-gray-600 font-mono">{selectedTicket.deviceInfo}</span>
                </div>
              )}
              <div className="col-span-1 sm:col-span-2 mt-2 pt-2 border-t border-gray-200">
                <span className="text-gray-500 block text-xs">Subject:</span>
                <h4 className="font-semibold text-base text-gray-900">{selectedTicket.subject}</h4>
              </div>
              <div className="col-span-1 sm:col-span-2">
                <span className="text-gray-500 block text-xs mb-1">Issue Description:</span>
                <div className="bg-white p-3.5 border border-gray-200 rounded-lg whitespace-pre-wrap text-gray-800 text-sm leading-relaxed">
                  {selectedTicket.description}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="ticket-status" className="block text-xs font-medium text-gray-700 mb-1">Status</label>
                <select
                  id="ticket-status"
                  value={editForm.status}
                  onChange={(e) => setEditForm({ ...editForm, status: e.target.value })}
                  className="w-full border-gray-300 rounded-lg shadow-sm p-2.5 border text-sm focus:border-black outline-none"
                >
                  <option value="open">Open (Unresolved)</option>
                  <option value="in_progress">In Progress</option>
                  <option value="resolved">Resolved</option>
                  <option value="closed">Closed</option>
                </select>
              </div>
              <div>
                <label htmlFor="ticket-priority" className="block text-xs font-medium text-gray-700 mb-1">Priority</label>
                <select
                  id="ticket-priority"
                  value={editForm.priority}
                  onChange={(e) => setEditForm({ ...editForm, priority: e.target.value })}
                  className="w-full border-gray-300 rounded-lg shadow-sm p-2.5 border text-sm focus:border-black outline-none"
                >
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="urgent">Urgent</option>
                </select>
              </div>
              <div className="col-span-1 sm:col-span-2">
                <label htmlFor="ticket-notes" className="block text-xs font-medium text-gray-700 mb-1">Internal Admin Notes</label>
                <textarea
                  id="ticket-notes"
                  rows={3}
                  value={editForm.adminNotes}
                  onChange={(e) => setEditForm({ ...editForm, adminNotes: e.target.value })}
                  className="w-full border-gray-300 rounded-lg shadow-sm p-2.5 border text-sm focus:border-black outline-none resize-none"
                  placeholder="Notes on bug reproduction, fix commit, or communication with user..."
                />
              </div>
            </div>

            <div className="pt-2 flex justify-end">
              <a
                href={`mailto:${selectedTicket.email}?subject=${encodeURIComponent(`[Unfoldinn Support #${String(selectedTicket._id || selectedTicket.id).slice(-6)}] ${selectedTicket.subject}`)}`}
                className="inline-flex items-center gap-2 px-4 py-2 bg-[#5B4632] text-white text-xs font-mono uppercase tracking-wider rounded-lg hover:bg-gray-800 transition-colors"
              >
                <Mail size={14} /> Reply via Direct Email
              </a>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
