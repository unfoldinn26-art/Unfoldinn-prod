'use client';

import { useState } from 'react';
import Link from 'next/link';
import {
  MessageSquare,
  Bell,
  Star,
  Send,
  CheckCheck,
  CheckCircle2,
  ArrowUpRight
} from 'lucide-react';
import {
  startMessageThread,
  sendMessageInThread,
  markNotificationRead,
  markAllNotificationsRead,
  submitSessionReview
} from '../../lib/api';
import { isSafeActionUrl } from '../../lib/safeUrl';
import { formatIstDateTime } from '../../lib/istDate';

export function MenteeMessagesPanel({ threads = [], onThreadsChange, onRefresh }) {
  const [selectedThreadId, setSelectedThreadId] = useState(threads[0]?.id || null);
  const [subject, setSubject] = useState('');
  const [newMessage, setNewMessage] = useState('');
  const [replyText, setReplyText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  const activeThread = threads.find((t) => t.id === selectedThreadId) || threads[0] || null;

  const handleStartThread = async (e) => {
    e.preventDefault();
    if (!newMessage.trim()) return;
    setSending(true);
    setError('');
    try {
      const res = await startMessageThread({
        subject: subject.trim() || 'Mentoring Question for Deepak Sir',
        message: newMessage.trim()
      });
      setNewMessage('');
      setSubject('');
      if (res?.data?.id) setSelectedThreadId(res.data.id);
      if (res?.data && onThreadsChange) {
        onThreadsChange((prev) => [res.data, ...prev]);
      } else {
        await onRefresh?.();
      }
    } catch (err) {
      setError(err.message || 'Could not send message.');
    } finally {
      setSending(false);
    }
  };

  const handleSendReply = async (e) => {
    e.preventDefault();
    if (!activeThread || !replyText.trim()) return;
    const draft = replyText.trim();
    const prevThreads = threads;
    const tempId = `temp-msg-${Date.now()}`;
    const optimisticMsg = {
      id: tempId,
      senderType: 'mentee',
      body: draft,
      createdAt: new Date().toISOString()
    };

    setSending(true);
    setError('');
    setReplyText('');

    if (onThreadsChange) {
      onThreadsChange((prev) =>
        prev.map((t) =>
          t.id === activeThread.id
            ? {
                ...t,
                messages: [...(t.messages || []), optimisticMsg],
                updatedAt: optimisticMsg.createdAt
              }
            : t
        )
      );
    }

    try {
      const res = await sendMessageInThread(activeThread.id, draft);
      if (onThreadsChange && res?.data) {
        onThreadsChange((prev) =>
          prev.map((t) =>
            t.id === activeThread.id
              ? {
                  ...t,
                  messages: (t.messages || []).map((m) => (m.id === tempId ? res.data : m))
                }
              : t
          )
        );
      } else if (!onThreadsChange) {
        await onRefresh?.();
      }
    } catch (err) {
      if (onThreadsChange) onThreadsChange(prevThreads);
      setReplyText(draft);
      setError(err.message || 'Could not send reply.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-6">
      {error && (
        <div role="alert" className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-medium">
          {error}
        </div>
      )}

      {threads.length === 0 ? (
        <form onSubmit={handleStartThread} className="card-editorial bg-white p-6 md:p-8 space-y-4 max-w-2xl">
          <div className="flex items-center gap-2 text-signal-deep text-xs font-mono uppercase tracking-widest">
            <MessageSquare className="w-4 h-4" />
            <span>Direct Mentor Conversation</span>
          </div>
          <h3 className="font-serif text-2xl text-ink">Message Deepak Sir</h3>
          <p className="text-xs text-charcoal leading-relaxed">
            Have a quick follow-up question on your 7-Day Next Step or upcoming session? Send a private message here.
          </p>
          <input
            type="text"
            aria-label="Conversation topic"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="Topic (e.g., Follow-up on Internship Shortlist)"
            className="field text-sm"
          />
          <textarea
            rows={4}
            required
            aria-label="Message"
            value={newMessage}
            onChange={(e) => setNewMessage(e.target.value)}
            placeholder="Write your message..."
            className="field text-sm"
          />
          <button type="submit" disabled={sending} className="btn-editorial text-xs py-2.5 px-5">
            <Send className="w-3.5 h-3.5" />
            <span>{sending ? 'Sending...' : 'Send Message'}</span>
          </button>
        </form>
      ) : (
        <div className="card-editorial bg-white p-6 md:p-8 space-y-5">
          {threads.length > 1 && (
            <div className="flex gap-2 overflow-x-auto pb-1">
              {threads.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSelectedThreadId(t.id)}
                  className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
                    activeThread?.id === t.id
                      ? 'bg-ink text-paper border-ink'
                      : 'bg-paper text-ink-2 border-line hover:bg-paper-2'
                  }`}
                >
                  {t.subject || 'Mentoring Thread'}
                </button>
              ))}
            </div>
          )}

          <div className="flex items-center justify-between border-b border-stone/40 pb-4">
            <div>
              <span className="font-mono text-[10px] uppercase tracking-widest text-signal-deep block">
                Private Mentoring Thread
              </span>
              <h3 className="font-serif text-xl text-ink mt-0.5">{activeThread?.subject}</h3>
            </div>
            <span className="text-xs text-charcoal">
              With {activeThread?.mentorProfile?.displayName || 'Mr. Deepak Sogani'}
            </span>
          </div>

          <div className="space-y-3 max-h-[380px] overflow-y-auto pr-1">
            {(activeThread?.messages || []).map((m) => {
              const isStudent = m.senderRole
                ? m.senderRole === 'student'
                : String(m.senderId) === String(activeThread?.studentId);
              return (
                <div
                  key={m.id}
                  className={`p-3.5 rounded-2xl text-sm max-w-[85%] ${
                    isStudent
                      ? 'ml-auto bg-ink text-paper'
                      : 'mr-auto bg-paper-2 border border-stone/40 text-ink'
                  }`}
                >
                  <div className="text-[10px] font-mono uppercase tracking-wider opacity-70 mb-1">
                    {isStudent ? 'You' : 'Deepak Sir'} • {formatIstDateTime(m.createdAt)} IST
                  </div>
                  <p className="whitespace-pre-wrap leading-relaxed">{m.body}</p>
                </div>
              );
            })}
          </div>

          <form onSubmit={handleSendReply} className="flex gap-2 pt-2 border-t border-stone/40">
            <input
              type="text"
              aria-label="Write a reply"
              value={replyText}
              onChange={(e) => setReplyText(e.target.value)}
              placeholder="Write a reply..."
              className="field text-sm flex-1"
            />
            <button
              type="submit"
              disabled={sending || !replyText.trim()}
              className="btn-editorial text-xs py-2.5 px-5 shrink-0 disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{sending ? 'Sending...' : 'Send'}</span>
            </button>
          </form>
        </div>
      )}
    </div>
  );
}

export function MenteeNotificationsPanel({ notifications = [], onNotificationsChange, onRefresh }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handleMarkRead = async (id) => {
    const prevNotifications = notifications;
    setError('');
    if (onNotificationsChange) {
      onNotificationsChange((list) =>
        list.map((n) => (n.id === id ? { ...n, isRead: true } : n))
      );
    } else {
      setBusy(true);
    }
    try {
      await markNotificationRead(id);
      if (!onNotificationsChange) {
        await onRefresh?.();
      }
    } catch (err) {
      if (onNotificationsChange) onNotificationsChange(prevNotifications);
      setError(err.message || 'Could not update notification.');
    } finally {
      setBusy(false);
    }
  };

  const handleMarkAll = async () => {
    const prevNotifications = notifications;
    setError('');
    if (onNotificationsChange) {
      onNotificationsChange((list) => list.map((n) => ({ ...n, isRead: true })));
    } else {
      setBusy(true);
    }
    try {
      await markAllNotificationsRead();
      if (!onNotificationsChange) {
        await onRefresh?.();
      }
    } catch (err) {
      if (onNotificationsChange) onNotificationsChange(prevNotifications);
      setError(err.message || 'Could not mark notifications as read.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card-editorial bg-white p-6 md:p-8 space-y-5">
      <div className="flex items-center justify-between border-b border-stone/40 pb-4">
        <div className="flex items-center gap-2">
          <Bell className="w-4 h-4 text-signal-deep" />
          <h3 className="font-serif text-xl text-ink">Notifications</h3>
        </div>
        {notifications.some((n) => !n.isRead && !n.readAt) && (
          <button
            type="button"
            disabled={busy}
            onClick={handleMarkAll}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-signal-deep hover:underline disabled:opacity-50"
          >
            <CheckCheck className="w-3.5 h-3.5" />
            <span>Mark all read</span>
          </button>
        )}
      </div>

      {error && (
        <div role="alert" className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-medium">
          {error}
        </div>
      )}

      {notifications.length === 0 ? (
        <p className="text-sm text-charcoal py-6 text-center">
          No notifications yet. Mentor replies, session updates, and reminders will appear here.
        </p>
      ) : (
        <div className="space-y-3">
          {notifications.map((n) => {
            const read = Boolean(n.isRead || n.readAt);
            const hasSafeAction = n.actionUrl && isSafeActionUrl(n.actionUrl);
            return (
              <div
                key={n.id}
                className={`p-4 rounded-xl border flex items-start justify-between gap-4 ${
                  read ? 'bg-paper border-stone/40 opacity-80' : 'bg-warm/50 border-terracotta/40'
                }`}
              >
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-ink">{n.title}</p>
                  <p className="text-xs text-charcoal">{n.body}</p>
                  <div className="flex items-center gap-3 pt-0.5">
                    <span className="text-[10px] font-mono text-muted">
                      {formatIstDateTime(n.createdAt)} IST
                    </span>
                    {hasSafeAction && (
                      <Link
                        href={n.actionUrl}
                        className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-signal-deep hover:underline"
                      >
                        View <ArrowUpRight className="w-3 h-3" />
                      </Link>
                    )}
                  </div>
                </div>
                {!read && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleMarkRead(n.id)}
                    className="text-xs font-semibold text-signal-deep hover:underline shrink-0 disabled:opacity-50"
                  >
                    Mark read
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function MenteeReviewPanel({ myReviews = [], sessions = [], onReviewsChange, onRefresh }) {
  const completedSessions = sessions.filter((s) => s.status === 'completed');
  const [selectedBookingId, setSelectedBookingId] = useState(completedSessions[0]?._id || completedSessions[0]?.id || '');
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [isPublic, setIsPublic] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [savedMsg, setSavedMsg] = useState('');
  const [error, setError] = useState('');

  const effectiveBookingId =
    selectedBookingId && completedSessions.some((s) => (s._id || s.id) === selectedBookingId)
      ? selectedBookingId
      : completedSessions[0]?._id || completedSessions[0]?.id || '';

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!effectiveBookingId) {
      setError('Complete a mentoring session before submitting a review.');
      return;
    }
    const prevReviews = myReviews;
    const draftComment = comment;
    const tempId = `temp-review-${Date.now()}`;
    const optimisticReview = {
      id: tempId,
      bookingId: effectiveBookingId,
      rating,
      comment: draftComment,
      isPublic,
      createdAt: new Date().toISOString()
    };

    setSubmitting(true);
    setError('');
    setSavedMsg('Review submitted!');
    setComment('');

    if (onReviewsChange) {
      onReviewsChange((prev) => [optimisticReview, ...prev.filter((r) => r.bookingId !== effectiveBookingId)]);
    }

    try {
      const res = await submitSessionReview({
        bookingId: effectiveBookingId,
        rating,
        comment: draftComment,
        isPublic
      });
      if (res?.message) setSavedMsg(res.message);
      if (onReviewsChange && res?.data) {
        onReviewsChange((prev) => prev.map((r) => (r.id === tempId ? res.data : r)));
      } else if (!onReviewsChange) {
        await onRefresh?.();
      }
    } catch (err) {
      if (onReviewsChange) onReviewsChange(prevReviews);
      setComment(draftComment);
      setSavedMsg('');
      setError(err.message || 'Could not submit review.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <form onSubmit={handleSubmit} className="card-editorial bg-white p-6 md:p-8 space-y-4">
        <div className="flex items-center gap-2 text-signal-deep text-xs font-mono uppercase tracking-widest">
          <Star className="w-4 h-4" />
          <span>Share Your Mentoring Experience</span>
        </div>
        <h3 className="font-serif text-2xl text-ink">Rate Your Session</h3>
        {error && (
          <div role="alert" className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs">
            {error}
          </div>
        )}
        {savedMsg && (
          <div role="status" className="p-3 rounded-xl bg-sprout/15 border border-sprout/40 text-ink text-xs flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-sprout" />
            <span>{savedMsg}</span>
          </div>
        )}

        {completedSessions.length === 0 ? (
          <p className="text-sm text-charcoal py-4 leading-relaxed">
            Reviews open automatically once you complete your first mentoring session with Deepak Sir.
          </p>
        ) : (
          <>
            <div>
              <label htmlFor="review-session-select" className="block text-xs font-mono uppercase tracking-wider text-charcoal mb-1.5">
                Select Completed Session
              </label>
              <select
                id="review-session-select"
                value={effectiveBookingId}
                onChange={(e) => setSelectedBookingId(e.target.value)}
                className="field text-sm"
              >
                {completedSessions.map((s, idx) => {
                  const sid = s._id || s.id;
                  return (
                    <option key={sid} value={sid}>
                      Session #{s.sessionNumber || completedSessions.length - idx} — {(s.topic || 'Mentoring Session').slice(0, 50)}
                    </option>
                  );
                })}
              </select>
            </div>

            <div>
              <label className="block text-xs font-mono uppercase tracking-wider text-charcoal mb-2">
                Rating (1 to 5 Stars)
              </label>
              <div className="flex items-center gap-2">
                {[1, 2, 3, 4, 5].map((num) => (
                  <button
                    key={num}
                    type="button"
                    aria-pressed={rating >= num}
                    onClick={() => setRating(num)}
                    className={`px-3 py-2 rounded-lg border text-sm font-semibold transition-all ${
                      rating >= num
                        ? 'bg-amber-400/20 border-amber-500 text-amber-800'
                        : 'bg-paper border-stone/40 text-charcoal/60'
                    }`}
                  >
                    ★ {num}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label htmlFor="review-comment" className="block text-xs font-mono uppercase tracking-wider text-charcoal mb-1.5">
                Your Reflection / Feedback
              </label>
              <textarea
                id="review-comment"
                rows={4}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder="How did the conversation help you gain clarity?"
                className="field text-sm"
              />
            </div>

            <label className="flex items-center gap-2 text-xs text-charcoal cursor-pointer">
              <input
                type="checkbox"
                checked={isPublic}
                onChange={(e) => setIsPublic(e.target.checked)}
                className="rounded border-stone"
              />
              <span>Allow Unfoldinn to display this review anonymously/publicly after moderation</span>
            </label>

            <button type="submit" disabled={submitting} className="btn-editorial text-xs py-2.5 px-5">
              <span>{submitting ? 'Submitting...' : 'Submit Review'}</span>
            </button>
          </>
        )}
      </form>

      <div className="card-editorial bg-white p-6 md:p-8 space-y-4">
        <h3 className="font-serif text-xl text-ink">Your Submitted Reviews</h3>
        {myReviews.length === 0 ? (
          <p className="text-sm text-charcoal">You haven&apos;t submitted a session review yet.</p>
        ) : (
          <div className="space-y-3">
            {myReviews.map((r) => (
              <div key={r.id || r._id} className="p-4 rounded-xl border border-stone/40 bg-paper/50 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-amber-700 font-semibold text-sm">{'★'.repeat(r.rating || 5)}</span>
                  <span className="text-[11px] font-mono text-muted">
                    {r.isApproved ? 'Published' : 'Pending review'}
                  </span>
                </div>
                {r.comment && <p className="text-xs text-charcoal leading-relaxed">{r.comment}</p>}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
