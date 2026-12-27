const jwt = require('jsonwebtoken');
const { prisma } = require('../config/prisma');
const { sanitizeAdmin, sanitizeUser } = require('../utils/prismaCompat');

/**
 * Extract Bearer token from Authorization header
 */
function extractBearerToken(req) {
  if (req.headers.authorization && req.headers.authorization.startsWith('Bearer ')) {
    return req.headers.authorization.split(' ')[1];
  }
  return null;
}

/**
 * Strict Admin route protection middleware
 */
const protectAdmin = async (req, res, next) => {
  const token = extractBearerToken(req);

  if (!token) {
    return res.status(401).json({ success: false, error: 'Not authorized, admin authentication required' });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    // Positive allowlist: only tokens explicitly issued as admin tokens may access admin resources
    if (decoded.tokenType !== 'admin') {
      return res.status(403).json({ success: false, error: 'Forbidden: Admin authentication token required' });
    }

    const admin = await prisma.admin.findUnique({ where: { id: String(decoded.id) } });
    if (!admin || !admin.isActive) {
      return res.status(401).json({ success: false, error: 'Not authorized, admin account inactive or not found' });
    }
    if ((decoded.tokenVersion ?? 0) !== (admin.tokenVersion ?? 0)) {
      return res.status(401).json({ success: false, error: 'Admin session has been revoked. Please sign in again.' });
    }
    if (admin.lockUntil && new Date(admin.lockUntil).getTime() > Date.now()) {
      return res.status(423).json({ success: false, error: 'Admin account is temporarily locked due to security checks.' });
    }

    req.admin = sanitizeAdmin(admin);
    next();
  } catch (error) {
    return res.status(401).json({ success: false, error: 'Not authorized, invalid or expired admin token' });
  }
};

/**
 * Optional Admin check (for public routes that return extra draft/inactive items only when admin is logged in)
 */
const optionalAdmin = async (req, res, next) => {
  const token = extractBearerToken(req);
  if (!token) return next();

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    if (decoded.tokenType === 'admin') {
      const admin = await prisma.admin.findUnique({ where: { id: String(decoded.id) } });
      if (
        admin &&
        admin.isActive &&
        !(admin.lockUntil && new Date(admin.lockUntil).getTime() > Date.now()) &&
        (decoded.tokenVersion ?? 0) === (admin.tokenVersion ?? 0)
      ) {
        req.admin = sanitizeAdmin(admin);
      }
    }
  } catch (_) {
    // Ignore invalid token on public read route
  }
  next();
};

/**
 * Strict Mentee User route protection middleware
 */
const protectUser = async (req, res, next) => {
  const token = extractBearerToken(req);

  if (!token) {
    return res.status(401).json({ success: false, error: 'Please sign in to your Unfoldinn account to continue' });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    if (decoded.tokenType !== 'user') {
      return res.status(401).json({ success: false, error: 'Invalid user session token' });
    }

    const user = await prisma.user.findUnique({ where: { id: String(decoded.id) } });
    if (!user || !user.isActive || user.deletedAt) {
      return res.status(401).json({ success: false, error: 'User account not found or inactive' });
    }
    if ((decoded.tokenVersion ?? 0) !== (user.tokenVersion ?? 0)) {
      return res.status(401).json({ success: false, error: 'Session revoked. Please sign in again.' });
    }
    if (user.lockUntil && new Date(user.lockUntil).getTime() > Date.now()) {
      return res.status(423).json({ success: false, error: 'Your account is temporarily locked due to security checks.' });
    }

    req.user = sanitizeUser(user);
    next();
  } catch (error) {
    return res.status(401).json({ success: false, error: 'Session expired. Please sign in again.' });
  }
};

/**
 * Optional User or Admin attachment (attaches req.user or req.admin if present)
 */
const optionalAuth = async (req, res, next) => {
  const token = extractBearerToken(req);
  if (!token) return next();

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    if (decoded.tokenType === 'user') {
      const user = await prisma.user.findUnique({ where: { id: String(decoded.id) } });
      if (
        user &&
        user.isActive &&
        !user.deletedAt &&
        !(user.lockUntil && new Date(user.lockUntil).getTime() > Date.now()) &&
        (decoded.tokenVersion ?? 0) === (user.tokenVersion ?? 0)
      ) {
        req.user = sanitizeUser(user);
      }
    } else if (decoded.tokenType === 'admin') {
      const admin = await prisma.admin.findUnique({ where: { id: String(decoded.id) } });
      if (
        admin &&
        admin.isActive &&
        !(admin.lockUntil && new Date(admin.lockUntil).getTime() > Date.now()) &&
        (decoded.tokenVersion ?? 0) === (admin.tokenVersion ?? 0)
      ) {
        req.admin = sanitizeAdmin(admin);
      }
    }
  } catch (_) {
    // Ignore invalid token on optional routes
  }
  next();
};

module.exports = {
  protect: protectAdmin,
  protectAdmin,
  optionalAdmin,
  protectUser,
  optionalAuth
};
