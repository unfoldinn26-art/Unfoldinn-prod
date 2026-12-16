/**
 * Google reCAPTCHA v2 Verification Middleware
 * Validates 'I am not a robot' token against Google's SiteVerify API with a 4s timeout.
 */
const CAPTCHA_TIMEOUT_MS = 4000;

const verifyCaptcha = async (req, res, next) => {
  const secretKey = process.env.RECAPTCHA_SECRET_KEY;

  // If secret key is not configured, bypass gracefully (useful in test environments)
  if (!secretKey) {
    return next();
  }

  const token = req.body.captchaToken || req.headers['x-captcha-token'];

  if (!token) {
    return res.status(400).json({
      success: false,
      error: 'Please complete the "I am not a robot" checkbox before submitting.'
    });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), CAPTCHA_TIMEOUT_MS);

  try {
    const params = new URLSearchParams({
      secret: secretKey,
      response: token,
      remoteip: req.ip || ''
    });

    const response = await fetch('https://www.google.com/recaptcha/api/siteverify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: params.toString(),
      signal: controller.signal
    });

    const result = await response.json();

    if (!result.success) {
      console.warn('Google reCAPTCHA verification failed:', result['error-codes'] || result);
      return res.status(400).json({
        success: false,
        error: 'CAPTCHA verification failed. Please tick "I am not a robot" again.'
      });
    }

    return next();
  } catch (err) {
    console.error('CAPTCHA verification error:', err.message);
    // In production, fail closed so bots cannot bypass CAPTCHA via network timeouts
    if (process.env.NODE_ENV === 'production') {
      return res.status(503).json({
        success: false,
        error: 'CAPTCHA verification temporarily unavailable. Please try again.'
      });
    }
    return next();
  } finally {
    clearTimeout(timeout);
  }
};

module.exports = { verifyCaptcha };
