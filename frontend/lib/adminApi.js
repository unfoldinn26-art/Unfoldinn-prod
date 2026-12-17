export const API_URL =
  typeof window !== 'undefined'
    ? '/api/proxy'
    : (process.env.BACKEND_API_URL || process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000/api');

// Token management
export function getToken() { return typeof window !== 'undefined' ? localStorage.getItem('admin_token') : null; }
export function setToken(token) { localStorage.setItem('admin_token', token); }
export function removeToken() { localStorage.removeItem('admin_token'); }
export function isAuthenticated() { return !!getToken(); }

// Authenticated fetch with resilient JSON parsing & cold-start retry on GET
export async function adminFetch(endpoint, options = {}, _retryCount = 0) {
  const token = getToken();
  const method = (options.method || 'GET').toUpperCase();

  let res;
  try {
    res = await fetch(`${API_URL}${endpoint}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...options.headers,
      },
    });
  } catch (networkErr) {
    if (_retryCount < 1 && method === 'GET') {
      await new Promise((r) => setTimeout(r, 1200));
      return adminFetch(endpoint, options, _retryCount + 1);
    }
    throw new Error('Network error while connecting to Admin API.');
  }

  if ([502, 503, 504].includes(res.status) && _retryCount < 1 && method === 'GET') {
    await new Promise((r) => setTimeout(r, 1200));
    return adminFetch(endpoint, options, _retryCount + 1);
  }

  const data = await res.json().catch(() => ({}));
  if ((res.status === 401 || res.status === 423) && !endpoint.startsWith('/admin/login')) {
    removeToken();
    if (typeof window !== 'undefined') window.location.href = '/admin/login';
  }
  if (!res.ok) throw new Error(data.error || data.message || 'Request failed');
  return data;
}

// Auth
export const loginAdmin = (email, password, extra = {}) => adminFetch('/admin/login', { method: 'POST', body: JSON.stringify({ email, password, ...extra }) });
export const verifyAdminOtp = (email, otp) => adminFetch('/admin/login/verify-otp', { method: 'POST', body: JSON.stringify({ email, otp }) });
export const resendAdminOtp = (email) => adminFetch('/admin/login/resend-otp', { method: 'POST', body: JSON.stringify({ email }) });
export const getMe = () => adminFetch('/admin/me');
export const getDashboard = () => adminFetch('/admin/dashboard');
export const changePassword = (data) => adminFetch('/admin/change-password', { method: 'PUT', body: JSON.stringify(data) });

// Bookings
export const getBookings = async (params='') => {
  const res = await adminFetch(`/bookings?${params}`);
  return Array.isArray(res) ? res : (res.data || res.bookings || []);
};
export const getBooking = async (id) => {
  const res = await adminFetch(`/bookings/${id}`);
  return res.data || res;
};
export const createBooking = (data) => adminFetch('/bookings', { method: 'POST', body: JSON.stringify(data) });
export const updateBooking = (id, data) => adminFetch(`/bookings/${id}`, { method: 'PATCH', body: JSON.stringify(data) });

// Users & Subscriptions (Admin)
export const getAdminUsers = async () => {
  const res = await adminFetch('/auth/admin/users');
  return res.data || [];
};
export const getAdminSubscriptions = async () => {
  const res = await adminFetch('/subscriptions/admin/all');
  return res.data || [];
};
export const getAdminSubscriptionPlans = async () => {
  const res = await adminFetch('/subscriptions/plans?all=true');
  return res.data || [];
};
export const updateAdminSubscriptionPlan = (id, data) =>
  adminFetch(`/subscriptions/plans/${id}`, { method: 'PUT', body: JSON.stringify(data) });

// Contacts
export const getContacts = async () => {
  const res = await adminFetch('/contact');
  return Array.isArray(res) ? res : (res.data || res.contacts || []);
};
export const updateContact = (id, data) => adminFetch(`/contact/${id}`, { method: 'PATCH', body: JSON.stringify(data) });

// Institutions
export const getInstitutions = async () => {
  const res = await adminFetch('/institutions');
  return Array.isArray(res) ? res : (res.data || res.enquiries || []);
};
export const updateInstitution = (id, data) => adminFetch(`/institutions/${id}`, { method: 'PATCH', body: JSON.stringify(data) });

// Opportunities
export const getOpportunities = async (params='') => {
  const res = await adminFetch(`/opportunities?${params}`);
  return Array.isArray(res) ? res : (res.data || res.opportunities || []);
};
export const createOpportunity = (data) => adminFetch('/opportunities', { method: 'POST', body: JSON.stringify(data) });
export const updateOpportunity = (id, data) => adminFetch(`/opportunities/${id}`, { method: 'PUT', body: JSON.stringify(data) });
export const deleteOpportunity = (id) => adminFetch(`/opportunities/${id}`, { method: 'DELETE' });

// Resources
export const getResources = async (params='') => {
  const res = await adminFetch(`/resources?${params}`);
  return Array.isArray(res) ? res : (res.data || res.resources || []);
};
export const createResource = (data) => adminFetch('/resources', { method: 'POST', body: JSON.stringify(data) });
export const updateResource = (id, data) => adminFetch(`/resources/${id}`, { method: 'PUT', body: JSON.stringify(data) });
export const uploadAdminMedia = (data) => adminFetch('/admin/media', { method: 'POST', body: JSON.stringify(data) });

// Testimonials
export const getTestimonials = async () => {
  const res = await adminFetch('/testimonials');
  return Array.isArray(res) ? res : (res.data || res.testimonials || []);
};
export const createTestimonial = (data) => adminFetch('/testimonials', { method: 'POST', body: JSON.stringify(data) });
export const updateTestimonial = (id, data) => adminFetch(`/testimonials/${id}`, { method: 'PATCH', body: JSON.stringify(data) });

// Newsletter
export const getNewsletters = async () => {
  const res = await adminFetch('/newsletter');
  return Array.isArray(res) ? res : (res.data || res.subscribers || []);
};

// Website Support & Issue Tickets
export const getSupportTickets = async (params='') => {
  const res = await adminFetch(`/support?${params}`);
  return Array.isArray(res) ? res : (res.data || res.tickets || []);
};
export const getSupportTicket = async (id) => {
  const res = await adminFetch(`/support/${id}`);
  return res.data || res;
};
export const updateSupportTicket = (id, data) => adminFetch(`/support/${id}`, { method: 'PATCH', body: JSON.stringify(data) });
export const deleteSupportTicket = (id) => adminFetch(`/support/${id}`, { method: 'DELETE' });

// Payments & Fees (Cashfree PG)
export const getAdminPaymentSettings = () => adminFetch('/payment/admin/settings');
export const updateAdminPaymentSettings = (data) => adminFetch('/payment/admin/settings', { method: 'PUT', body: JSON.stringify(data) });
export const getAdminCoupons = () => adminFetch('/payment/admin/coupons');
export const createAdminCoupon = (data) =>
  adminFetch('/payment/admin/coupons', { method: 'POST', body: JSON.stringify(data) });
export const updateAdminCoupon = (id, data) =>
  adminFetch(`/payment/admin/coupons/${id}`, { method: 'PATCH', body: JSON.stringify(data) });
export const deleteAdminCoupon = (id) =>
  adminFetch(`/payment/admin/coupons/${id}`, { method: 'DELETE' });

// Google Calendar & Meet Integration + Session Summaries & Continuity (Admin)
export const getGoogleIntegrationStatus = () => adminFetch('/admin/google/status');
export const getGoogleConnectUrl = (redirectUri = '') =>
  adminFetch(`/admin/google/connect-url${redirectUri ? `?redirectUri=${encodeURIComponent(redirectUri)}` : ''}`);
export const disconnectGoogleIntegration = () =>
  adminFetch('/admin/google/disconnect', { method: 'POST' });

export const generateBookingMeetLink = (bookingId) =>
  adminFetch(`/admin/bookings/${bookingId}/generate-meet`, { method: 'POST' });

export const getBookingContinuityBrief = (bookingId) =>
  adminFetch(`/admin/bookings/${bookingId}/continuity`);

export const generateBookingSessionSummary = (bookingId, payload = {}) =>
  adminFetch(`/admin/bookings/${bookingId}/summary/generate`, {
    method: 'POST',
    body: JSON.stringify(payload)
  });

export const updateBookingSessionSummary = (bookingId, payload = {}) =>
  adminFetch(`/admin/bookings/${bookingId}/summary`, {
    method: 'PUT',
    body: JSON.stringify(payload)
  });

// Platform Operations: Messaging, Reviews, Mentor Availability, Refunds, Audit Logs & DR Backups
export const getAdminThreads = () => adminFetch('/platform/admin/threads');
export const replyToAdminThread = (threadId, body) =>
  adminFetch(`/platform/admin/threads/${threadId}/messages`, {
    method: 'POST',
    body: JSON.stringify({ body })
  });

export const getAdminReviews = () => adminFetch('/platform/admin/reviews');
export const moderateAdminReview = (id, data) =>
  adminFetch(`/platform/admin/reviews/${id}`, {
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
  adminFetch(`/platform/admin/mentor/time-off/${id}`, { method: 'DELETE' });

export const getAdminSystemStatus = () => adminFetch('/platform/admin/system-status');
export const triggerAdminDrBackup = () =>
  adminFetch('/platform/admin/backups/run', { method: 'POST' });
export const createAdminRefund = (data) =>
  adminFetch('/platform/admin/refunds', {
    method: 'POST',
    body: JSON.stringify(data)
  });

