'use client';

import { useEffect, useState, useCallback } from 'react';
import {
  getTestimonialsPaginated,
  updateTestimonial,
  createTestimonial,
  deleteTestimonial
} from '../../../lib/adminApi';
import DataTable from '../../../components/admin/DataTable';
import Modal from '../../../components/admin/Modal';
import ImageCropper4x5 from '../../../components/admin/ImageCropper4x5';
import { Plus, Edit2, CheckCircle, XCircle, Star, Trash2 } from 'lucide-react';

export default function TestimonialsPage() {
  const [data, setData] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 50, total: 0, pages: 1 });
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState('');
  const [modalError, setModalError] = useState('');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState(null);

  const [formData, setFormData] = useState({
    name: '', role: '', quote: '', photoUrl: '', postUrl: '', order: 0, isApproved: true, isFeatured: false
  });

  const fetchData = useCallback(async (page = 1) => {
    setLoading(true);
    setPageError('');
    try {
      const res = await getTestimonialsPaginated({ page, limit: 50 });
      setData(Array.isArray(res.data) ? res.data : []);
      setPagination({
        page: res.page || page,
        limit: res.limit || 50,
        total: res.total ?? (res.data?.length || 0),
        pages: res.pages || 1
      });
    } catch (err) {
      setPageError(err.message || 'Failed to load testimonials.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData(1);
  }, [fetchData]);

  const handleOpenModal = (item = null) => {
    setModalError('');
    if (item) {
      setEditingId(item._id || item.id);
      setFormData({
        name: item.name || '',
        role: item.role || '',
        quote: item.quote || '',
        photoUrl: item.photoUrl || '',
        postUrl: item.postUrl || '',
        order: item.order ?? 0,
        isApproved: Boolean(item.isApproved),
        isFeatured: Boolean(item.isFeatured)
      });
    } else {
      setEditingId(null);
      setFormData({
        name: '', role: '', quote: '', photoUrl: '', postUrl: '',
        order: 0, isApproved: true, isFeatured: false
      });
    }
    setIsModalOpen(true);
  };

  const handleSave = async () => {
    if (!formData.name.trim() || !formData.quote.trim()) {
      setModalError('Name and quote are required.');
      return;
    }
    setSaving(true);
    setModalError('');
    try {
      const payload = {
        ...formData,
        order: Number.parseInt(formData.order, 10) || 0
      };
      if (editingId) {
        await updateTestimonial(editingId, payload);
      } else {
        await createTestimonial(payload);
      }
      setIsModalOpen(false);
      await fetchData(pagination.page);
    } catch (err) {
      setModalError(err.message || 'Failed to save testimonial.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (id, field, value) => {
    setPageError('');
    try {
      await updateTestimonial(id, { [field]: !value });
      await fetchData(pagination.page);
    } catch (err) {
      setPageError(err.message || 'Failed to update testimonial.');
    }
  };

  const handleDelete = async (row) => {
    const id = row._id || row.id;
    if (!window.confirm(`Delete testimonial from ${row.name}?`)) return;
    setPageError('');
    try {
      await deleteTestimonial(id);
      await fetchData(pagination.page);
    } catch (err) {
      setPageError(err.message || 'Failed to delete testimonial.');
    }
  };

  const columns = [
    { key: 'name', label: 'Name' },
    { key: 'role', label: 'Role' },
    { key: 'quote', label: 'Quote', render: (v) => <span className="truncate max-w-[220px] block">{v}</span> },
    {
      key: 'isApproved',
      label: 'Approved',
      render: (val, row) => (
        <button
          type="button"
          onClick={() => handleToggle(row._id || row.id, 'isApproved', val)}
          aria-label={val ? 'Unapprove testimonial' : 'Approve testimonial'}
        >
          {val ? <CheckCircle size={18} className="text-green-500" /> : <XCircle size={18} className="text-gray-300" />}
        </button>
      )
    },
    {
      key: 'isFeatured',
      label: 'Featured',
      render: (val, row) => (
        <button
          type="button"
          onClick={() => handleToggle(row._id || row.id, 'isFeatured', val)}
          aria-label={val ? 'Remove from featured' : 'Mark as featured'}
          className="p-1 rounded-full hover:bg-slate-100 transition-colors"
        >
          <Star size={18} className={val ? 'text-amber-400 fill-amber-400' : 'text-slate-300'} />
        </button>
      )
    },
    {
      key: 'actions',
      label: 'Actions',
      render: (_, row) => (
        <div className="inline-flex items-center gap-1">
          <button
            type="button"
            onClick={() => handleOpenModal(row)}
            className="text-slate-500 hover:text-slate-900 p-1.5 rounded-lg hover:bg-slate-100 transition-colors"
            aria-label={`Edit ${row.name}`}
            title="Edit"
          >
            <Edit2 size={16} />
          </button>
          <button
            type="button"
            onClick={() => handleDelete(row)}
            className="text-rose-500 hover:text-rose-700 p-1.5 rounded-lg hover:bg-rose-50 transition-colors"
            aria-label={`Delete ${row.name}`}
            title="Delete"
          >
            <Trash2 size={16} />
          </button>
        </div>
      )
    }
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Student &amp; Parent Testimonials</h2>
          <p className="text-slate-500 text-xs mt-0.5">Manage genuine testimonials and highlight featured quotes on the homepage.</p>
        </div>
        <button
          type="button"
          onClick={() => handleOpenModal()}
          className="inline-flex items-center gap-2 bg-gradient-to-r from-[#D97724] to-[#E07A28] hover:opacity-95 text-white font-semibold px-4 py-2.5 rounded-xl transition-all shadow-sm text-xs self-start sm:self-auto"
        >
          <Plus size={16} /> Add Testimonial
        </button>
      </div>

      {pageError && (
        <div role="alert" className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm">
          {pageError}
        </div>
      )}

      <DataTable
        columns={columns}
        data={data}
        isLoading={loading}
        searchable={true}
        searchKeys={['name', 'role', 'quote']}
        serverPagination={{
          ...pagination,
          onPageChange: (nextPage) => fetchData(nextPage)
        }}
      />

      <Modal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title={editingId ? 'Edit Testimonial' : 'Add New Testimonial'}
        actions={
          <>
            <button
              type="button"
              onClick={() => setIsModalOpen(false)}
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
              {saving ? 'Saving...' : 'Save Testimonial'}
            </button>
          </>
        }
      >
        <div className="space-y-4">
          {modalError && (
            <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
              {modalError}
            </div>
          )}
          <div>
            <label htmlFor="t-name" className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
              Student / Parent Name
            </label>
            <input
              id="t-name"
              type="text"
              value={formData.name}
              onChange={(e) => setFormData({ ...formData, name: e.target.value })}
              className="w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#D97724]/20 focus:border-[#D97724] transition-all"
              placeholder="e.g. Priyanshu Sharma"
            />
          </div>
          <div>
            <label htmlFor="t-role" className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
              Role / University / Affiliation
            </label>
            <input
              id="t-role"
              type="text"
              value={formData.role}
              onChange={(e) => setFormData({ ...formData, role: e.target.value })}
              className="w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#D97724]/20 focus:border-[#D97724] transition-all"
              placeholder="e.g. Student, JKLU '24 or Parent of 12th Grader"
            />
          </div>
          <div>
            <label htmlFor="t-quote" className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
              Quote / Reflection
            </label>
            <textarea
              id="t-quote"
              value={formData.quote}
              onChange={(e) => setFormData({ ...formData, quote: e.target.value })}
              rows={4}
              className="w-full p-3 bg-white border border-slate-200 rounded-xl text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#D97724]/20 focus:border-[#D97724] transition-all leading-relaxed"
              placeholder="Write the mentee reflection or quote..."
            />
          </div>
          <ImageCropper4x5
            value={formData.photoUrl}
            onChange={(nextUrl) => setFormData({ ...formData, photoUrl: nextUrl })}
          />
          <div>
            <label htmlFor="t-post-url" className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
              Link to Post (Optional)
            </label>
            <input
              id="t-post-url"
              type="url"
              value={formData.postUrl}
              onChange={(e) => setFormData({ ...formData, postUrl: e.target.value })}
              className="w-full px-3.5 py-2.5 bg-white border border-slate-200 rounded-xl text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#D97724]/20 focus:border-[#D97724] transition-all"
              placeholder="https://www.linkedin.com/posts/..."
            />
          </div>
          <div className="flex gap-6 p-3 bg-slate-50/70 border border-slate-100 rounded-xl text-sm text-slate-700">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={formData.isApproved}
                onChange={(e) => setFormData({ ...formData, isApproved: e.target.checked })}
                className="accent-[#D97724] w-4 h-4 rounded"
              />
              <span className="font-medium text-xs">Approved for display</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={formData.isFeatured}
                onChange={(e) => setFormData({ ...formData, isFeatured: e.target.checked })}
                className="accent-[#D97724] w-4 h-4 rounded"
              />
              <span className="font-medium text-xs">Featured on Homepage</span>
            </label>
          </div>
          <div>
            <label htmlFor="t-order" className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-1.5">
              Display Priority Order
            </label>
            <input
              id="t-order"
              type="number"
              step="1"
              value={formData.order}
              onChange={(e) => setFormData({ ...formData, order: e.target.value })}
              className="w-32 px-3.5 py-2 bg-white border border-slate-200 rounded-xl text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#D97724]/20 focus:border-[#D97724] transition-all"
            />
          </div>
        </div>
      </Modal>
    </div>
  );
}
