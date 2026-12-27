'use client';

export default function StatusBadge({ status }) {
  if (status === null || status === undefined || status === '') return null;

  const raw = String(status);
  const val = raw.toLowerCase().trim();
  const label = raw.replace(/[-_]/g, ' ');

  const getStatusStyles = (s) => {
    switch (s) {
      case 'completed':
      case 'replied':
      case 'resolved':
      case 'active':
      case 'approved':
      case 'published':
      case 'paid':
      case 'done':
        return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30 font-semibold';
      case 'pending':
      case 'in_progress':
      case 'in-progress':
      case 'investigating':
      case 'credit_redeemed':
        return 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30 font-semibold';
      case 'featured':
      case 'scheduled':
        return 'bg-[#FFF6E9] text-[#D97724] border-[#FBD8AF] dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30 font-bold';
      case 'confirmed':
      case 'contacted':
      case 'open':
        return 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-500/30 font-semibold';
      case 'new':
        return 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/30 font-semibold';
      case 'cancelled':
      case 'failed':
      case 'refunded':
        return 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30 font-medium';
      case 'free':
      case 'not_required':
      case 'not-required':
        return 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700 font-medium';
      case 'read':
      case 'closed':
      case 'archived':
      case 'draft':
      default:
        return 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700 font-medium';
    }
  };

  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs border tracking-tight capitalize whitespace-nowrap ${getStatusStyles(val)}`}>
      {label}
    </span>
  );
}
