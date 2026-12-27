'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Plus, Edit2, Trash2, CheckCircle, XCircle, Star } from 'lucide-react';
import { getOpportunities, updateOpportunity, deleteOpportunity } from '../../../lib/adminApi';
import DataTable from '../../../components/admin/DataTable';

export default function OpportunitiesPage() {
  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const router = useRouter();

  const fetchData = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await getOpportunities();
      setData(Array.isArray(res) ? res : (res?.opportunities || res?.data || []));
    } catch (err) {
      console.error(err);
      setError(err.message || 'Failed to load opportunities.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  const handleToggleActive = async (id, currentVal) => {
    setError('');
    try {
      await updateOpportunity(id, { isActive: !currentVal });
      await fetchData();
    } catch (err) {
      setError(err.message || 'Failed to update status.');
    }
  };

  const handleToggleFeatured = async (id, currentVal) => {
    setError('');
    try {
      await updateOpportunity(id, { isFeatured: !currentVal });
      await fetchData();
    } catch (err) {
      setError(err.message || 'Failed to update featured status.');
    }
  };

  const handleDelete = async (id) => {
    if (!window.confirm('Deactivate and remove this opportunity from public listings? (It can be re-activated later by editing.)')) return;
    setError('');
    try {
      await deleteOpportunity(id);
      await fetchData();
    } catch (err) {
      setError(err.message || 'Failed to deactivate opportunity.');
    }
  };

  const columns = [
    { key: 'name', label: 'Name', render: (val) => <span className="font-medium text-gray-900">{val}</span> },
    { key: 'category', label: 'Category', render: (val) => <span className="capitalize">{String(val || '').replace(/-/g, ' ')}</span> },
    {
      key: 'deadline',
      label: 'Deadline',
      render: (val) => (val ? new Date(val).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' }) : 'N/A')
    },
    { key: 'locationMode', label: 'Mode', render: (val) => <span className="capitalize">{val}</span> },
    {
      key: 'isActive',
      label: 'Status',
      render: (val, row) => (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            handleToggleActive(row._id || row.id, val);
          }}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-50 hover:bg-slate-100 border border-slate-200 transition-colors"
        >
          {val ? <CheckCircle size={14} className="text-emerald-600" /> : <XCircle size={14} className="text-slate-400" />}
          <span className={val ? 'text-emerald-700 text-xs font-semibold' : 'text-slate-500 text-xs font-medium'}>
            {val ? 'Active' : 'Draft'}
          </span>
        </button>
      )
    },
    {
      key: 'isFeatured',
      label: 'Featured',
      render: (val, row) => (
        <button
          type="button"
          aria-label={val ? 'Unfeature opportunity' : 'Feature opportunity'}
          onClick={(e) => {
            e.stopPropagation();
            handleToggleFeatured(row._id || row.id, val);
          }}
          className="p-1 rounded-full hover:bg-slate-100 transition-colors"
        >
          <Star size={18} className={val ? 'text-amber-400 fill-amber-400' : 'text-slate-300'} />
        </button>
      )
    },
    {
      key: 'actions',
      label: 'Actions',
      render: (_, row) => {
        const rowId = row._id || row.id;
        return (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                router.push(`/admin/opportunities/${rowId}/edit`);
              }}
              className="text-slate-500 hover:text-slate-900 p-1.5 rounded-lg hover:bg-slate-100 transition-colors"
              aria-label={`Edit ${row.name}`}
              title="Edit"
            >
              <Edit2 size={16} />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleDelete(rowId);
              }}
              className="text-slate-400 hover:text-rose-600 p-1.5 rounded-lg hover:bg-rose-50 transition-colors"
              aria-label={`Deactivate ${row.name}`}
              title="Deactivate"
            >
              <Trash2 size={16} />
            </button>
          </div>
        );
      }
    }
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Opportunities Directory</h2>
          <p className="text-slate-500 text-xs mt-0.5">Manage curated fellowships, internships, and scholarships for mentees.</p>
        </div>
        <button
          type="button"
          onClick={() => router.push('/admin/opportunities/new')}
          className="inline-flex items-center gap-2 bg-gradient-to-r from-[#D97724] to-[#E07A28] hover:opacity-95 text-white px-4 py-2.5 rounded-xl font-semibold transition-all shadow-sm text-xs self-start sm:self-auto"
        >
          <Plus size={16} /> Add New Opportunity
        </button>
      </div>

      {error && (
        <div role="alert" className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm">
          {error}
        </div>
      )}

      <DataTable
        columns={columns}
        data={data}
        isLoading={loading}
        searchPlaceholder="Search opportunities..."
        searchKeys={['name', 'category', 'bestFor']}
      />
    </div>
  );
}
