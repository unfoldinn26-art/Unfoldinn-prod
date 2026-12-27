export const API_URL =
  typeof window !== 'undefined'
    ? '/api/proxy'
    : (process.env.BACKEND_API_URL || process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000/api');

const DEFAULT_TIMEOUT_MS = 25000;

const NO_REDIRECT_ON_401_PREFIXES = [
  '/admin/login',
  '/admin/change-password'
];

// Authenticated fetch with timeout, resilient JSON parsing & cold-start retry on GET
export async function adminFetch(endpoint, options = {}, _retryCount = 0) {
  const method = (options.method || 'GET').toUpperCase();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);

  let res;
  try {
    res = await fetch(`${API_URL}${endpoint}`, {
      ...options,
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        'x-unfoldinn-portal': 'admin',
        ...options.headers,
      },
      signal: options.signal || controller.signal
    });
  } catch (networkErr) {
    clearTimeout(timer);
    if (_retryCount < 1 && method === 'GET') {
      await new Promise((r) => setTimeout(r, 1200));
      return adminFetch(endpoint, options, _retryCount + 1);
    }
    throw new Error(
      networkErr?.name === 'AbortError'
        ? 'Admin API request timed out. Please try again.'
        : 'Network error while connecting to Admin API.'
    );
  } finally {
    clearTimeout(timer);
  }

  if ([502, 503, 504].includes(res.status) && _retryCount < 1 && method === 'GET') {
    await new Promise((r) => setTimeout(r, 1200));
    return adminFetch(endpoint, options, _retryCount + 1);
  }

  const data = await res.json().catch(() => ({}));
  const skipAuthRedirect = NO_REDIRECT_ON_401_PREFIXES.some((p) => endpoint.startsWith(p));
  if ((res.status === 401 || res.status === 423) && !skipAuthRedirect) {
    if (typeof window !== 'undefined' && window.location.pathname !== '/admin/login') {
      window.location.href = '/admin/login';
    }
  }
  if (!res.ok) {
    const firstValidationMsg = Array.isArray(data?.errors) ? data.errors[0]?.msg : null;
    const err = new Error(data.error || firstValidationMsg || data.message || 'Request failed');
    err.statusCode = res.status;
    err.code = data.code || null;
    err.retryAfterSeconds = data.retryAfterSeconds || null;
    throw err;
  }
  return data;
}

function withQuery(base, params = '') {
  if (!params) return base;
  const clean = String(params).replace(/^[?&]+/, '');
  return clean ? `${base}${base.includes('?') ? '&' : '?'}${clean}` : base;
}

export async function fetchAdminPaginated(endpoint, { page = 1, limit = 50, query = '' } = {}) {
  const sp = new URLSearchParams(String(query || '').replace(/^\?/, ''));
  if (!sp.has('page')) sp.set('page', String(page));
  if (!sp.has('limit')) sp.set('limit', String(limit));
  const res = await adminFetch(`${endpoint}${endpoint.includes('?') ? '&' : '?'}${sp.toString()}`);
  const items = Array.isArray(res) ? res : (res.data || []);
  return {
    data: items,
    total: typeof res.total === 'number' ? res.total : items.length,
    page: typeof res.page === 'number' ? res.page : page,
    limit: typeof res.limit === 'number' ? res.limit : limit,
    pages: typeof res.pages === 'number' ? res.pages : Math.max(1, Math.ceil((typeof res.total === 'number' ? res.total : items.length) / limit))
  };
}

// Auth
export const loginAdmin = (email, password, extra = {}) =>
  adminFetch('/admin/login', { method: 'POST', body: JSON.stringify({ email, password, ...extra }) });
export const verifyAdminOtp = (email, otp) =>
  adminFetch('/admin/login/verify-otp', { method: 'POST', body: JSON.stringify({ email, otp }) });
export const resendAdminOtp = (email) =>
  adminFetch('/admin/login/resend-otp', { method: 'POST', body: JSON.stringify({ email }) });
export const logoutAdmin = () => adminFetch('/admin/logout', { method: 'POST' });
export const getMe = () => adminFetch('/admin/me');
export const getDashboard = () => adminFetch('/admin/dashboard');
export const changePassword = (data) =>
  adminFetch('/admin/change-password', { method: 'PUT', body: JSON.stringify(data) });

// Bookings
export const getBookings = async (params = '') => {
  const res = await adminFetch(withQuery('/bookings', params));
  return Array.isArray(res) ? res : (res.data || res.bookings || []);
};
export const getBookingsPaginated = (opts) => fetchAdminPaginated('/bookings', opts);
export const createBooking = (data) =>
  adminFetch('/bookings', { method: 'POST', body: JSON.stringify(data) });
export const updateBooking = (id, data) =>
  adminFetch(`/bookings/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(data) });

// Subscriptions (Admin)
export const updateAdminSubscriptionPlan = (id, data) =>
  adminFetch(`/subscriptions/plans/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(data) });

// Contacts
export const getContacts = async (params = '') => {
  const res = await adminFetch(withQuery('/contact', params));
  return Array.isArray(res) ? res : (res.data || res.contacts || []);
};
export const getContactsPaginated = (opts) => fetchAdminPaginated('/contact', opts);
export const updateContact = (id, data) =>
  adminFetch(`/contact/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(data) });

// Institutions
export const getInstitutions = async (params = '') => {
  const res = await adminFetch(withQuery('/institutions', params));
  return Array.isArray(res) ? res : (res.data || res.enquiries || []);
};
export const getInstitutionsPaginated = (opts) => fetchAdminPaginated('/institutions', opts);
export const updateInstitution = (id, data) =>
  adminFetch(`/institutions/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(data) });

// Opportunities (admin ALWAYS fetches all=true so drafts stay visible)
export const getOpportunities = async (params = '') => {
  const res = await adminFetch(withQuery('/opportunities?all=true', params));
  return Array.isArray(res) ? res : (res.data || res.opportunities || []);
};
export const getOpportunityById = async (id) => {
  const res = await adminFetch(`/opportunities/${encodeURIComponent(id)}`);
  return res.data || res;
};
export const createOpportunity = (data) =>
  adminFetch('/opportunities', { method: 'POST', body: JSON.stringify(data) });
export const updateOpportunity = (id, data) =>
  adminFetch(`/opportunities/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(data) });
export const deleteOpportunity = (id) =>
  adminFetch(`/opportunities/${encodeURIComponent(id)}`, { method: 'DELETE' });

// Resources (admin ALWAYS fetches all=true so unpublished drafts stay visible)
export const getResources = async (params = '') => {
  const res = await adminFetch(withQuery('/resources?all=true', params));
  return Array.isArray(res) ? res : (res.data || res.resources || []);
};
export const getResourceById = async (id) => {
  const res = await adminFetch(`/resources/id/${encodeURIComponent(id)}`);
  return res.data || res;
};
export const createResource = (data) =>
  adminFetch('/resources', { method: 'POST', body: JSON.stringify(data) });
export const updateResource = (id, data) =>
  adminFetch(`/resources/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(data) });
export const deleteResource = (id) =>
  adminFetch(`/resources/${encodeURIComponent(id)}`, { method: 'DELETE' });
export const uploadAdminMedia = (data) =>
  adminFetch('/admin/media', { method: 'POST', body: JSON.stringify(data) });

// Testimonials (admin ALWAYS passes all=true so pending items & full fields are returned)
export const getTestimonials = async (params = '') => {
  const res = await adminFetch(withQuery('/testimonials?all=true', params));
  return Array.isArray(res) ? res : (res.data || res.testimonials || []);
};
export const getTestimonialsPaginated = (opts) => fetchAdminPaginated('/testimonials?all=true', opts);
export const createTestimonial = (data) =>
  adminFetch('/testimonials', { method: 'POST', body: JSON.stringify(data) });
export const updateTestimonial = (id, data) =>
  adminFetch(`/testimonials/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(data) });
export const deleteTestimonial = (id) =>
  adminFetch(`/testimonials/${encodeURIComponent(id)}`, { method: 'DELETE' });

// Newsletter
export const getNewsletters = async (params = '') => {
  const res = await adminFetch(withQuery('/newsletter', params));
  return Array.isArray(res) ? res : (res.data || res.subscribers || []);
};
export const getNewslettersPaginated = (opts) => fetchAdminPaginated('/newsletter', opts);
export const updateNewsletterSubscriber = (id, data) =>
  adminFetch(`/newsletter/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(data) });
export const deleteNewsletterSubscriber = (id) =>
  adminFetch(`/newsletter/admin/${encodeURIComponent(id)}`, { method: 'DELETE' });

// Website Support & Issue Tickets
export const getSupportTickets = async (params = '') => {
  const res = await adminFetch(withQuery('/support', params));
  return Array.isArray(res) ? res : (res.data || res.tickets || []);
};
export const getSupportTicketsPaginated = (opts) => fetchAdminPaginated('/support', opts);
export const updateSupportTicket = (id, data) =>
  adminFetch(`/support/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(data) });
export const deleteSupportTicket = (id) =>
  adminFetch(`/support/${encodeURIComponent(id)}`, { method: 'DELETE' });

// Payments & Fees (Cashfree PG)
export const getAdminPaymentSettings = () => adminFetch('/payment/admin/settings');
export const updateAdminPaymentSettings = (data) =>
  adminFetch('/payment/admin/settings', { method: 'PUT', body: JSON.stringify(data) });
export const createAdminCoupon = (data) =>
  adminFetch('/payment/admin/coupons', { method: 'POST', body: JSON.stringify(data) });
export const updateAdminCoupon = (id, data) =>
  adminFetch(`/payment/admin/coupons/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(data) });
export const deleteAdminCoupon = (id) =>
  adminFetch(`/payment/admin/coupons/${encodeURIComponent(id)}`, { method: 'DELETE' });

// Google Calendar & Meet Integration + Session Summaries & Continuity (Admin)
export const getGoogleIntegrationStatus = () => adminFetch('/admin/google/status');
export const getGoogleConnectUrl = (redirectUri = '') =>
  adminFetch(`/admin/google/connect-url${redirectUri ? `?redirectUri=${encodeURIComponent(redirectUri)}` : ''}`);
export const disconnectGoogleIntegration = () =>
  adminFetch('/admin/google/disconnect', { method: 'POST' });

export const generateBookingMeetLink = (bookingId) =>
  adminFetch(`/admin/bookings/${encodeURIComponent(bookingId)}/generate-meet`, { method: 'POST' });

export const getBookingContinuityBrief = (bookingId) =>
  adminFetch(`/admin/bookings/${encodeURIComponent(bookingId)}/continuity`);

export const generateBookingSessionSummary = (bookingId, payload = {}) =>
  adminFetch(`/admin/bookings/${encodeURIComponent(bookingId)}/summary/generate`, {
    method: 'POST',
    body: JSON.stringify(payload)
  });

export const updateBookingSessionSummary = (bookingId, payload = {}) =>
  adminFetch(`/admin/bookings/${encodeURIComponent(bookingId)}/summary`, {
    method: 'PUT',
    body: JSON.stringify(payload)
  });

// Platform Operations: Messaging, Reviews, Mentor Availability, Refunds, Audit Logs & DR Backups
export const getAdminThreads = () => adminFetch('/platform/admin/threads');
export const replyToAdminThread = (threadId, body) =>
  adminFetch(`/platform/admin/threads/${encodeURIComponent(threadId)}/messages`, {
    method: 'POST',
    body: JSON.stringify({ body })
  });

export const getAdminReviews = () => adminFetch('/platform/admin/reviews');
export const moderateAdminReview = (id, data) =>
  adminFetch(`/platform/admin/reviews/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(data)
  });

export const getMentorAvailabilityAdmin = () => adminFetch('/platform/mentor/availability');
export const updateMentorAvailabilityAdmin = (data) =>
  adminFetch('/platform/admin/mentor/availability', {
    method: 'PUT',
    body: JSON.stringify(data)
  });
export const addMentorTimeOffAdmin = (data) =>
  adminFetch('/platform/admin/mentor/time-off', {
    method: 'POST',
    body: JSON.stringify(data)
  });
export const deleteMentorTimeOffAdmin = (id) =>
  adminFetch(`/platform/admin/mentor/time-off/${encodeURIComponent(id)}`, { method: 'DELETE' });

export const getAdminSystemStatus = () => adminFetch('/platform/admin/system-status');
export const triggerAdminDrBackup = () =>
  adminFetch('/platform/admin/backups/run', { method: 'POST' });
export const createAdminRefund = (data) =>
  adminFetch('/platform/admin/refunds', {
    method: 'POST',
    body: JSON.stringify(data)
  });
