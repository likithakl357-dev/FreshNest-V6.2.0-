const cookieName = 'freshnest_browser';
const browserHeader = 'x-freshnest-client';
const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);

export function browserSession(origins) {
  return (req, res, next) => {
    if (req.get(browserHeader) !== 'browser') return next();
    const origin = req.get('origin');
    if ((origin && !origins.includes(origin)) ||
        (!origin && !safeMethods.has(req.method) && req.get('sec-fetch-site') !== 'same-origin')) {
      return res.status(403).json({ error: 'Untrusted browser request.' });
    }
    req.browserSession = true;
    next();
  };
}

const cookieOptions = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax',
  path: '/api'
});

export function sendSession(req, res, token, user) {
  res.set('Cache-Control', 'no-store');
  if (!req.browserSession) return res.json({ token, user });
  res.cookie(cookieName, token, { ...cookieOptions(), maxAge: 8 * 60 * 60 * 1000 });
  return res.json({ user });
}

export function clearBrowserSession(req, res) {
  if (req.browserSession) res.clearCookie(cookieName, cookieOptions());
}

export function sessionToken(req) {
  if (!req.browserSession) return /^Bearer\s+(\S+)$/i.exec(req.get('authorization') || '')?.[1];
  return (req.get('cookie') || '').split(';').map(part => part.trim())
    .find(part => part.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
}
