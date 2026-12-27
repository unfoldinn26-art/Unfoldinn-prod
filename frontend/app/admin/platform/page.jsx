'use client';

import { useEffect, useState, useCallback } from 'react';
import {
  ShieldCheck,
  Database,
  MessageSquare,
  Star,
  CalendarClock,
  RotateCcw,
  RefreshCw,
  CheckCircle2,
  Send,
  Trash2,
  Plus
} from 'lucide-react';
import {
  getAdminThreads,
  replyToAdminThread,
  getAdminReviews,
  moderateAdminReview,
  getMentorAvailabilityAdmin,
  updateMentorAvailabilityAdmin,
  addMentorTimeOffAdmin,
  deleteMentorTimeOffAdmin,
  getAdminSystemStatus,
  triggerAdminDrBackup,
  createAdminRefund
} from '../../../lib/adminApi';
import { useAdminContext } from '../../../components/admin/AdminShell';

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function toIstOffsetIso(localDateTime) {
  if (!localDateTime) return '';
  const trimmed = String(localDateTime).trim();
  if (/[zZ]|[+-]\d{2}:\d{2}$/.test(trimmed)) return trimmed;
  return `${trimmed.length === 16 ? `${trimmed}:00` : trimmed}+05:30`;
}

function makeClientKey(prefix = 'refund') {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export default function AdminPlatformPage() {
  const { admin } = useAdminContext();
  const isSuperadmin = admin?.role === 'superadmin';

  const [activeTab, setActiveTab] = useState('backups');
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState(null);
  const [loadErrors, setLoadErrors] = useState([]);

  const [systemStatus, setSystemStatus] = useState({
    backupRuns: [],
    auditLogs: [],
    refunds: [],
    paymentOrders: []
  });
  const [mentorData, setMentorData] = useState({ mentor: null, availabilities: [], timeOffs: [] });
  const [threads, setThreads] = useState([]);
  const [reviews, setReviews] = useState([]);

  const [runningBackup, setRunningBackup] = useState(false);
  const [replyDrafts, setReplyDrafts] = useState({});
  const [replyingThreadId, setReplyingThreadId] = useState(null);
  const [dayDrafts, setDayDrafts] = useState({});
  const [savingDay, setSavingDay] = useState(null);
  const [timeOffForm, setTimeOffForm] = useState({
    startAt: '',
    endAt: '',
    isFullDay: false,
    reason: ''
  });
  const [refundForm, setRefundForm] = useState({ paymentOrderId: '', amount: '', reason: '' });
  const [issuingRefund, setIssuingRefund] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    const errors = [];
    try {
      const [sysRes, availRes, threadRes, revRes] = await Promise.all([
        getAdminSystemStatus().catch((err) => {
          errors.push(`System Status: ${err.message}`);
          return { backupRuns: [], auditLogs: [], refunds: [], paymentOrders: [] };
        }),
        getMentorAvailabilityAdmin().catch((err) => {
          errors.push(`Mentor Availability: ${err.message}`);
          return { mentor: null, availabilities: [], timeOffs: [] };
        }),
        getAdminThreads().catch((err) => {
          errors.push(`Threads: ${err.message}`);
          return { data: [] };
        }),
        getAdminReviews().catch((err) => {
          errors.push(`Reviews: ${err.message}`);
          return { data: [] };
        })
      ]);
      setLoadErrors(errors);
      setSystemStatus({
        backupRuns: sysRes.backupRuns || [],
        auditLogs: sysRes.auditLogs || [],
        refunds: sysRes.refunds || [],
        paymentOrders: sysRes.paymentOrders || []
      });
      const avails = availRes.availabilities || [];
      setMentorData({
        mentor: availRes.mentor || null,
        availabilities: avails,
        timeOffs: availRes.timeOffs || []
      });
      const drafts = {};
      for (let d = 0; d < 7; d += 1) {
        const existing = avails.find((a) => Number(a.dayOfWeek) === d);
        drafts[d] = {
          startTime: existing?.startTime || '10:00',
          endTime: existing?.endTime || '20:15',
          isActive: Boolean(existing?.isActive),
          slotLabels: existing?.slotLabels || []
        };
      }
      setDayDrafts(drafts);
      setThreads(threadRes.data || []);
      setReviews(revRes.data || []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleRunBackup = async () => {
    if (!isSuperadmin) return;
    setRunningBackup(true);
    setNotice(null);
    try {
      const res = await triggerAdminDrBackup();
      setNotice({ type: 'success', text: res.message || 'Encrypted DR backup completed & verified.' });
      await loadAll();
    } catch (err) {
      setNotice({ type: 'error', text: err.message || 'Backup failed.' });
    } finally {
      setRunningBackup(false);
    }
  };

  const handleSaveDay = async (dayOfWeek, overrideIsActive) => {
    const draft = dayDrafts[dayOfWeek] || { startTime: '10:00', endTime: '20:15', isActive: false };
    const nextActive = overrideIsActive !== undefined ? overrideIsActive : draft.isActive;
    setSavingDay(dayOfWeek);
    setNotice(null);
    try {
      await updateMentorAvailabilityAdmin({
        dayOfWeek,
        isActive: nextActive,
        startTime: draft.startTime,
        endTime: draft.endTime
      });
      setNotice({ type: 'success', text: `Saved ${DAY_NAMES[dayOfWeek]} schedule.` });
      await loadAll();
    } catch (err) {
      setNotice({ type: 'error', text: err.message || 'Failed to update schedule.' });
    } finally {
      setSavingDay(null);
    }
  };

  const handleToggleAcceptingBookings = async () => {
    if (!mentorData.mentor) return;
    setNotice(null);
    try {
      await updateMentorAvailabilityAdmin({
        isAcceptingBookings: !mentorData.mentor.isAcceptingBookings
      });
      await loadAll();
    } catch (err) {
      setNotice({ type: 'error', text: err.message });
    }
  };

  const handleAddTimeOff = async (e) => {
    e.preventDefault();
    setNotice(null);

    const rawStart = timeOffForm.isFullDay ? `${timeOffForm.startAt}T00:00:00` : timeOffForm.startAt;
    const rawEnd = timeOffForm.isFullDay ? `${timeOffForm.endAt || timeOffForm.startAt}T23:59:59` : timeOffForm.endAt;
    const startAt = toIstOffsetIso(rawStart);
    const endAt = toIstOffsetIso(rawEnd);

    if (!startAt || !endAt || new Date(endAt).getTime() <= new Date(startAt).getTime()) {
      setNotice({ type: 'error', text: 'End date/time must be strictly after start date/time.' });
      return;
    }

    try {
      await addMentorTimeOffAdmin({
        startAt,
        endAt,
        reason: timeOffForm.reason.trim() || 'Mentor leave'
      });
      setTimeOffForm({ startAt: '', endAt: '', isFullDay: false, reason: '' });
      setNotice({ type: 'success', text: 'Mentor time-off block added (IST).' });
      await loadAll();
    } catch (err) {
      setNotice({ type: 'error', text: err.message });
    }
  };

  const handleDeleteTimeOff = async (t) => {
    if (!window.confirm(`Remove time-off block "${t.reason || 'Leave'}"?`)) return;
    setNotice(null);
    try {
      await deleteMentorTimeOffAdmin(t.id);
      setNotice({ type: 'success', text: 'Time-off block removed.' });
      await loadAll();
    } catch (err) {
      setNotice({ type: 'error', text: err.message });
    }
  };

  const handleReplyThread = async (threadId) => {
    if (replyingThreadId) return;
    const body = (replyDrafts[threadId] || '').trim();
    if (!body) return;
    setReplyingThreadId(threadId);
    setNotice(null);
    try {
      await replyToAdminThread(threadId, body);
      setReplyDrafts((prev) => ({ ...prev, [threadId]: '' }));
      setNotice({ type: 'success', text: 'Reply sent & student notified.' });
      await loadAll();
    } catch (err) {
      setNotice({ type: 'error', text: err.message });
    } finally {
      setReplyingThreadId(null);
    }
  };

  const handleModerateReview = async (review, isApproved) => {
    setNotice(null);
    try {
      await moderateAdminReview(review.id, { isApproved });
      await loadAll();
    } catch (err) {
      setNotice({ type: 'error', text: err.message });
    }
  };

  const handleIssueRefund = async (e) => {
    e.preventDefault();
    if (!isSuperadmin || issuingRefund) return;
    const amt = Number(refundForm.amount);
    if (!refundForm.paymentOrderId.trim() || !Number.isFinite(amt) || amt <= 0) {
      setNotice({ type: 'error', text: 'Provide a valid PaymentOrder UUID and refund amount greater than ₹0.' });
      return;
    }
    const confirmed = window.confirm(
      `WARNING: This issues a LIVE Cashfree refund of ₹${amt} for PaymentOrder ${refundForm.paymentOrderId.trim()}.\n\nProceed?`
    );
    if (!confirmed) return;

    setIssuingRefund(true);
    setNotice(null);
    try {
      await createAdminRefund({
        paymentOrderId: refundForm.paymentOrderId.trim(),
        amount: amt,
        reason: refundForm.reason.trim(),
        idempotencyKey: makeClientKey('cf_refund')
      });
      setRefundForm({ paymentOrderId: '', amount: '', reason: '' });
      setNotice({ type: 'success', text: 'Live Cashfree refund initiated and recorded in Neon PostgreSQL.' });
      await loadAll();
    } catch (err) {
      setNotice({ type: 'error', text: err.message || 'Refund request failed.' });
    } finally {
      setIssuingRefund(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Mentor, DR Vault &amp; Audit Operations</h1>
          <p className="text-sm text-gray-500 mt-0.5">
            Neon PostgreSQL + Redis Cloud operations: encrypted backups, audit logs, mentor schedule, student messages, reviews &amp; refunds.
          </p>
        </div>
        <button
          type="button"
          onClick={loadAll}
          disabled={loading}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-gray-200 bg-white text-sm font-medium text-gray-700 hover:bg-gray-50 shadow-sm"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {loadErrors.length > 0 && (
        <div role="alert" className="p-3.5 rounded-xl border border-amber-200 bg-amber-50 text-xs text-amber-900 space-y-1">
          <p className="font-semibold">Some operations data could not be loaded:</p>
          <ul className="list-disc pl-5">
            {loadErrors.map((msg, i) => (
              <li key={i}>{msg}</li>
            ))}
          </ul>
        </div>
      )}

      {notice && (
        <div
          role={notice.type === 'error' ? 'alert' : 'status'}
          className={`p-3.5 rounded-xl border text-sm font-medium ${
            notice.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          {notice.text}
        </div>
      )}

      <div className="flex flex-wrap gap-2 border-b border-gray-200 pb-3">
        {[
          { id: 'backups', label: `DR Backups & Audit (${systemStatus.backupRuns.length})`, icon: Database },
          { id: 'mentor', label: 'Mentor Availability & Time-Off', icon: CalendarClock },
          { id: 'messages', label: `Student Messages (${threads.length})`, icon: MessageSquare },
          { id: 'reviews', label: `Session Reviews (${reviews.length})`, icon: Star },
          { id: 'refunds', label: `Refunds & Order Ledger (${systemStatus.refunds.length})`, icon: RotateCcw }
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                active ? 'bg-gray-900 text-white' : 'bg-white border border-gray-200 text-gray-700 hover:bg-gray-50'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: DR BACKUPS & AUDIT LOGS */}
      {activeTab === 'backups' && (
        <div className="space-y-6">
          <div className="bg-white rounded-xl border border-gray-200 p-6 space-y-4 shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="text-lg font-semibold text-gray-900 flex items-center gap-2">
                  <ShieldCheck className="w-5 h-5 text-emerald-600" />
                  <span>Encrypted AES-256-GCM Disaster-Recovery Vault</span>
                </h2>
                <p className="text-xs text-gray-500 mt-0.5">
                  Scheduled nightly at 23:59 IST (18:29 UTC) with isolated restore verification before rotation.
                </p>
              </div>
              {isSuperadmin ? (
                <button
                  type="button"
                  onClick={handleRunBackup}
                  disabled={runningBackup}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-gray-900 text-white text-sm font-medium hover:bg-gray-800 disabled:opacity-50"
                >
                  <Database className="w-4 h-4" />
                  <span>{runningBackup ? 'Running & Verifying Restore...' : 'Run Encrypted Backup Now'}</span>
                </button>
              ) : (
                <span className="px-3 py-1.5 rounded-lg bg-gray-100 text-xs font-mono text-gray-600">
                  Superadmin only to trigger backups
                </span>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-gray-200 text-gray-500 uppercase">
                    <th className="py-2.5 pr-4">Backup Key</th>
                    <th className="py-2.5 pr-4">Status</th>
                    <th className="py-2.5 pr-4">Size</th>
                    <th className="py-2.5 pr-4">SHA-256</th>
                    <th className="py-2.5 pr-4">Created (IST)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {systemStatus.backupRuns.map((b) => (
                    <tr key={b.id}>
                      <td className="py-2.5 pr-4 font-mono text-gray-800">{b.backupKey}</td>
                      <td className="py-2.5 pr-4">
                        <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-semibold">
                          {b.status}
                        </span>
                      </td>
                      <td className="py-2.5 pr-4">{(Number(b.sizeBytes || 0) / 1024).toFixed(1)} KB</td>
                      <td className="py-2.5 pr-4 font-mono">{b.sha256Checksum?.slice(0, 16)}...</td>
                      <td className="py-2.5 pr-4">{new Date(b.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}</td>
                    </tr>
                  ))}
                  {systemStatus.backupRuns.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-gray-500">
                        No backup runs recorded yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-gray-200 p-6 space-y-3 shadow-sm">
            <h2 className="text-lg font-semibold text-gray-900">Immutable Security &amp; Consent Audit Log</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-gray-200 text-gray-500 uppercase">
                    <th className="py-2 pr-4">Timestamp (IST)</th>
                    <th className="py-2 pr-4">Actor</th>
                    <th className="py-2 pr-4">Action</th>
                    <th className="py-2 pr-4">Entity</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {systemStatus.auditLogs.map((log) => (
                    <tr key={log.id}>
                      <td className="py-2 pr-4">{new Date(log.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}</td>
                      <td className="py-2 pr-4 font-mono">{log.actorRole}</td>
                      <td className="py-2 pr-4 font-semibold text-gray-800">{log.action}</td>
                      <td className="py-2 pr-4 font-mono text-gray-600">{log.entityType}</td>
                    </tr>
                  ))}
                  {systemStatus.auditLogs.length === 0 && (
                    <tr>
                      <td colSpan={4} className="py-6 text-center text-gray-500">
                        No audit log entries recorded yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: MENTOR AVAILABILITY & TIME-OFF */}
      {activeTab === 'mentor' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white rounded-xl border border-gray-200 p-6 space-y-4 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-lg font-semibold text-gray-900">
                Weekly Schedule ({mentorData.mentor?.displayName || 'Lead Mentor'})
              </h2>
              {mentorData.mentor && (
                <button
                  type="button"
                  onClick={handleToggleAcceptingBookings}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                    mentorData.mentor.isAcceptingBookings
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : 'bg-red-50 text-red-700 border border-red-200'
                  }`}
                >
                  {mentorData.mentor.isAcceptingBookings ? 'Accepting Bookings' : 'Bookings Paused'}
                </button>
              )}
            </div>

            <div className="space-y-2.5">
              {DAY_NAMES.map((dayName, dayIdx) => {
                const draft = dayDrafts[dayIdx] || { startTime: '10:00', endTime: '20:15', isActive: false };
                const busy = savingDay === dayIdx;
                return (
                  <div
                    key={dayName}
                    className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg border border-gray-200"
                  >
                    <div className="min-w-[96px]">
                      <p className="text-sm font-semibold text-gray-900">{dayName}</p>
                      <p className="text-[11px] text-gray-500">
                        {draft.slotLabels?.length ? `${draft.slotLabels.length} slots` : draft.isActive ? 'Custom hours' : 'Off'}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 text-xs">
                      <input
                        type="time"
                        aria-label={`${dayName} start time`}
                        value={draft.startTime}
                        onChange={(e) =>
                          setDayDrafts((p) => ({
                            ...p,
                            [dayIdx]: { ...draft, startTime: e.target.value }
                          }))
                        }
                        className="px-2 py-1 border border-gray-200 rounded-md"
                      />
                      <span>–</span>
                      <input
                        type="time"
                        aria-label={`${dayName} end time`}
                        value={draft.endTime}
                        onChange={(e) =>
                          setDayDrafts((p) => ({
                            ...p,
                            [dayIdx]: { ...draft, endTime: e.target.value }
                          }))
                        }
                        className="px-2 py-1 border border-gray-200 rounded-md"
                      />
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleSaveDay(dayIdx, draft.isActive)}
                        className="px-2.5 py-1 rounded-md border border-gray-200 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleSaveDay(dayIdx, !draft.isActive)}
                        className={`px-3 py-1 rounded-md text-xs font-semibold disabled:opacity-50 ${
                          draft.isActive ? 'bg-gray-900 text-white' : 'bg-gray-100 text-gray-600'
                        }`}
                      >
                        {draft.isActive ? 'Active' : 'Off'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="bg-white rounded-xl border border-gray-200 p-6 space-y-4 shadow-sm">
            <h2 className="text-lg font-semibold text-gray-900">Block Mentor Time-Off / Leave (IST)</h2>
            <form onSubmit={handleAddTimeOff} className="space-y-3">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-gray-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={timeOffForm.isFullDay}
                  onChange={(e) =>
                    setTimeOffForm({
                      startAt: '',
                      endAt: '',
                      isFullDay: e.target.checked,
                      reason: timeOffForm.reason
                    })
                  }
                  className="rounded border-gray-300"
                />
                <span>Full-day leave block (00:00 – 23:59 IST)</span>
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="to-start" className="block text-xs font-medium text-gray-600 mb-1">
                    {timeOffForm.isFullDay ? 'Start Date (IST)' : 'Start Date & Time (IST)'}
                  </label>
                  <input
                    id="to-start"
                    type={timeOffForm.isFullDay ? 'date' : 'datetime-local'}
                    required
                    value={timeOffForm.startAt}
                    onChange={(e) => setTimeOffForm((p) => ({ ...p, startAt: e.target.value }))}
                    className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="to-end" className="block text-xs font-medium text-gray-600 mb-1">
                    {timeOffForm.isFullDay ? 'End Date (IST)' : 'End Date & Time (IST)'}
                  </label>
                  <input
                    id="to-end"
                    type={timeOffForm.isFullDay ? 'date' : 'datetime-local'}
                    required
                    value={timeOffForm.endAt}
                    onChange={(e) => setTimeOffForm((p) => ({ ...p, endAt: e.target.value }))}
                    className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm"
                  />
                </div>
              </div>
              <input
                type="text"
                placeholder="Reason (e.g., Travel / Conference)"
                value={timeOffForm.reason}
                onChange={(e) => setTimeOffForm((p) => ({ ...p, reason: e.target.value }))}
                className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-gray-900 text-white text-sm font-medium"
              >
                <Plus className="w-4 h-4" />
                <span>Add Leave Block</span>
              </button>
            </form>

            <div className="space-y-2 pt-3 border-t border-gray-100">
              {mentorData.timeOffs.map((t) => (
                <div key={t.id} className="flex items-center justify-between p-3 rounded-lg bg-gray-50 text-xs">
                  <div>
                    <p className="font-semibold text-gray-800">{t.reason}</p>
                    <p className="text-gray-500">
                      {new Date(t.startAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} →{' '}
                      {new Date(t.endAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label={`Remove leave block ${t.reason}`}
                    onClick={() => handleDeleteTimeOff(t)}
                    className="text-red-600 hover:text-red-800 p-1"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
              {mentorData.timeOffs.length === 0 && (
                <p className="text-xs text-gray-500">No upcoming time-off blocks scheduled.</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: STUDENT MESSAGES */}
      {activeTab === 'messages' && (
        <div className="space-y-4">
          {threads.length === 0 ? (
            <div className="bg-white rounded-xl border border-gray-200 p-8 text-center text-sm text-gray-500">
              No student message threads yet.
            </div>
          ) : (
            threads.map((thread) => {
              const sending = replyingThreadId === thread.id;
              return (
                <div key={thread.id} className="bg-white rounded-xl border border-gray-200 p-5 space-y-3 shadow-sm">
                  <div className="flex items-center justify-between border-b border-gray-100 pb-3">
                    <div>
                      <h3 className="font-semibold text-gray-900">{thread.subject}</h3>
                      <p className="text-xs text-gray-500">
                        {thread.student?.name} ({thread.student?.email})
                      </p>
                    </div>
                    <span className="text-xs text-gray-400">
                      {new Date(thread.lastMessageAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                    </span>
                  </div>

                  <div className="space-y-2 max-h-60 overflow-y-auto">
                    {(thread.messages || []).map((m) => {
                      const isMentor =
                        m.senderRole === 'mentor' ||
                        (!m.senderRole && m.senderId && thread.studentId && m.senderId !== thread.studentId);
                      return (
                        <div
                          key={m.id}
                          className={`p-3 rounded-lg text-xs ${
                            isMentor ? 'bg-amber-50 border border-amber-200 ml-8' : 'bg-gray-50 mr-8'
                          }`}
                        >
                          <span className="font-bold uppercase text-[10px] text-gray-500 block mb-0.5">
                            {isMentor ? 'Mentor (You)' : thread.student?.name || 'Student'}
                          </span>
                          <p className="text-gray-800 whitespace-pre-wrap">{m.body}</p>
                        </div>
                      );
                    })}
                  </div>

                  <div className="flex gap-2 pt-2">
                    <input
                      type="text"
                      value={replyDrafts[thread.id] || ''}
                      disabled={sending}
                      onChange={(e) => setReplyDrafts((prev) => ({ ...prev, [thread.id]: e.target.value }))}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          handleReplyThread(thread.id);
                        }
                      }}
                      placeholder="Reply to student (Enter to send, triggers in-app notification)..."
                      className="flex-1 px-3 py-2 border border-gray-200 rounded-lg text-sm"
                    />
                    <button
                      type="button"
                      disabled={sending || !(replyDrafts[thread.id] || '').trim()}
                      onClick={() => handleReplyThread(thread.id)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-gray-900 text-white text-sm font-medium disabled:opacity-50"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>{sending ? 'Sending...' : 'Send Reply'}</span>
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* TAB 4: REVIEWS MODERATION */}
      {activeTab === 'reviews' && (
        <div className="bg-white rounded-xl border border-gray-200 p-6 space-y-4 shadow-sm">
          <h2 className="text-lg font-semibold text-gray-900">Mentee Session Reviews</h2>
          {reviews.length === 0 ? (
            <p className="text-sm text-gray-500">No session reviews submitted yet.</p>
          ) : (
            <div className="space-y-3">
              {reviews.map((r) => (
                <div key={r.id} className="p-4 rounded-xl border border-gray-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-amber-600 font-bold">{'★'.repeat(Math.max(0, Math.min(5, Number(r.rating) || 0)))}</span>
                      <span className="text-sm font-semibold text-gray-900">{r.student?.name}</span>
                      <span className="text-xs text-gray-500">({r.student?.email})</span>
                    </div>
                    <p className="text-xs text-gray-700">{r.comment || 'No written comment'}</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {r.isApproved ? (
                      <button
                        type="button"
                        onClick={() => handleModerateReview(r, false)}
                        className="px-3 py-1.5 rounded-lg border border-gray-200 text-xs font-semibold text-gray-700"
                      >
                        Hide
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleModerateReview(r, true)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Approve &amp; Publish</span>
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 5: REFUNDS & PAYMENT ORDER LEDGER */}
      {activeTab === 'refunds' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white rounded-xl border border-gray-200 p-6 space-y-4 shadow-sm">
              <div>
                <h2 className="text-lg font-semibold text-gray-900">Issue Live Cashfree Refund</h2>
                <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2.5 mt-2">
                  Warning: Submitting this form initiates a <strong>live Cashfree PG refund</strong> and records an idempotent ledger entry in Neon PostgreSQL.
                </p>
              </div>
              {isSuperadmin ? (
                <form onSubmit={handleIssueRefund} className="space-y-3">
                  <input
                    type="text"
                    required
                    placeholder="PaymentOrder UUID"
                    value={refundForm.paymentOrderId}
                    onChange={(e) => setRefundForm((p) => ({ ...p, paymentOrderId: e.target.value }))}
                    className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm font-mono"
                  />
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    placeholder="Refund Amount (INR)"
                    value={refundForm.amount}
                    onChange={(e) => setRefundForm((p) => ({ ...p, amount: e.target.value }))}
                    className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm"
                  />
                  <input
                    type="text"
                    required
                    placeholder="Reason for refund"
                    value={refundForm.reason}
                    onChange={(e) => setRefundForm((p) => ({ ...p, reason: e.target.value }))}
                    className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm"
                  />
                  <button
                    type="submit"
                    disabled={issuingRefund}
                    className="px-4 py-2 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-sm font-semibold disabled:opacity-50"
                  >
                    {issuingRefund ? 'Issuing Live Refund...' : 'Issue Live Cashfree Refund'}
                  </button>
                </form>
              ) : (
                <p className="text-sm text-gray-600 bg-gray-50 border border-gray-200 rounded-lg p-4">
                  Only <strong>superadmin</strong> accounts can initiate live Cashfree refunds.
                </p>
              )}
            </div>

            <div className="bg-white rounded-xl border border-gray-200 p-6 space-y-3 shadow-sm">
              <h2 className="text-lg font-semibold text-gray-900">Recent PaymentOrders</h2>
              <div className="space-y-2.5 max-h-80 overflow-y-auto text-xs">
                {systemStatus.paymentOrders.map((po) => (
                  <div key={po.id} className="p-3 rounded-lg border border-gray-200 space-y-1">
                    <div className="flex justify-between font-semibold gap-2">
                      <span className="font-mono break-all">{po.id}</span>
                      <span className="shrink-0">₹{po.expectedAmount} • {po.status}</span>
                    </div>
                    <p className="text-gray-500">
                      {po.purpose} • Events: {(po.events || []).map((ev) => ev.toStatus).join(' → ') || '—'}
                    </p>
                  </div>
                ))}
                {systemStatus.paymentOrders.length === 0 && (
                  <p className="text-gray-500">No Neon PaymentOrder records yet.</p>
                )}
              </div>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-gray-200 p-6 space-y-3 shadow-sm">
            <h2 className="text-lg font-semibold text-gray-900">Issued Refunds Ledger</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-gray-200 text-gray-500 uppercase">
                    <th className="py-2 pr-4">Refund ID / Cashfree Ref</th>
                    <th className="py-2 pr-4">PaymentOrder ID</th>
                    <th className="py-2 pr-4">Amount</th>
                    <th className="py-2 pr-4">Status</th>
                    <th className="py-2 pr-4">Reason</th>
                    <th className="py-2 pr-4">Date (IST)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {systemStatus.refunds.map((rf) => (
                    <tr key={rf.id}>
                      <td className="py-2.5 pr-4 font-mono text-gray-800">{rf.cashfreeRefundId || rf.id}</td>
                      <td className="py-2.5 pr-4 font-mono text-gray-600">{rf.paymentOrderId}</td>
                      <td className="py-2.5 pr-4 font-semibold text-gray-900">₹{rf.amount}</td>
                      <td className="py-2.5 pr-4">
                        <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 font-semibold">
                          {rf.status}
                        </span>
                      </td>
                      <td className="py-2.5 pr-4 text-gray-700">{rf.reason || '—'}</td>
                      <td className="py-2.5 pr-4 text-gray-500 whitespace-nowrap">
                        {rf.createdAt ? new Date(rf.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : '—'}
                      </td>
                    </tr>
                  ))}
                  {systemStatus.refunds.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-gray-500">
                        No refunds issued yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
