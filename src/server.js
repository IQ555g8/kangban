const path = require('node:path');
const express = require('express');
const cors = require('cors');
const config = require('./config');
const db = require('./db');
const roblox = require('./roblox');
const auth = require('./auth');
const { processSingleMusicUrl } = require('./uploaderService');

function checkRobloxSecret(req, res, next) {
  if (!config.ROBLOX_WEBHOOK_SECRET) {
    return next();
  }
  const provided = req.get('x-roblox-secret') || req.query.secret || '';
  if (provided !== config.ROBLOX_WEBHOOK_SECRET) {
    return res.status(401).json({ ok: false, error: 'Invalid Roblox secret' });
  }
  return next();
}

function createServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(cors());
  app.use(express.json());
  app.use(auth.attachSession);
  app.use(express.static(path.join(config.ROOT_DIR, 'public')));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'botmusic', time: new Date().toISOString() });
  });

  app.get('/api/config', (_req, res) => {
    res.json({
      ok: true,
      shareUsername: config.ROBLOX_SHARE_USERNAME,
      publicBaseUrl: config.PUBLIC_BASE_URL,
      robloxSongsEndpoint: `${config.PUBLIC_BASE_URL}/api/roblox/songs`,
      adminRoleId: config.DISCORD_ADMIN_ROLE_ID,
      oauthConfigured: Boolean(config.DISCORD_CLIENT_ID && config.DISCORD_CLIENT_SECRET),
    });
  });

  // Discord OAuth2 Auth Routes
  app.get('/auth/discord', (req, res) => {
    if (!config.DISCORD_CLIENT_ID || !config.DISCORD_CLIENT_SECRET) {
      return res.status(500).send('DISCORD_CLIENT_ID หรือ DISCORD_CLIENT_SECRET ยังไม่ได้ตั้งค่าใน .env');
    }
    const redirectUri = auth.getRedirectUri(req);
    const params = new URLSearchParams({
      client_id: config.DISCORD_CLIENT_ID,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'identify',
    });
    return res.redirect(`https://discord.com/oauth2/authorize?${params.toString()}`);
  });

  app.get('/auth/discord/callback', async (req, res) => {
    const code = req.query.code;
    if (!code) {
      return res.redirect('/?auth_error=missing_code');
    }
    try {
      const redirectUri = auth.getRedirectUri(req);
      const tokenRes = await fetch('https://discord.com/api/v10/oauth2/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: config.DISCORD_CLIENT_ID,
          client_secret: config.DISCORD_CLIENT_SECRET,
          grant_type: 'authorization_code',
          code: String(code),
          redirect_uri: redirectUri,
        }),
      });
      if (!tokenRes.ok) {
        return res.redirect('/?auth_error=token_exchange_failed');
      }
      const tokenData = await tokenRes.json();

      const userRes = await fetch('https://discord.com/api/v10/users/@me', {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      });
      if (!userRes.ok) {
        return res.redirect('/?auth_error=user_fetch_failed');
      }
      const user = await userRes.json();
      const roleCheck = await auth.checkDiscordAdminRole(user.id);

      auth.setSessionCookie(res, {
        id: user.id,
        username: user.username,
        globalName: user.global_name || user.username,
        avatar: user.avatar || '',
        isAdmin: roleCheck.isAdmin,
      });

      return res.redirect('/');
    } catch (err) {
      console.error('[Auth] OAuth callback error:', err);
      return res.redirect('/?auth_error=callback_error');
    }
  });

  app.post('/auth/logout', (_req, res) => {
    auth.clearSessionCookie(res);
    res.json({ ok: true });
  });

  app.get('/api/auth/me', (req, res) => {
    if (!req.sessionUser) {
      return res.json({
        ok: true,
        authenticated: false,
        isAdmin: false,
        requiredRoleId: config.DISCORD_ADMIN_ROLE_ID,
      });
    }
    return res.json({
      ok: true,
      authenticated: true,
      isAdmin: Boolean(req.sessionUser.isAdmin),
      requiredRoleId: config.DISCORD_ADMIN_ROLE_ID,
      user: {
        id: req.sessionUser.id,
        username: req.sessionUser.username,
        globalName: req.sessionUser.globalName,
        avatar: req.sessionUser.avatar,
      },
    });
  });

  app.get('/api/songs', (req, res) => {
    const q = req.query.q || '';
    const songs = db.listSongs(q);
    res.json({
      ok: true,
      count: songs.length,
      songs,
    });
  });

  // Compact endpoint specifically for Roblox HttpService
  app.get('/api/roblox/songs', checkRobloxSecret, (req, res) => {
    const q = req.query.q || '';
    const songs = db.listSongs(q).map((s) => ({
      id: s.id,
      title: s.title,
      artist: s.artist || '',
      durationSec: s.duration_sec || 0,
      assetId: String(s.roblox_asset_id),
      soundId: `rbxassetid://${s.roblox_asset_id}`,
      sharedTo: s.shared_to_username || config.ROBLOX_SHARE_USERNAME,
      createdAt: s.created_at,
    }));
    res.json({
      ok: true,
      count: songs.length,
      songs,
    });
  });

  app.post('/api/songs/upload', auth.requireAdmin, async (req, res) => {
    const { url, title } = req.body || {};
    if (!url || typeof url !== 'string') {
      return res.status(400).json({ ok: false, error: 'Missing url' });
    }
    try {
      const result = await processSingleMusicUrl({
        url: url.trim(),
        customTitle: typeof title === 'string' ? title.trim() : '',
        discordUserId: req.sessionUser.id,
        discordUserTag: req.sessionUser.username,
      });
      return res.json({ ok: true, ...result });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message || String(err) });
    }
  });

  app.patch('/api/songs/:id', auth.requireAdmin, (req, res) => {
    const id = Number.parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) {
      return res.status(400).json({ ok: false, error: 'Invalid song ID' });
    }
    const { title, artist, roblox_asset_id } = req.body || {};
    const updated = db.updateSongDetails(id, { title, artist, roblox_asset_id });
    if (!updated) {
      return res.status(404).json({ ok: false, error: 'Song not found' });
    }
    return res.json({ ok: true, song: updated });
  });

  app.delete('/api/songs/:id', auth.requireAdmin, (req, res) => {
    const id = Number.parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) {
      return res.status(400).json({ ok: false, error: 'Invalid song ID' });
    }
    db.deleteSong(id);
    return res.json({ ok: true });
  });

  app.post('/api/songs/retry-shares', auth.requireAdmin, async (_req, res) => {
    const failedSongs = db.listSongs().filter((s) => s.share_status !== 'shared');
    const results = [];
    for (const song of failedSongs) {
      const shareResult = await roblox.shareAssetToTargetAccount(song.roblox_asset_id);
      db.updateShareStatus(song.id, shareResult);
      results.push({ id: song.id, title: song.title, assetId: song.roblox_asset_id, ...shareResult });
    }
    res.json({ ok: true, retried: results.length, results });
  });

  // Roblox Player Profile Persistence API (used by Roblox HttpService)
  app.get('/api/roblox/player/:userId', checkRobloxSecret, (req, res) => {
    const profile = db.getOrCreatePlayerProfile(req.params.userId, req.query.username || '');
    res.json({ ok: true, profile });
  });

  app.post('/api/roblox/player/:userId', checkRobloxSecret, (req, res) => {
    const { username, ownedModels, equippedModel, mixer } = req.body || {};
    const profile = db.savePlayerProfile(req.params.userId, {
      username,
      ownedModels,
      equippedModel,
      mixer,
    });
    res.json({ ok: true, profile });
  });

  return app;
}

function startWebServer() {
  const app = createServer();
  const server = app.listen(config.PORT, () => {
    console.log(`[Web] Dashboard & Roblox API listening on http://localhost:${config.PORT}`);
  });
  return server;
}

module.exports = {
  createServer,
  startWebServer,
};
