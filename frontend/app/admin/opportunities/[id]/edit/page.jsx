'use client';

import { useState, useEffect } from 'react';
import { useRouter, useParams } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { getOpportunityById, updateOpportunity } from '../../../../../lib/adminApi';
import { toIstDateIso } from '../../../../../lib/istDate';

export default function EditOpportunityPage() {
  const router = useRouter();
  const params = useParams();
  const { id } = params;

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const [formData, setFormData] = useState({
    name: '',
    category: 'internships',
    bestFor: '',
    eligibility: '',
    whatItOffers: '',
    locationMode: 'hybrid',
    location: '',
    deadline: '',
    costOrFunding: '',
    officialSource: '',
    whyUseful: '',
    suggestedNextStep: '',
    isActive: true,
    isFeatured: false,
    lastVerified: ''
  });

  useEffect(() => {
    let cancelled = false;
    const fetchOpp = async () => {
      try {
        const opp = await getOpportunityById(id);
        if (cancelled) return;
        if (opp) {
          setFormData({
            ...opp,
            deadline: opp.deadline ? toIstDateIso(opp.deadline) : '',
            lastVerified: opp.lastVerified || opp.lastVerifiedDate
              ? toIstDateIso(opp.lastVerified || opp.lastVerifiedDate)
              : ''
          });
        } else {
          setError('Opportunity not found');
        }
      } catch (err) {
        if (!cancelled) setError(err.message || 'Failed to fetch opportunity details');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    if (id) fetchOpp();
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
    setError('');
    if (formData.officialSource && !/^https?:\/\//i.test(formData.officialSource.trim())) {
      setError('Official Source URL must start with https:// or http://');
      return;
    }
    setSaving(true);

    try {
      await updateOpportunity(id, {
        ...formData,
        officialSource: formData.officialSource.trim(),
        lastVerified: formData.lastVerified || undefined
      });
      router.push('/admin/opportunities');
    } catch (err) {
      setError(err.message || 'Failed to update opportunity');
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
        <h1 className="text-2xl font-bold text-gray-800">Edit Opportunity</h1>
      </div>

      {error && (
        <div role="alert" className="bg-red-50 text-red-600 p-4 rounded-lg border border-red-200">
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="bg-white rounded-xl shadow-sm border border-gray-200 p-6 sm:p-8 space-y-8">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="md:col-span-2">
            <label htmlFor="opp-name" className="block text-sm font-medium text-gray-700 mb-1">Name / Title *</label>
            <input id="opp-name" required type="text" name="name" value={formData.name || ''} onChange={handleChange} className="w-full border-gray-300 rounded-md shadow-sm p-2 border focus:border-[#2E4052] outline-none" />
          </div>

          <div>
            <label htmlFor="opp-category" className="block text-sm font-medium text-gray-700 mb-1">Category *</label>
            <select id="opp-category" name="category" value={formData.category} onChange={handleChange} className="w-full border-gray-300 rounded-md shadow-sm p-2 border focus:border-[#2E4052] outline-none">
              <option value="internships">Internships</option>
              <option value="fellowships">Fellowships</option>
              <option value="scholarships">Scholarships</option>
              <option value="courses">Courses</option>
              <option value="higher-education">Higher Education</option>
              <option value="entrepreneurship">Entrepreneurship</option>
              <option value="social-impact">Social Impact</option>
              <option value="professional-exposure">Professional Exposure</option>
            </select>
          </div>

          <div>
            <label htmlFor="opp-mode" className="block text-sm font-medium text-gray-700 mb-1">Mode *</label>
            <select id="opp-mode" name="locationMode" value={formData.locationMode} onChange={handleChange} className="w-full border-gray-300 rounded-md shadow-sm p-2 border focus:border-[#2E4052] outline-none">
              <option value="physical">Physical (On-site)</option>
              <option value="online">Online / Remote</option>
              <option value="hybrid">Hybrid</option>
            </select>
          </div>

          <div>
            <label htmlFor="opp-location" className="block text-sm font-medium text-gray-700 mb-1">Location (if physical/hybrid)</label>
            <input id="opp-location" type="text" name="location" value={formData.location || ''} onChange={handleChange} className="w-full border-gray-300 rounded-md shadow-sm p-2 border focus:border-[#2E4052] outline-none" />
          </div>

          <div>
            <label htmlFor="opp-deadline" className="block text-sm font-medium text-gray-700 mb-1">Deadline</label>
            <input id="opp-deadline" type="date" name="deadline" value={formData.deadline || ''} onChange={handleChange} className="w-full border-gray-300 rounded-md shadow-sm p-2 border focus:border-[#2E4052] outline-none" />
          </div>

          <div>
            <label htmlFor="opp-verified" className="block text-sm font-medium text-gray-700 mb-1">Last Verified</label>
            <input id="opp-verified" type="date" name="lastVerified" value={formData.lastVerified || ''} onChange={handleChange} className="w-full border-gray-300 rounded-md shadow-sm p-2 border focus:border-[#2E4052] outline-none" />
          </div>

          <div>
            <label htmlFor="opp-funding" className="block text-sm font-medium text-gray-700 mb-1">Cost / Funding</label>
            <input id="opp-funding" type="text" name="costOrFunding" value={formData.costOrFunding || ''} onChange={handleChange} className="w-full border-gray-300 rounded-md shadow-sm p-2 border focus:border-[#2E4052] outline-none" />
          </div>

          <div className="md:col-span-2">
            <label htmlFor="opp-best-for" className="block text-sm font-medium text-gray-700 mb-1">Best For</label>
            <input id="opp-best-for" type="text" name="bestFor" value={formData.bestFor || ''} onChange={handleChange} className="w-full border-gray-300 rounded-md shadow-sm p-2 border focus:border-[#2E4052] outline-none" />
          </div>

          <div className="md:col-span-2">
            <label htmlFor="opp-source" className="block text-sm font-medium text-gray-700 mb-1">Official Source (URL)</label>
            <input id="opp-source" type="url" pattern="https?://.+" name="officialSource" value={formData.officialSource || ''} onChange={handleChange} placeholder="https://..." className="w-full border-gray-300 rounded-md shadow-sm p-2 border focus:border-[#2E4052] outline-none" />
          </div>
        </div>

        <div className="space-y-6 border-t border-gray-200 pt-6">
          <h3 className="text-lg font-medium text-gray-900">Detailed Information</h3>

          <div>
            <label htmlFor="opp-offers" className="block text-sm font-medium text-gray-700 mb-1">What It Offers *</label>
            <textarea id="opp-offers" required name="whatItOffers" value={formData.whatItOffers || ''} onChange={handleChange} rows={4} className="w-full border-gray-300 rounded-md shadow-sm p-2 border focus:border-[#2E4052] outline-none" />
          </div>

          <div>
            <label htmlFor="opp-elig" className="block text-sm font-medium text-gray-700 mb-1">Eligibility Criteria</label>
            <textarea id="opp-elig" name="eligibility" value={formData.eligibility || ''} onChange={handleChange} rows={3} className="w-full border-gray-300 rounded-md shadow-sm p-2 border focus:border-[#2E4052] outline-none" />
          </div>

          <div>
            <label htmlFor="opp-why" className="block text-sm font-medium text-gray-700 mb-1">Why Useful</label>
            <textarea id="opp-why" name="whyUseful" value={formData.whyUseful || ''} onChange={handleChange} rows={3} className="w-full border-gray-300 rounded-md shadow-sm p-2 border focus:border-[#2E4052] outline-none" />
          </div>

          <div>
            <label htmlFor="opp-next" className="block text-sm font-medium text-gray-700 mb-1">Suggested Next Step</label>
            <textarea id="opp-next" name="suggestedNextStep" value={formData.suggestedNextStep || ''} onChange={handleChange} rows={2} className="w-full border-gray-300 rounded-md shadow-sm p-2 border focus:border-[#2E4052] outline-none" />
          </div>
        </div>

        <div className="space-y-4 border-t border-gray-200 pt-6">
          <div className="flex items-center gap-3">
            <input type="checkbox" id="isActive" name="isActive" checked={Boolean(formData.isActive)} onChange={handleChange} className="w-5 h-5 text-[#2E4052] rounded border-gray-300 focus:ring-[#2E4052]" />
            <label htmlFor="isActive" className="text-sm font-medium text-gray-700">Active (Visible to users)</label>
          </div>

          <div className="flex items-center gap-3">
            <input type="checkbox" id="isFeatured" name="isFeatured" checked={Boolean(formData.isFeatured)} onChange={handleChange} className="w-5 h-5 text-[#FFC857] rounded border-gray-300 focus:ring-[#FFC857]" />
            <label htmlFor="isFeatured" className="text-sm font-medium text-gray-700">Featured (Highlights on main pages)</label>
          </div>
        </div>

        <div className="flex justify-end gap-4 pt-4 border-t border-gray-200">
          <button type="button" onClick={() => router.back()} className="px-6 py-2.5 border border-gray-300 rounded-lg text-gray-700 font-medium hover:bg-gray-50">
            Cancel
          </button>
          <button type="submit" disabled={saving} className="px-6 py-2.5 bg-[#FFC857] hover:bg-[#ffbe3b] text-[#2E4052] font-bold rounded-xl shadow-sm disabled:opacity-70 flex items-center justify-center min-w-[120px]">
            {saving ? <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" /> : 'Save Changes'}
          </button>
        </div>
      </form>
    </div>
  );
}
