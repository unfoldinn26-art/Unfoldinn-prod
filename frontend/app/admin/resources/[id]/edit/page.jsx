'use client';

import { useState, useEffect } from 'react';
import { useRouter, useParams } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { getResourceById, updateResource } from '../../../../../lib/adminApi';
import AdminMediaUploader from '../../../../../components/admin/AdminMediaUploader';

export default function EditResourcePage() {
  const router = useRouter();
  const { id } = useParams();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const [formData, setFormData] = useState({
    title: '',
    slug: '',
    category: 'for-students',
    excerpt: '',
    content: '',
    readTime: 5,
    author: 'Deepak Sogani',
    tags: '',
    isPublished: false
  });

  useEffect(() => {
    let cancelled = false;
    const fetchRes = async () => {
      try {
        const resource = await getResourceById(id);
        if (cancelled) return;
        if (resource) {
          setFormData({
            ...resource,
            readTime: resource.readingTime || resource.readTime || 5,
            author: resource.author || 'Deepak Sogani',
            tags: Array.isArray(resource.tags) ? resource.tags.join(', ') : (resource.tags || '')
          });
        } else {
          setError('Resource not found');
        }
      } catch (err) {
        if (!cancelled) setError(err.message || 'Failed to fetch resource');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    if (id) fetchRes();
    return () => {
      cancelled = true;
    };
  }, [id]);

  const handleChange = (e) => {
    const { name, value, type, checked } = e.target;
    setFormData((prev) => ({
      ...prev,
      [name]: type === 'checkbox' ? checked : value
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const readMinutes = Math.max(1, Math.min(600, Number.parseInt(formData.readTime, 10) || 5));
      const dataToSubmit = {
        ...formData,
        readTime: readMinutes,
        tags: typeof formData.tags === 'string'
          ? formData.tags.split(',').map((t) => t.trim()).filter(Boolean)
          : formData.tags
      };
      await updateResource(id, dataToSubmit);
      router.push('/admin/resources');
    } catch (err) {
      setError(err.message || 'Failed to update resource');
      setSaving(false);
    }
  };

  if (loading) return <div className="p-8 text-center">Loading...</div>;

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="flex items-center gap-4">
        <button type="button" onClick={() => router.back()} aria-label="Go back" className="p-2 bg-white rounded-full shadow-sm hover:bg-gray-50 border border-gray-200">
          <ArrowLeft size={20} className="text-gray-600" />
        </button>
        <h1 className="text-2xl font-bold text-gray-800">Edit Resource</h1>
      </div>

      {error && <div role="alert" className="bg-red-50 text-red-600 p-4 rounded-lg border border-red-200">{error}</div>}

      <form onSubmit={handleSubmit} className="bg-white rounded-xl shadow-sm border border-gray-200 p-6 sm:p-8 space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="md:col-span-2">
            <label htmlFor="edit-res-title" className="block text-sm font-medium text-gray-700 mb-1">Title *</label>
            <input id="edit-res-title" required type="text" name="title" value={formData.title} onChange={handleChange} className="w-full p-2 border border-gray-300 rounded-md focus:border-[#2E4052] outline-none" />
          </div>

          <div className="md:col-span-2">
            <label htmlFor="edit-res-slug" className="block text-sm font-medium text-gray-700 mb-1">Slug *</label>
            <input id="edit-res-slug" required type="text" name="slug" value={formData.slug} onChange={handleChange} className="w-full p-2 border border-gray-300 rounded-md focus:border-[#2E4052] outline-none" />
          </div>

          <div>
            <label htmlFor="edit-res-category" className="block text-sm font-medium text-gray-700 mb-1">Category *</label>
            <select id="edit-res-category" name="category" value={formData.category} onChange={handleChange} className="w-full p-2 border border-gray-300 rounded-md focus:border-[#2E4052] outline-none">
              <option value="for-students">For Students</option>
              <option value="for-parents">For Parents</option>
              <option value="frameworks-tools">Frameworks &amp; Tools</option>
            </select>
          </div>

          <div>
            <label htmlFor="edit-res-readtime" className="block text-sm font-medium text-gray-700 mb-1">Read Time (minutes)</label>
            <input id="edit-res-readtime" type="number" min={1} max={600} name="readTime" value={formData.readTime} onChange={handleChange} className="w-full p-2 border border-gray-300 rounded-md focus:border-[#2E4052] outline-none" />
          </div>

          <div>
            <label htmlFor="edit-res-author" className="block text-sm font-medium text-gray-700 mb-1">Author</label>
            <input id="edit-res-author" type="text" name="author" value={formData.author} onChange={handleChange} className="w-full p-2 border border-gray-300 rounded-md focus:border-[#2E4052] outline-none" />
          </div>

          <div>
            <label htmlFor="edit-res-tags" className="block text-sm font-medium text-gray-700 mb-1">Tags</label>
            <input id="edit-res-tags" type="text" name="tags" value={formData.tags} onChange={handleChange} className="w-full p-2 border border-gray-300 rounded-md focus:border-[#2E4052] outline-none" />
          </div>

          <div className="md:col-span-2">
            <label htmlFor="edit-res-excerpt" className="block text-sm font-medium text-gray-700 mb-1">Excerpt *</label>
            <textarea id="edit-res-excerpt" required name="excerpt" maxLength={300} value={formData.excerpt} onChange={handleChange} rows={3} className="w-full p-2 border border-gray-300 rounded-md focus:border-[#2E4052] outline-none" />
          </div>

          <div className="md:col-span-2 space-y-3">
            <label htmlFor="edit-res-content" className="block text-sm font-medium text-gray-700 mb-1">Content (Markdown)</label>
            <AdminMediaUploader
              onInsert={(snippet) =>
                setFormData((prev) => ({
                  ...prev,
                  content: prev.content ? `${prev.content}\n\n${snippet}` : snippet
                }))
              }
            />
            <textarea id="edit-res-content" required name="content" value={formData.content} onChange={handleChange} rows={15} className="w-full p-2 border border-gray-300 rounded-md focus:border-[#2E4052] outline-none font-mono text-sm" />
          </div>
        </div>

        <div className="flex items-center gap-3">
          <input type="checkbox" id="isPublished" name="isPublished" checked={Boolean(formData.isPublished)} onChange={handleChange} className="w-5 h-5 text-[#2E4052]" />
          <label htmlFor="isPublished">Published</label>
        </div>

        <div className="flex justify-end gap-4 pt-4 border-t border-gray-200">
          <button type="button" onClick={() => router.back()} className="px-6 py-2 border rounded-lg">Cancel</button>
          <button type="submit" disabled={saving} className="px-6 py-2 bg-[#FFC857] hover:bg-[#ffbe3b] text-[#2E4052] font-bold rounded-xl shadow-sm transition-all disabled:opacity-70">
            {saving ? 'Saving...' : 'Save Changes'}
          </button>
        </div>
      </form>
    </div>
  );
}
