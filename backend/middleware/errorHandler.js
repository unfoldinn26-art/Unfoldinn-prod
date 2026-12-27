const errorHandler = (err, req, res, next) => {
  const isDev = process.env.NODE_ENV === 'development';
  if (isDev) {
    console.error(err.stack || err.message);
  } else {
    console.error(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: 'error',
        requestId: req?.requestId || null,
        code: err.code || err.name || 'ERR',
        message: err.message
      })
    );
  }

  let statusCode = err.statusCode || err.status || (res.statusCode && res.statusCode !== 200 ? res.statusCode : 500);
  let message = err.message || 'Internal server error';

  // 1. CORS rejection -> 403 Forbidden
  if (err.code === 'CORS_FORBIDDEN' || err.message === 'Not allowed by CORS') {
    statusCode = 403;
    message = 'Origin not allowed by CORS policy.';
  }

  // 2. Prisma Unique Constraint Violation (P2002) -> 409 Conflict
  if (err.code === 'P2002') {
    statusCode = 409;
    const target = Array.isArray(err.meta?.target) ? err.meta.target.join(', ') : err.meta?.target || 'record';
    message = `A record with this ${target} already exists.`;
  }

  // 3. Prisma Record Not Found (P2025) -> 404 Not Found
  if (err.code === 'P2025') {
    statusCode = 404;
    message = 'Requested resource not found.';
  }

  // 4. Prisma Foreign Key Constraint Violation (P2003) -> 409 Conflict
  if (err.code === 'P2003') {
    statusCode = 409;
    message = 'Operation violates a related record constraint.';
  }

  // 5. Prisma Invalid ID / Validation Error (P2023 or PrismaClientValidationError) -> 400 Bad Request
  if (err.code === 'P2023' || err.name === 'PrismaClientValidationError') {
    statusCode = 400;
    message = 'Invalid request parameters.';
  }

  // 6. Malformed JSON payload -> 400 Bad Request
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    statusCode = 400;
    message = 'Invalid JSON request payload.';
  }

  // 7. Payload Too Large -> 413
  if (err.type === 'entity.too.large' || err.name === 'PayloadTooLargeError') {
    statusCode = 413;
    message = 'Request payload exceeds the maximum allowed size.';
  }

  // 8. Never leak raw internal 500 errors or SQL/stack traces outside development
  if (statusCode >= 500 && !isDev) {
    message = 'Internal server error.';
  }

  res.status(statusCode).json({
    success: false,
    error: message,
    requestId: req?.requestId || undefined,
    stack: isDev ? err.stack : undefined
  });
};

module.exports = errorHandler;
