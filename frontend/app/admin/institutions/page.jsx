'use client';

import { useEffect, useState, useCallback } from 'react';
import { getInstitutionsPaginated, updateInstitution } from '../../../lib/adminApi';
import DataTable from '../../../components/admin/DataTable';
import StatusBadge from '../../../components/admin/StatusBadge';
import Modal from '../../../components/admin/Modal';

export default function InstitutionsPage() {
  const [data, setData] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 50, total: 0, pages: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [modalError, setModalError] = useState('');
  const [selectedItem, setSelectedItem] = useState(null);
  const [statusValue, setStatusValue] = useState('new');
  const [saving, setSaving] = useState(false);

  const fetchData = useCallback(async (page = 1) => {
    setLoading(true);
    setError('');
    try {
      const res = await getInstitutionsPaginated({ page, limit: 50 });
      setData(Array.isArray(res.data) ? res.data : []);
      setPagination({
        page: res.page || page,
        limit: res.limit || 50,
        total: res.total ?? (res.data?.length || 0),
        pages: res.pages || 1
      });
    } catch (err) {
      console.error(err);
      setError(err.message || 'Failed to load institutional enquiries.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData(1);
  }, [fetchData]);

  const handleRowClick = (row) => {
    setSelectedItem(row);
    setStatusValue(row.status || 'new');
    setModalError('');
  };

  const handleSave = async () => {
    if (!selectedItem) return;
    setSaving(true);
    setModalError('');
    try {
      await updateInstitution(selectedItem._id || selectedItem.id, { status: statusValue });
      setSelectedItem(null);
      await fetchData(pagination.page);
    } catch (err) {
      setModalError(err.message || 'Failed to update enquiry.');
    } finally {
      setSaving(false);
    }
  };

  const columns = [
    { key: 'institutionName', label: 'Institution' },
    { key: 'institutionType', label: 'Type', render: (v) => <span className="capitalize">{v || '—'}</span> },
    { key: 'contactPerson', label: 'Contact Person' },
    { key: 'city', label: 'City', render: (v) => v || '—' },
    { key: 'email', label: 'Email' },
    { key: 'status', label: 'Status', render: (val) => <StatusBadge status={val} /> },
    {
      key: 'createdAt',
      label: 'Date',
      render: (val) => (val ? new Date(val).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' }) : '—')
    }
  ];

  return (
    <div className="space-y-6">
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
        data={data}
        isLoading={loading}
        onRowClick={handleRowClick}
        searchPlaceholder="Search institution, contact, or city..."
        searchKeys={['institutionName', 'contactPerson', 'email', 'city']}
        serverPagination={{
          ...pagination,
          onPageChange: (nextPage) => fetchData(nextPage)
        }}
      />

      <Modal
        isOpen={!!selectedItem}
        onClose={() => setSelectedItem(null)}
        title="Institution Enquiry Details"
        actions={
          <>
            <button
              type="button"
              onClick={() => setSelectedItem(null)}
              className="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded-xl text-sm font-medium transition-colors"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="px-5 py-2 bg-gradient-to-r from-[#D97724] to-[#E07A28] hover:opacity-95 text-white font-semibold rounded-xl transition-all shadow-sm text-sm disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save Status'}
            </button>
          </>
        }
      >
        {selectedItem && (
          <div className="space-y-6">
            {modalError && (
              <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
                {modalError}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm bg-slate-50/70 border border-slate-100 p-4 rounded-xl">
              <div>
                <span className="text-slate-500 text-xs uppercase tracking-wider block mb-1">Institution</span>
                <span className="font-bold text-lg text-slate-900">{selectedItem.institutionName}</span>
              </div>
              <div>
                <span className="text-slate-500 text-xs uppercase tracking-wider block mb-1">Type</span>
                <span className="font-semibold text-slate-800 capitalize">{selectedItem.institutionType || 'N/A'}</span>
              </div>
              <div>
                <span className="text-slate-500 text-xs uppercase tracking-wider block mb-1">Contact Person</span>
                <span className="font-medium text-slate-800">{selectedItem.contactPerson}</span>
              </div>
              <div>
                <span className="text-slate-500 text-xs uppercase tracking-wider block mb-1">Role / Designation</span>
                <span className="font-medium text-slate-800">{selectedItem.designation || 'N/A'}</span>
              </div>
              <div>
                <span className="text-slate-500 text-xs uppercase tracking-wider block mb-1">Email</span>
                <a href={`mailto:${selectedItem.email}`} className="font-semibold text-[#D97724] hover:underline">
                  {selectedItem.email}
                </a>
              </div>
              <div>
                <span className="text-slate-500 text-xs uppercase tracking-wider block mb-1">Phone</span>
                <span className="font-medium text-slate-800">{selectedItem.phone || 'N/A'}</span>
              </div>
              <div>
                <span className="text-slate-500 text-xs uppercase tracking-wider block mb-1">City / State</span>
                <span className="font-medium text-slate-800">
                  {[selectedItem.city, selectedItem.state].filter(Boolean).join(', ') || 'N/A'}
                </span>
              </div>
              <div>
                <span className="text-slate-500 text-xs uppercase tracking-wider block mb-1">Student Strength</span>
                <span className="font-medium text-slate-800">{selectedItem.studentStrength || 'N/A'}</span>
              </div>
              <div>
                <span className="text-slate-500 text-xs uppercase tracking-wider block mb-1">Preferred Contact</span>
                <span className="font-medium text-slate-800 capitalize">{selectedItem.preferredContact || 'N/A'}</span>
              </div>

              <div className="col-span-1 sm:col-span-2 pt-2 border-t border-slate-200/60">
                <span className="text-slate-500 text-xs uppercase tracking-wider block mb-2">Interested In Programs</span>
                <div className="flex flex-wrap gap-2">
                  {Array.isArray(selectedItem.interestedIn) && selectedItem.interestedIn.length > 0 ? (
                    selectedItem.interestedIn.map((interest) => (
                      <span key={interest} className="px-3 py-1 bg-amber-50 border border-amber-200/60 rounded-full text-xs font-semibold text-amber-900 capitalize">
                        {String(interest).replace(/[-_]/g, ' ')}
                      </span>
                    ))
                  ) : (
                    <span className="text-slate-400">None specified</span>
                  )}
                </div>
              </div>

              <div className="col-span-1 sm:col-span-2">
                <span className="text-slate-500 text-xs uppercase tracking-wider block mb-1.5">Enquiry Nature &amp; Details</span>
                <div className="bg-white p-3.5 border border-slate-200 rounded-xl whitespace-pre-wrap text-slate-700 text-sm leading-relaxed">
                  {selectedItem.enquiryNature || selectedItem.message || (
                    <span className="text-slate-400 italic">No details provided</span>
                  )}
                </div>
              </div>
            </div>

            <div>
              <label htmlFor="institution-status" className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
                Enquiry Status
              </label>
              <select
                id="institution-status"
                value={statusValue}
                onChange={(e) => setStatusValue(e.target.value)}
                className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#D97724]/20 focus:border-[#D97724] transition-all"
              >
                <option value="new">New</option>
                <option value="contacted">Contacted</option>
                <option value="in_progress">In Progress</option>
                <option value="scheduled">Scheduled</option>
                <option value="closed">Closed</option>
                <option value="archived">Archived</option>
              </select>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
