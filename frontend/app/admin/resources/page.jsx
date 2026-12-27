'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Plus, Edit2, Trash2, CheckCircle, XCircle } from 'lucide-react';
import { getResources, updateResource, deleteResource } from '../../../lib/adminApi';
import DataTable from '../../../components/admin/DataTable';

export default function ResourcesPage() {
  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const router = useRouter();

  const fetchData = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await getResources();
      setData(Array.isArray(res) ? res : (res?.resources || res?.data || []));
    } catch (err) {
      console.error(err);
      setError(err.message || 'Failed to load resources.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  const handleTogglePublished = async (id, currentVal) => {
    setError('');
    try {
      await updateResource(id, { isPublished: !currentVal });
      await fetchData();
    } catch (err) {
      setError(err.message || 'Failed to update status.');
    }
  };

  const handleDelete = async (row) => {
    const rowId = row._id || row.id;
    if (!window.confirm(`Permanently delete resource "${row.title}"?`)) return;
    setError('');
    try {
      await deleteResource(rowId);
      await fetchData();
    } catch (err) {
      setError(err.message || 'Failed to delete resource.');
    }
  };

  const columns = [
    { key: 'title', label: 'Title', render: (val) => <span className="font-medium text-gray-900">{val}</span> },
    { key: 'category', label: 'Category', render: (val) => <span className="capitalize">{String(val || '').replace(/-/g, ' ')}</span> },
    {
      key: 'readingTime',
      label: 'Read Time',
      render: (_, row) => `${row.readingTime || row.readTime || 5} min`
    },
    {
      key: 'createdAt',
      label: 'Date',
      render: (val) => (val ? new Date(val).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' }) : '—')
    },
    {
      key: 'isPublished',
      label: 'Published',
      render: (val, row) => (
        <button
          type="button"
          onClick={() => handleTogglePublished(row._id || row.id, val)}
          className="flex items-center gap-1"
        >
          {val ? <CheckCircle size={16} className="text-green-500" /> : <XCircle size={16} className="text-gray-400" />}
          <span className={val ? 'text-green-700 text-xs' : 'text-gray-500 text-xs'}>{val ? 'Published' : 'Draft'}</span>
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
              onClick={() => router.push(`/admin/resources/${rowId}/edit`)}
              className="text-blue-600 hover:text-blue-800 p-1"
              aria-label={`Edit ${row.title}`}
              title="Edit"
            >
              <Edit2 size={16} />
            </button>
            <button
              type="button"
              onClick={() => handleDelete(row)}
              className="text-rose-500 hover:text-rose-700 p-1"
              aria-label={`Delete ${row.title}`}
              title="Delete"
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
          <h2 className="text-lg font-bold text-slate-900">Articles &amp; Resource Guides</h2>
          <p className="text-slate-500 text-xs mt-0.5">Manage published insights, frameworks, and student guidance pieces.</p>
        </div>
        <button
          type="button"
          onClick={() => router.push('/admin/resources/new')}
          className="inline-flex items-center gap-2 bg-gradient-to-r from-[#D97724] to-[#E07A28] hover:opacity-95 text-white font-semibold px-4 py-2.5 rounded-xl transition-all shadow-sm text-xs self-start sm:self-auto"
        >
          <Plus size={16} /> Add New Resource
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
        searchKeys={['title', 'category']}
        searchPlaceholder="Search resources by title or category..."
      />
    </div>
  );
}
