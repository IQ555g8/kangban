const crypto = require('node:crypto');
const config = require('./config');

const COOKIE_NAME = 'botmusic_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const fallbackSecret = crypto.randomBytes(32).toString('hex');

function getSessionSecret() {
  return config.SESSION_SECRET || config.DISCORD_CLIENT_SECRET || config.DISCORD_TOKEN || fallbackSecret;
}

function signPayload(payloadObj) {
  const data = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(data)
    .digest('base64url');
  return `${data}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [data, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(data)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    if (!parsed.exp || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const cookies = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) cookies[k] = decodeURIComponent(v);
  }
  return cookies;
}

function getSession(req) {
  const cookies = parseCookies(req);
  return verifyToken(cookies[COOKIE_NAME]);
}

function attachSession(req, _res, next) {
  req.sessionUser = getSession(req);
  next();
}

function setSessionCookie(res, sessionData) {
  const token = signPayload({
    ...sessionData,
    exp: Date.now() + SESSION_TTL_MS,
  });
  const secure = config.PUBLIC_BASE_URL.startsWith('https://') ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}${secure}`
  );
}

function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

function getRedirectUri(req) {
  if (config.DISCORD_REDIRECT_URI) return config.DISCORD_REDIRECT_URI;
  const host = req.get('host');
  const proto = req.get('x-forwarded-proto') || req.protocol || 'http';
  if (host) return `${proto}://${host}/auth/discord/callback`;
  return `${config.PUBLIC_BASE_URL}/auth/discord/callback`;
}

async function checkDiscordAdminRole(userId) {
  const roleId = config.DISCORD_ADMIN_ROLE_ID;
  const guildId = config.DISCORD_GUILD_ID;

  if (!roleId) {
    return { isAdmin: false, reason: 'DISCORD_ADMIN_ROLE_ID is not configured' };
  }
  if (!guildId) {
    return { isAdmin: false, reason: 'DISCORD_GUILD_ID is not configured in .env' };
  }
  if (!config.DISCORD_TOKEN) {
    return { isAdmin: false, reason: 'DISCORD_TOKEN is not configured to verify guild roles' };
  }

  const res = await fetch(`https://discord.com/api/v10/guilds/${guildId}/members/${userId}`, {
    headers: {
      Authorization: `Bot ${config.DISCORD_TOKEN}`,
    },
  });

  if (res.status === 404) {
    return { isAdmin: false, reason: 'คุณไม่ได้อยู่ในเซิร์ฟเวอร์ Discord ที่กำหนด' };
  }
  if (!res.ok) {
    const text = await res.text();
    return { isAdmin: false, reason: `ตรวจสอบยศไม่สำเร็จ (${res.status}): ${text}` };
  }

  const member = await res.json();
  const roles = Array.isArray(member.roles) ? member.roles : [];
  if (roles.includes(roleId)) {
    return { isAdmin: true, reason: '' };
  }

  return { isAdmin: false, reason: `ต้องมียศ Discord ID ${roleId} จึงจะแก้ไขเพลงได้` };
}

function requireAdmin(req, res, next) {
  const user = req.sessionUser || getSession(req);
  if (!user) {
    return res.status(401).json({ ok: false, error: 'กรุณา Login ผ่าน Discord ก่อนดำเนินการ' });
  }
  if (!user.isAdmin) {
    return res.status(403).json({
      ok: false,
      error: `ไม่มีสิทธิ์แอดมิน (ต้องมียศ ${config.DISCORD_ADMIN_ROLE_ID})`,
    });
  }
  return next();
}

module.exports = {
  getSession,
  attachSession,
  setSessionCookie,
  clearSessionCookie,
  getRedirectUri,
  checkDiscordAdminRole,
  requireAdmin,
};
