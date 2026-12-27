'use client';

import { useState, useEffect } from 'react';
import { 
  CreditCard, 
  CheckCircle, 
  AlertCircle, 
  RefreshCw, 
  IndianRupee, 
  ShieldCheck, 
  Power, 
  ArrowUpRight,
  Lock,
  Copy,
  Check,
  Plus,
  Tag,
  Trash2
} from 'lucide-react';
import {
  getAdminPaymentSettings,
  updateAdminPaymentSettings,
  updateAdminSubscriptionPlan,
  createAdminCoupon,
  updateAdminCoupon,
  deleteAdminCoupon,
  createBooking
} from '../../../lib/adminApi';
import Modal from '../../../components/admin/Modal';

export default function AdminPaymentsPage() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [feedback, setFeedback] = useState(null);

  // Settings state
  const [paymentsEnabled, setPaymentsEnabled] = useState(false);
  const [sessionFee, setSessionFee] = useState(500);
  const [firstSessionFreeEnabled, setFirstSessionFreeEnabled] = useState(true);
  const [limitOneFreeSessionPerUser, setLimitOneFreeSessionPerUser] = useState(true);
  const [feeNotice, setFeeNotice] = useState('');

  // Gateway & Stats state
  const [gateway, setGateway] = useState({});
  const [stats, setStats] = useState({
    totalBookings: 0,
    paidBookings: 0,
    freeBookings: 0,
    totalRevenue: 0,
    pendingPayments: 0
  });
  const [gatewayLedger, setGatewayLedger] = useState([]);
  const [plans, setPlans] = useState([]);
  const [coupons, setCoupons] = useState([]);
  const [duplicateAlerts, setDuplicateAlerts] = useState([]);
  const [savingPlanId, setSavingPlanId] = useState(null);

  // Admin Coupon creation state
  const [creatingCoupon, setCreatingCoupon] = useState(false);
  const [newCoupon, setNewCoupon] = useState({
    code: '',
    discountType: 'PERCENTAGE',
    discountValue: 100,
    applicableTo: 'ALL',
    maxUses: '',
    maxUsesPerUser: 1,
    expiresAt: '',
    description: ''
  });

  // Manual payment / booking recording state
  const [isManualModalOpen, setIsManualModalOpen] = useState(false);
  const [recordingManual, setRecordingManual] = useState(false);
  const [manualForm, setManualForm] = useState({
    name: '',
    phone: '',
    email: '',
    userType: 'student',
    paymentStatus: 'paid',
    paymentAmount: 50,
    paymentMode: 'DIRECT_UPI',
    topic: '',
    status: 'confirmed',
    notes: ''
  });

  useEffect(() => {
    fetchData();
  }, []);

  const handleOpenManualModal = () => {
    setManualForm({
      name: '',
      phone: '',
      email: '',
      userType: 'student',
      paymentStatus: paymentsEnabled ? 'paid' : 'not_required',
      paymentAmount: paymentsEnabled ? Number(sessionFee || 50) : 0,
      paymentMode: paymentsEnabled ? 'DIRECT_UPI' : 'COMPLIMENTARY',
      topic: '',
      status: 'confirmed',
      notes: ''
    });
    setIsManualModalOpen(true);
  };

  const handleManualSubmit = async (e) => {
    e?.preventDefault();
    if (!manualForm.name || !manualForm.phone) {
      window.alert('Please provide student name and mobile number.');
      return;
    }

    setRecordingManual(true);
    try {
      const payload = {
        name: manualForm.name.trim(),
        phone: manualForm.phone.trim(),
        email: manualForm.email ? manualForm.email.trim() : undefined,
        userType: manualForm.userType,
        paymentStatus: manualForm.paymentStatus,
        paymentAmount: manualForm.paymentStatus === 'not_required' ? 0 : Number(manualForm.paymentAmount || 0),
        paymentMode: manualForm.paymentMode,
        paymentTime: manualForm.paymentStatus === 'paid' ? new Date() : null,
        paymentRequired: manualForm.paymentStatus === 'paid' || manualForm.paymentStatus === 'pending',
        topic: manualForm.topic,
        status: manualForm.status,
        notes: manualForm.notes || 'Recorded manually via Admin Portal',
        source: 'Admin Portal (Manual Entry)'
      };

      await createBooking(payload);
      setIsManualModalOpen(false);
      setFeedback({
        type: 'success',
        message: `Booking for "${payload.name}" recorded successfully with payment status "${payload.paymentStatus.toUpperCase()}"!`
      });
      await fetchData();
    } catch (err) {
      setFeedback({ type: 'error', message: err.message || 'Failed to record manual booking' });
    } finally {
      setRecordingManual(false);
    }
  };

  const fetchData = async () => {
    setLoading(true);
    try {
      const resSettings = await getAdminPaymentSettings();

      if (resSettings.success) {
        const s = resSettings.settings || resSettings.data || {};
        setPaymentsEnabled(Boolean(s.paymentsEnabled));
        setSessionFee(s.sessionFee ?? 500);
        setFirstSessionFreeEnabled(
          s.firstSessionFreeEnabled !== undefined ? Boolean(s.firstSessionFreeEnabled) : true
        );
        setLimitOneFreeSessionPerUser(
          s.limitOneFreeSessionPerUser !== undefined ? Boolean(s.limitOneFreeSessionPerUser) : true
        );
        setFeeNotice(s.feeNotice || '');
        setGateway(resSettings.gateway || { environment: s.environment || 'PRODUCTION', configured: false });
        setStats(resSettings.stats || s.stats || {});
        setPlans(s.plans || []);
        setCoupons(s.coupons || []);
        setDuplicateAlerts(s.duplicateAlerts || []);
        setGatewayLedger(s.gatewayLedger || []);
      }
    } catch (err) {
      console.error('Failed to load payment settings:', err);
      setFeedback({ type: 'error', message: err.message || 'Could not load payment settings' });
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async (e) => {
    e?.preventDefault();
    setSaving(true);
    setFeedback(null);

    try {
      const res = await updateAdminPaymentSettings({
        paymentsEnabled,
        sessionFee: Number(sessionFee),
        firstSessionFreeEnabled,
        limitOneFreeSessionPerUser,
        feeNotice
      });

      if (res.success) {
        setFeedback({
          type: 'success',
          message: `Settings saved! Single Session Fee: ₹${sessionFee} • 1st Session Free: ${
            firstSessionFreeEnabled ? 'ON' : 'OFF'
          } • Max 1 Free Session/User: ${limitOneFreeSessionPerUser ? 'ON' : 'OFF'}.`
        });
      }
    } catch (err) {
      setFeedback({ type: 'error', message: err.message || 'Failed to update settings' });
    } finally {
      setSaving(false);
    }
  };

  const handleCreateCoupon = async (e) => {
    e?.preventDefault();
    if (!newCoupon.code.trim()) {
      setFeedback({ type: 'error', message: 'Please enter a coupon code (e.g. FREE100, MENTOR50).' });
      return;
    }
    setCreatingCoupon(true);
    setFeedback(null);
    try {
      const res = await createAdminCoupon({
        code: newCoupon.code.trim().toUpperCase(),
        discountType: newCoupon.discountType,
        discountValue: Number(newCoupon.discountValue),
        applicableTo: newCoupon.applicableTo,
        maxUses: newCoupon.maxUses ? Number(newCoupon.maxUses) : null,
        maxUsesPerUser: Number(newCoupon.maxUsesPerUser ?? 1),
        expiresAt: newCoupon.expiresAt ? new Date(`${newCoupon.expiresAt}T23:59:59+05:30`).toISOString() : undefined,
        description: newCoupon.description.trim()
      });
      if (res?.data) {
        setCoupons((prev) => [res.data, ...prev]);
        setNewCoupon({
          code: '',
          discountType: 'PERCENTAGE',
          discountValue: 100,
          applicableTo: 'ALL',
          maxUses: '',
          maxUsesPerUser: 1,
          expiresAt: '',
          description: ''
        });
        setFeedback({
          type: 'success',
          message: `Coupon "${res.data.code}" created and active!`
        });
      }
    } catch (err) {
      setFeedback({ type: 'error', message: err.message || 'Failed to create coupon' });
    } finally {
      setCreatingCoupon(false);
    }
  };

  const handleToggleCoupon = async (coupon) => {
    try {
      const res = await updateAdminCoupon(coupon._id, { isActive: !coupon.isActive });
      if (res?.data) {
        setCoupons((prev) => prev.map((c) => (c._id === coupon._id ? res.data : c)));
      }
    } catch (err) {
      alert(err.message || 'Could not update coupon status');
    }
  };

  const handleDeleteCoupon = async (coupon) => {
    if (!window.confirm(`Delete coupon "${coupon.code}" permanently?`)) return;
    try {
      await deleteAdminCoupon(coupon._id);
      setCoupons((prev) => prev.filter((c) => c._id !== coupon._id));
      setFeedback({ type: 'success', message: `Coupon "${coupon.code}" deleted.` });
    } catch (err) {
      alert(err.message || 'Could not delete coupon');
    }
  };

  const handleCopyWebhook = () => {
    const url = `${process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000/api'}/payment/webhook`;
    navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleSavePlan = async (plan) => {
    setSavingPlanId(plan._id);
    try {
      await updateAdminSubscriptionPlan(plan._id, {
        price: Number(plan.price),
        sessionsCount: Number(plan.sessionsCount),
        durationDays: Number(plan.durationDays),
        isActive: Boolean(plan.isActive),
      });
      setFeedback({
        type: 'success',
        message: `Updated "${plan.name}" (${plan.sessionsCount} sessions • ₹${plan.price})!`
      });
      await fetchData();
    } catch (err) {
      setFeedback({ type: 'error', message: err.message || 'Failed to update subscription plan' });
    } finally {
      setSavingPlanId(null);
    }
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-serif font-bold text-gray-900 flex items-center gap-2.5">
            <CreditCard className="w-7 h-7 text-amber" />
            Payment Gateway & Fee Control
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            Integrated with Cashfree Payments (Production SDK). Toggle fees ON or OFF with a single click.
          </p>
        </div>

        <button
          onClick={fetchData}
          disabled={loading}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors shadow-sm"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          Refresh Status
        </button>
      </div>

      {feedback && (
        <div className={`p-4 rounded-xl flex items-start gap-3 border ${
          feedback.type === 'success' 
            ? 'bg-green-50 border-green-200 text-green-900' 
            : 'bg-red-50 border-red-200 text-red-900'
        }`}>
          {feedback.type === 'success' ? (
            <CheckCircle className="w-5 h-5 text-green-600 flex-shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="w-5 h-5 text-red-600 flex-shrink-0 mt-0.5" />
          )}
          <span className="text-sm font-medium">{feedback.message}</span>
        </div>
      )}

      {/* Duplicate Payment Security Alert Banner (Shown if any duplicate/held order is flagged) */}
      {duplicateAlerts.length > 0 && (
        <div className="bg-red-50 border-2 border-red-300 rounded-xl p-5 space-y-2">
          <div className="flex items-center gap-2 text-red-800 font-bold text-sm">
            <AlertCircle className="w-5 h-5" />
            <span>Duplicate / Held Payment Alert ({duplicateAlerts.length})</span>
          </div>
          <p className="text-xs text-red-700">
            Our anti-duplicate payment engine prevented double-charging or state corruption on the following transactions:
          </p>
          <div className="space-y-1.5 pt-1">
            {duplicateAlerts.map((alertTx) => (
              <div key={alertTx._id} className="text-xs bg-white p-2.5 rounded border border-red-200 flex justify-between">
                <span>
                  <strong>{alertTx.customerName}</strong> ({alertTx.customerPhone}) • Order: <code className="font-mono">{alertTx.cashfreeOrderId}</code>
                </span>
                <span className="font-bold text-red-700">
                  ₹{alertTx.paidAmount} • {alertTx.status}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Subscription & Multi-Session Plans Manager */}
      {plans.length > 0 && (
        <div className="bg-white rounded-2xl shadow-sm border border-gray-200 p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-gray-100 pb-4">
            <div>
              <h2 className="text-lg font-bold text-gray-900">
                Subscription &amp; Multi-Factor Booking Plans
              </h2>
              <p className="text-xs text-gray-500">
                Configure pricing and session credits for Single Sessions, Monthly Plans (e.g. 4 Sessions/Month), and 90-Day Packs.
              </p>
            </div>
            <span className="text-xs font-semibold px-3 py-1 rounded-full bg-emerald-50 text-emerald-700">
              {stats.totalActiveSubscriptions || 0} Active Subscribers
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {plans.map((plan, idx) => (
              <div key={plan._id} className="border border-gray-200 rounded-xl p-4 space-y-3 bg-gray-50/50">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-mono uppercase font-bold text-[#1e3a5f]">
                    {plan.code}
                  </span>
                  <label className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(plan.isActive)}
                      onChange={(e) => {
                        const updated = [...plans];
                        updated[idx] = { ...plan, isActive: e.target.checked };
                        setPlans(updated);
                      }}
                      className="rounded border-gray-300 text-emerald-600"
                    />
                    <span>Active</span>
                  </label>
                </div>
                <p className="font-bold text-gray-900 text-sm">{plan.name}</p>

                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[10px] font-semibold uppercase text-gray-500 mb-1">
                      Price (₹)
                    </label>
                    <input
                      type="number"
                      min="1"
                      value={plan.price}
                      onChange={(e) => {
                        const updated = [...plans];
                        updated[idx] = { ...plan, price: e.target.value };
                        setPlans(updated);
                      }}
                      className="w-full px-2.5 py-1.5 text-sm font-bold border border-gray-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold uppercase text-gray-500 mb-1">
                      Sessions
                    </label>
                    <input
                      type="number"
                      min="1"
                      value={plan.sessionsCount}
                      onChange={(e) => {
                        const updated = [...plans];
                        updated[idx] = { ...plan, sessionsCount: e.target.value };
                        setPlans(updated);
                      }}
                      className="w-full px-2.5 py-1.5 text-sm font-bold border border-gray-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold uppercase text-gray-500 mb-1">
                      Days Valid
                    </label>
                    <input
                      type="number"
                      min="1"
                      value={plan.durationDays}
                      onChange={(e) => {
                        const updated = [...plans];
                        updated[idx] = { ...plan, durationDays: e.target.value };
                        setPlans(updated);
                      }}
                      className="w-full px-2.5 py-1.5 text-sm font-bold border border-gray-300 rounded-lg bg-white"
                    />
                  </div>
                </div>

                <button
                  type="button"
                  disabled={savingPlanId === plan._id}
                  onClick={() => handleSavePlan(plan)}
                  className="w-full py-2 px-3 rounded-lg bg-[#1e3a5f] hover:bg-[#162b47] text-white text-xs font-semibold transition-colors disabled:opacity-50"
                >
                  {savingPlanId === plan._id ? 'Saving Plan...' : 'Save Plan Changes'}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Admin Discount & Waiver Coupon Manager */}
      <div className="bg-white rounded-2xl shadow-sm border border-gray-200 p-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-gray-100 pb-4">
          <div>
            <h2 className="text-lg font-bold text-gray-900 flex items-center gap-2">
              <Tag className="w-5 h-5 text-amber" />
              <span>Discount &amp; 100% Waiver Coupon Codes</span>
            </h2>
            <p className="text-xs text-gray-500 mt-0.5">
              Create custom coupon codes (e.g., 100% Free Waiver for Session #2+, 50% OFF, or Flat ₹ Discount) that students can apply at booking.
            </p>
          </div>
          <span className="text-xs font-semibold px-3 py-1 rounded-full bg-amber-50 text-amber-800">
            {coupons.filter((c) => c.isActive).length} Active Coupons
          </span>
        </div>

        {/* Create Coupon Form */}
        <form onSubmit={handleCreateCoupon} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 bg-gray-50/80 p-4 rounded-xl border border-gray-200">
          <div>
            <label className="block text-[10px] font-bold uppercase text-gray-600 mb-1">
              Coupon Code *
            </label>
            <input
              type="text"
              required
              value={newCoupon.code}
              onChange={(e) => setNewCoupon({ ...newCoupon, code: e.target.value.toUpperCase() })}
              placeholder="e.g. FREE100"
              className="w-full px-3 py-2 text-xs font-mono uppercase font-bold border border-gray-300 rounded-lg bg-white"
            />
          </div>

          <div>
            <label className="block text-[10px] font-bold uppercase text-gray-600 mb-1">
              Discount Type
            </label>
            <select
              value={newCoupon.discountType}
              onChange={(e) => setNewCoupon({ ...newCoupon, discountType: e.target.value })}
              className="w-full px-3 py-2 text-xs font-semibold border border-gray-300 rounded-lg bg-white"
            >
              <option value="PERCENTAGE">Percentage (%)</option>
              <option value="FLAT">Flat Amount (₹)</option>
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-bold uppercase text-gray-600 mb-1">
              {newCoupon.discountType === 'PERCENTAGE' ? 'Discount % (1-100)' : 'Flat ₹ Off'}
            </label>
            <input
              type="number"
              min="1"
              max={newCoupon.discountType === 'PERCENTAGE' ? 100 : 100000}
              required
              value={newCoupon.discountValue}
              onChange={(e) => setNewCoupon({ ...newCoupon, discountValue: e.target.value })}
              className="w-full px-3 py-2 text-xs font-bold border border-gray-300 rounded-lg bg-white"
            />
          </div>

          <div>
            <label className="block text-[10px] font-bold uppercase text-gray-600 mb-1">
              Applies To
            </label>
            <select
              value={newCoupon.applicableTo}
              onChange={(e) => setNewCoupon({ ...newCoupon, applicableTo: e.target.value })}
              className="w-full px-3 py-2 text-xs font-semibold border border-gray-300 rounded-lg bg-white"
            >
              <option value="ALL">All (Sessions &amp; Plans)</option>
              <option value="SINGLE_SESSION">Single Session Only</option>
              <option value="SUBSCRIPTION">Subscription Plans Only</option>
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-bold uppercase text-gray-600 mb-1">
              Uses / Student (0 = Unlim)
            </label>
            <input
              type="number"
              min="0"
              value={newCoupon.maxUsesPerUser}
              onChange={(e) => setNewCoupon({ ...newCoupon, maxUsesPerUser: e.target.value })}
              className="w-full px-3 py-2 text-xs font-bold border border-gray-300 rounded-lg bg-white"
            />
          </div>

          <div>
            <label className="block text-[10px] font-bold uppercase text-gray-600 mb-1">
              Total Max Uses (blank = Unlim)
            </label>
            <input
              type="number"
              min="1"
              placeholder="e.g. 50"
              value={newCoupon.maxUses}
              onChange={(e) => setNewCoupon({ ...newCoupon, maxUses: e.target.value })}
              className="w-full px-3 py-2 text-xs font-bold border border-gray-300 rounded-lg bg-white"
            />
          </div>

          <div>
            <label className="block text-[10px] font-bold uppercase text-gray-600 mb-1">
              Expiry Date (IST, Optional)
            </label>
            <input
              type="date"
              value={newCoupon.expiresAt}
              onChange={(e) => setNewCoupon({ ...newCoupon, expiresAt: e.target.value })}
              className="w-full px-3 py-2 text-xs font-semibold border border-gray-300 rounded-lg bg-white"
            />
          </div>

          <div>
            <label className="block text-[10px] font-bold uppercase text-gray-600 mb-1">
              Description (Optional)
            </label>
            <input
              type="text"
              placeholder="e.g. Scholarship batch code"
              value={newCoupon.description}
              onChange={(e) => setNewCoupon({ ...newCoupon, description: e.target.value })}
              className="w-full px-3 py-2 text-xs border border-gray-300 rounded-lg bg-white"
            />
          </div>

          <div className="sm:col-span-2 lg:col-span-4 flex justify-end pt-1">
            <button
              type="submit"
              disabled={creatingCoupon}
              className="py-2 px-5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm transition-colors disabled:opacity-50"
            >
              <Plus className="w-4 h-4" />
              <span>{creatingCoupon ? 'Creating...' : 'Create Coupon'}</span>
            </button>
          </div>
        </form>

        {/* Coupons List */}
        {coupons.length === 0 ? (
          <p className="text-xs text-gray-400 text-center py-4">
            No coupon codes created yet. Create a coupon above (e.g., <code className="font-mono font-bold text-gray-600">FREE100</code> with 100% discount) to give students a free or discounted session.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-gray-600">
              <thead className="bg-gray-50 text-[11px] font-mono uppercase text-gray-400 border-b border-gray-100">
                <tr>
                  <th className="px-4 py-2.5">Code</th>
                  <th className="px-4 py-2.5">Discount</th>
                  <th className="px-4 py-2.5">Applies To</th>
                  <th className="px-4 py-2.5">Per User Limit</th>
                  <th className="px-4 py-2.5">Times Used</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {coupons.map((c) => (
                  <tr key={c._id} className="hover:bg-gray-50/70">
                    <td className="px-4 py-3 font-mono font-bold text-gray-900">
                      <div>{c.code}</div>
                      {c.description && <div className="text-[10px] font-sans font-normal text-gray-400">{c.description}</div>}
                    </td>
                    <td className="px-4 py-3 font-semibold text-emerald-700">
                      {c.discountType === 'PERCENTAGE'
                        ? `${c.discountValue}% OFF${c.discountValue === 100 ? ' (100% Free)' : ''}`
                        : `₹${c.discountValue} OFF`}
                    </td>
                    <td className="px-4 py-3">
                      {c.applicableTo === 'ALL'
                        ? 'All Sessions & Plans'
                        : c.applicableTo === 'SINGLE_SESSION'
                        ? 'Single Session'
                        : 'Subscriptions'}
                    </td>
                    <td className="px-4 py-3">
                      {c.maxUsesPerUser === 0 ? 'Unlimited' : `${c.maxUsesPerUser} / user`}
                    </td>
                    <td className="px-4 py-3 font-mono">
                      {c.usedCount || 0} {c.maxUses ? `/ ${c.maxUses}` : 'uses'}
                    </td>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => handleToggleCoupon(c)}
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                          c.isActive
                            ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
                            : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                        }`}
                      >
                        {c.isActive ? 'Active (ON)' : 'Disabled (OFF)'}
                      </button>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => handleDeleteCoupon(c)}
                        className="text-red-600 hover:text-red-800 p-1"
                        title="Delete Coupon"
                      >
                        <Trash2 className="w-4 h-4 inline" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Primary Toggle & Status Card */}
      <div className={`rounded-2xl border p-6 transition-all duration-300 shadow-sm ${
        paymentsEnabled
          ? 'bg-gradient-to-r from-emerald-50 to-teal-50 border-emerald-200'
          : 'bg-gradient-to-r from-amber-50/60 to-orange-50/40 border-amber-200'
      }`}>
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="flex items-start gap-4">
            <div className={`p-3.5 rounded-xl ${
              paymentsEnabled ? 'bg-emerald-600 text-white' : 'bg-amber-600 text-white'
            }`}>
              <Power className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2.5">
                <h2 className="text-lg font-bold text-gray-900">
                  {paymentsEnabled ? 'Fees Activated (Paid Booking)' : 'Complimentary Mode (Fees OFF)'}
                </h2>
                <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                  paymentsEnabled
                    ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                    : 'bg-amber-100 text-amber-900 border border-amber-200'
                }`}>
                  {paymentsEnabled ? 'PAYMENTS ACTIVE' : 'FEES TURNED OFF'}
                </span>
              </div>
              <p className="text-sm text-gray-600 mt-1 max-w-xl">
                {paymentsEnabled
                  ? `Students and parents must complete payment of ₹${sessionFee} via Cashfree (UPI, Cards, NetBanking) before their slot is confirmed.`
                  : 'Currently, you are not charging any consultation fee. Anyone can book a session directly with zero payment required.'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 bg-white/80 backdrop-blur-sm p-3 rounded-xl border border-gray-200/80 shadow-sm self-start md:self-auto">
            <span className="text-sm font-medium text-gray-700">Enable Fees:</span>
            <button
              type="button"
              onClick={() => setPaymentsEnabled((prev) => !prev)}
              className={`relative inline-flex h-7 w-14 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                paymentsEnabled ? 'bg-emerald-600' : 'bg-gray-300'
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                  paymentsEnabled ? 'translate-x-7' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        </div>
      </div>

      {/* Main Settings & Gateway Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Left Column: Fee Configuration Form (7 cols) */}
        <div className="lg:col-span-7 bg-white rounded-2xl border border-gray-200 shadow-sm p-6 sm:p-8">
          <h3 className="text-base font-bold text-gray-900 mb-6 flex items-center gap-2 pb-3 border-b border-gray-100">
            <IndianRupee className="w-5 h-5 text-amber" />
            Pricing &amp; Fee Settings
          </h3>

          <form onSubmit={handleSave} className="space-y-6">
            <div>
              <label htmlFor="session-fee-input" className="block text-sm font-semibold text-gray-800 mb-2">
                Single Session Fee Amount (₹ INR)
              </label>
              <div className="relative rounded-lg shadow-sm max-w-xs">
                <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3">
                  <span className="text-gray-500 font-bold sm:text-sm">₹</span>
                </div>
                <input
                  id="session-fee-input"
                  type="number"
                  min="0"
                  step="1"
                  value={sessionFee}
                  onChange={(e) => setSessionFee(e.target.value)}
                  placeholder="e.g. 500"
                  className="block w-full rounded-lg border border-gray-300 pl-8 pr-4 py-2.5 text-gray-900 focus:border-amber focus:ring-amber sm:text-sm font-medium"
                />
              </div>
              <p className="text-xs text-gray-500 mt-1.5">
                Charged when Paid Mode is ON, or for Session #2+ when &quot;Limit to 1 Complimentary Session Per User&quot; is active below.
              </p>
            </div>

            {/* Complimentary 1st Session & Anti-Duplicate Free Session Rules */}
            <div className="p-4 rounded-xl bg-amber-50/50 border border-amber-200/80 space-y-3">
              <p className="text-xs font-bold uppercase tracking-wider text-amber-900">
                Complimentary Introductory Session Rules
              </p>

              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={firstSessionFreeEnabled}
                  onChange={(e) => setFirstSessionFreeEnabled(e.target.checked)}
                  className="mt-0.5 rounded border-gray-300 text-emerald-600 focus:ring-emerald-600 h-4 w-4"
                />
                <div className="text-xs text-gray-700">
                  <span className="font-semibold text-gray-900 block">
                    1st Introductory Session is Complimentary (₹0)
                  </span>
                  Allow every new student/parent to book their very first introductory session (#1) for free.
                </div>
              </label>

              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={limitOneFreeSessionPerUser}
                  onChange={(e) => setLimitOneFreeSessionPerUser(e.target.checked)}
                  className="mt-0.5 rounded border-gray-300 text-emerald-600 focus:ring-emerald-600 h-4 w-4"
                />
                <div className="text-xs text-gray-700">
                  <span className="font-semibold text-gray-900 block">
                    Limit to Maximum 1 Complimentary Session Per User (Recommended)
                  </span>
                  Prevents the same user from booking multiple free sessions. From Session #2 onwards, the user must pay ₹{sessionFee || 500}, use a Subscription Credit, or apply an Admin Coupon Code.
                </div>
              </label>
            </div>

            <div>
              <label htmlFor="fee-notice-input" className="block text-sm font-semibold text-gray-800 mb-2">
                Public Notice / Fee Note
              </label>
              <textarea
                id="fee-notice-input"
                rows={3}
                value={feeNotice}
                onChange={(e) => setFeeNotice(e.target.value)}
                placeholder="e.g. A nominal fee of ₹500 for a 45-minute comprehensive mentorship session."
                className="block w-full rounded-lg border border-gray-300 p-3 text-gray-900 focus:border-amber focus:ring-amber sm:text-sm"
              />
              <p className="text-xs text-gray-500 mt-1.5">
                This notice is displayed to users on the booking page.
              </p>
            </div>

            <div className="pt-4 border-t border-gray-100 flex items-center justify-between">
              <span className="text-xs text-gray-500">
                Changes apply immediately to all upcoming bookings.
              </span>
              <button
                type="submit"
                disabled={saving}
                className="px-6 py-2.5 bg-amber hover:bg-amber-600 text-charcoal-blue font-bold rounded-lg transition-colors shadow-sm disabled:opacity-50 text-sm flex items-center gap-2"
              >
                {saving && <RefreshCw className="w-4 h-4 animate-spin" />}
                Save Payment Settings
              </button>
            </div>
          </form>
        </div>

        {/* Right Column: Gateway Health & Credentials (5 cols) */}
        <div className="lg:col-span-5 space-y-6">
          <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-6">
            <h3 className="text-base font-bold text-gray-900 mb-4 flex items-center justify-between gap-2">
              <span className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-emerald-600" />
                Cashfree PG Gateway
              </span>
              <span
                className={`px-2 py-0.5 rounded text-[11px] font-bold uppercase tracking-wider ${
                  gateway.configured
                    ? String(gateway.environment || '').toUpperCase() === 'SANDBOX'
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-emerald-100 text-emerald-800'
                    : 'bg-rose-100 text-rose-800'
                }`}
              >
                {gateway.configured
                  ? `${String(gateway.environment || 'PRODUCTION').toUpperCase()} READY`
                  : 'NOT CONFIGURED'}
              </span>
            </h3>

            <div className="space-y-3.5 text-xs text-gray-600">
              <div className="flex justify-between py-2 border-b border-gray-100">
                <span className="text-gray-500 font-medium">Provider</span>
                <span className="font-semibold text-gray-900">{gateway.provider || 'Cashfree Payments'}</span>
              </div>
              <div className="flex justify-between py-2 border-b border-gray-100">
                <span className="text-gray-500 font-medium">Environment</span>
                <span className="font-mono font-medium text-gray-800">{String(gateway.environment || 'UNKNOWN').toUpperCase()}</span>
              </div>
              <div className="flex justify-between py-2 border-b border-gray-100">
                <span className="text-gray-500 font-medium">Credentials</span>
                <span className={`font-semibold ${gateway.configured ? 'text-emerald-700' : 'text-rose-700'}`}>
                  {gateway.configured ? 'Configured on backend' : 'Missing env keys'}
                </span>
              </div>
              <div className="flex justify-between py-2 border-b border-gray-100">
                <span className="text-gray-500 font-medium">API Version</span>
                <span className="font-mono text-gray-800">2023-08-01</span>
              </div>
              <div className="flex justify-between py-2">
                <span className="text-gray-500 font-medium">Supported Channels</span>
                <span className="font-medium text-gray-800 text-right">UPI, Cards, NetBanking</span>
              </div>
            </div>

            <div className="mt-4 p-3 bg-gray-50 rounded-lg border border-gray-200">
              <div className="flex items-center justify-between text-[11px] font-medium text-gray-500 mb-1">
                <span>Cashfree Webhook Endpoint:</span>
                <button
                  type="button"
                  onClick={handleCopyWebhook}
                  className="text-amber-700 hover:text-amber-900 flex items-center gap-1 font-semibold"
                >
                  {copied ? <Check className="w-3 h-3 text-green-600" /> : <Copy className="w-3 h-3" />}
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </div>
              <div className="font-mono text-[11px] text-gray-700 break-all select-all">
                {`${process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000/api'}/payment/webhook`}
              </div>
            </div>
          </div>

          <div className="bg-charcoal-blue text-white rounded-2xl p-6 shadow-sm">
            <h3 className="text-xs uppercase tracking-wider font-mono text-amber font-semibold mb-4">
              Mentoring Revenue Summary
            </h3>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <p className="text-xs text-gray-300">Total Collected</p>
                <p className="text-2xl font-serif font-bold text-white mt-0.5">
                  ₹{Number(stats.totalRevenue || 0).toLocaleString('en-IN')}
                </p>
              </div>
              <div>
                <p className="text-xs text-gray-300">Paid Bookings</p>
                <p className="text-2xl font-serif font-bold text-amber mt-0.5">
                  {stats.paidBookings || 0}
                </p>
              </div>
              <div className="pt-2 border-t border-white/10">
                <p className="text-xs text-gray-400">Complimentary (Free)</p>
                <p className="text-lg font-semibold text-gray-200 mt-0.5">
                  {stats.freeBookings || 0}
                </p>
              </div>
              <div className="pt-2 border-t border-white/10">
                <p className="text-xs text-gray-400">Pending Payment</p>
                <p className="text-lg font-semibold text-gray-200 mt-0.5">
                  {stats.pendingPayments ?? stats.pendingPaymentBookings ?? 0}
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Real Cashfree Gateway Ledger Table */}
      <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-100 flex flex-wrap items-center justify-between gap-3 bg-gray-50/40">
          <div>
            <h3 className="text-base font-bold text-gray-900">
              Gateway Ledger &amp; Payment Transactions
            </h3>
            <span className="text-xs text-gray-500">
              Showing latest {gatewayLedger.length} recorded gateway transactions
            </span>
          </div>

          <button
            type="button"
            onClick={handleOpenManualModal}
            className="inline-flex items-center gap-2 px-4 py-2 bg-[#D97724] hover:bg-[#c4681d] text-white text-xs font-bold rounded-xl shadow-sm transition-all shrink-0 cursor-pointer"
          >
            <Plus size={16} /> Record Manual Payment
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-gray-600">
            <thead className="bg-gray-50 text-xs uppercase font-semibold text-gray-500 border-b border-gray-100">
              <tr>
                <th className="px-6 py-3">Customer</th>
                <th className="px-6 py-3">Order ID</th>
                <th className="px-6 py-3">Purpose / Plan</th>
                <th className="px-6 py-3">Status</th>
                <th className="px-6 py-3">Amount</th>
                <th className="px-6 py-3">Date (IST)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {gatewayLedger.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-6 py-10 text-center text-gray-400 text-sm">
                    No online gateway transactions recorded yet. Click &quot;Record Manual Payment&quot; above to add an offline booking.
                  </td>
                </tr>
              ) : (
                gatewayLedger.map((tx) => {
                  const rawStatus = String(tx.status || tx.orderStatus || '').toUpperCase();
                  const badgeClass =
                    rawStatus === 'PAID' || rawStatus === 'SUCCESS'
                      ? 'bg-green-100 text-green-800'
                      : rawStatus === 'FAILED' || rawStatus === 'REFUNDED' || rawStatus === 'DUPLICATE_PAID_NEEDS_REFUND'
                      ? 'bg-rose-100 text-rose-800'
                      : rawStatus === 'CREDIT_REDEEMED'
                      ? 'bg-indigo-100 text-indigo-800'
                      : rawStatus === 'PENDING' || rawStatus === 'AMOUNT_MISMATCH_HOLD'
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-gray-100 text-gray-700';
                  const amount = tx.paidAmount ?? tx.expectedAmount ?? tx.paymentOrder?.paidAmount ?? tx.paymentOrder?.expectedAmount ?? 0;
                  return (
                    <tr key={tx._id || tx.id} className="hover:bg-gray-50/70 transition-colors">
                      <td className="px-6 py-3.5 font-medium text-gray-900">
                        <div>{tx.customerName || tx.paymentOrder?.customerName || '—'}</div>
                        <div className="text-[11px] font-mono text-gray-400">{tx.customerPhone || tx.customerEmail || ''}</div>
                      </td>
                      <td className="px-6 py-3.5 font-mono text-xs text-gray-700">
                        {tx.cashfreeOrderId || tx.orderId || '—'}
                      </td>
                      <td className="px-6 py-3.5 text-xs text-gray-600 capitalize">
                        {(tx.purpose || tx.paymentOrder?.purpose || 'payment').replace(/_/g, ' ')} ({tx.planCode || tx.paymentOrder?.planCode || 'Session'})
                      </td>
                      <td className="px-6 py-3.5">
                        <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${badgeClass}`}>
                          {rawStatus.replace(/_/g, ' ') || 'RECORDED'}
                        </span>
                      </td>
                      <td className="px-6 py-3.5 font-semibold text-gray-900">
                        ₹{amount}
                      </td>
                      <td className="px-6 py-3.5 text-xs text-gray-500 whitespace-nowrap">
                        {tx.createdAt ? new Date(tx.createdAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' }) : '—'}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Manual Payment / Booking Modal */}
      <Modal
        isOpen={isManualModalOpen}
        onClose={() => setIsManualModalOpen(false)}
        title="Record Manual / Offline Payment & Booking"
        actions={
          <>
            <button
              type="button"
              onClick={() => setIsManualModalOpen(false)}
              className="px-4 py-2 text-gray-600 hover:bg-gray-100 rounded-xl text-sm font-medium transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleManualSubmit}
              disabled={recordingManual}
              className="px-5 py-2.5 bg-[#D97724] hover:bg-[#c4681d] text-white text-xs font-bold rounded-xl shadow-sm transition-all disabled:opacity-50 cursor-pointer"
            >
              {recordingManual ? 'Recording...' : 'Save & Record Booking'}
            </button>
          </>
        }
      >
        <form onSubmit={handleManualSubmit} className="space-y-4">
          <p className="text-xs text-gray-500 pb-2 border-b border-gray-100">
            Use this to manually register sessions booked via phone, WhatsApp, or paid offline (Cash, direct UPI/GPay, Bank Transfer).
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-gray-700 uppercase tracking-wider mb-1">
                Student / Mentee Name *
              </label>
              <input
                type="text"
                required
                value={manualForm.name}
                onChange={(e) => setManualForm({ ...manualForm, name: e.target.value })}
                placeholder="e.g. Rahul Sharma"
                className="w-full px-3.5 py-2 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-[#D97724]/20 focus:border-[#D97724]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-700 uppercase tracking-wider mb-1">
                Mobile / WhatsApp *
              </label>
              <input
                type="tel"
                required
                value={manualForm.phone}
                onChange={(e) => setManualForm({ ...manualForm, phone: e.target.value })}
                placeholder="+91 98765 43210"
                className="w-full px-3.5 py-2 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-[#D97724]/20 focus:border-[#D97724]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-700 uppercase tracking-wider mb-1">
                Email Address (Optional)
              </label>
              <input
                type="email"
                value={manualForm.email}
                onChange={(e) => setManualForm({ ...manualForm, email: e.target.value })}
                placeholder="rahul@example.com"
                className="w-full px-3.5 py-2 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-[#D97724]/20 focus:border-[#D97724]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-700 uppercase tracking-wider mb-1">
                Mentee Category
              </label>
              <select
                value={manualForm.userType}
                onChange={(e) => setManualForm({ ...manualForm, userType: e.target.value })}
                className="w-full px-3.5 py-2 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-[#D97724]/20 focus:border-[#D97724]"
              >
                <option value="student">Student (Ages 16–25)</option>
                <option value="parent">Parent</option>
                <option value="institution">Institutional Rep</option>
              </select>
            </div>
          </div>

          <div className="p-4 bg-gray-50/80 rounded-xl border border-gray-200/70 space-y-3">
            <div className="text-xs font-bold text-gray-900 uppercase tracking-wider">
              Payment Details
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                  Payment Status
                </label>
                <select
                  value={manualForm.paymentStatus}
                  onChange={(e) => {
                    const status = e.target.value;
                    setManualForm({
                      ...manualForm,
                      paymentStatus: status,
                      paymentAmount: status === 'not_required' ? 0 : manualForm.paymentAmount || 50,
                      paymentMode: status === 'not_required' ? 'COMPLIMENTARY' : manualForm.paymentMode
                    });
                  }}
                  className="w-full px-3 py-1.5 border border-gray-200 rounded-lg text-xs bg-white focus:outline-none focus:ring-2 focus:ring-[#D97724]/20"
                >
                  <option value="paid">Paid (Collected)</option>
                  <option value="not_required">Complimentary (Free)</option>
                  <option value="pending">Pending Payment</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                  Fee Amount (₹ INR)
                </label>
                <input
                  type="number"
                  min="0"
                  disabled={manualForm.paymentStatus === 'not_required'}
                  value={manualForm.paymentAmount}
                  onChange={(e) => setManualForm({ ...manualForm, paymentAmount: e.target.value })}
                  className="w-full px-3 py-1.5 border border-gray-200 rounded-lg text-xs bg-white focus:outline-none focus:ring-2 focus:ring-[#D97724]/20 disabled:bg-gray-100 disabled:text-gray-400"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                  Payment Mode
                </label>
                <select
                  value={manualForm.paymentMode}
                  onChange={(e) => setManualForm({ ...manualForm, paymentMode: e.target.value })}
                  className="w-full px-3 py-1.5 border border-gray-200 rounded-lg text-xs bg-white focus:outline-none focus:ring-2 focus:ring-[#D97724]/20"
                >
                  <option value="DIRECT_UPI">Direct UPI (GPay/PhonePe/Paytm)</option>
                  <option value="CASH">Cash (In-person)</option>
                  <option value="BANK_TRANSFER">Bank Transfer (IMPS/NEFT)</option>
                  <option value="CASHFREE">Cashfree Gateway</option>
                  <option value="COMPLIMENTARY">Complimentary / Waived</option>
                </select>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-gray-700 uppercase tracking-wider mb-1">
                Booking Status
              </label>
              <select
                value={manualForm.status}
                onChange={(e) => setManualForm({ ...manualForm, status: e.target.value })}
                className="w-full px-3.5 py-2 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-[#D97724]/20 focus:border-[#D97724]"
              >
                <option value="confirmed">Confirmed</option>
                <option value="completed">Completed</option>
                <option value="pending">Pending</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-700 uppercase tracking-wider mb-1">
                Discussion Topic / Focus
              </label>
              <input
                type="text"
                value={manualForm.topic}
                onChange={(e) => setManualForm({ ...manualForm, topic: e.target.value })}
                placeholder="e.g. Career dilemma after graduation"
                className="w-full px-3.5 py-2 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-[#D97724]/20 focus:border-[#D97724]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-700 uppercase tracking-wider mb-1">
              Internal Admin Notes
            </label>
            <textarea
              rows={2}
              value={manualForm.notes}
              onChange={(e) => setManualForm({ ...manualForm, notes: e.target.value })}
              placeholder="e.g. Paid via GPay on WhatsApp; session scheduled for Thursday 4 PM"
              className="w-full px-3.5 py-2 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-[#D97724]/20 focus:border-[#D97724]"
            />
          </div>
        </form>
      </Modal>
    </div>
  );
}
