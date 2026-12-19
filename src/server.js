const fs = require('node:fs');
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
  app.use(express.json({ limit: '25mb' }));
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

  // Helper to list model files in D:\botmusic\trucks
  function listTruckFilesOnDisk() {
    fs.mkdirSync(config.TRUCKS_DIR, { recursive: true });
    return fs.readdirSync(config.TRUCKS_DIR)
      .filter((f) => /\.(rbxm|rbxmx)$/i.test(f))
      .map((f) => {
        const stat = fs.statSync(path.join(config.TRUCKS_DIR, f));
        return {
          fileName: f,
          modelKey: f.replace(/\.(rbxm|rbxmx)$/i, ''),
          sizeBytes: stat.size,
          updatedAt: stat.mtime.toISOString(),
        };
      });
  }

  function hexToRgbArray(hex) {
    const clean = String(hex || '#ef4444').replace(/^#/, '');
    if (!/^[0-9a-fA-F]{6}$/.test(clean)) return [239, 68, 68];
    return [
      Number.parseInt(clean.slice(0, 2), 16),
      Number.parseInt(clean.slice(2, 4), 16),
      Number.parseInt(clean.slice(4, 6), 16),
    ];
  }

  // Roblox Truck Catalog API (for Roblox HttpService)
  app.get('/api/roblox/trucks', checkRobloxSecret, (_req, res) => {
    const trucks = db.listTruckModels({ includeDisabled: false }).map((t) => ({
      ...t,
      cabRgb: hexToRgbArray(t.cabColor),
      neonRgb: hexToRgbArray(t.neonColor),
      barRgb: hexToRgbArray(t.barColor),
    }));
    res.json({
      ok: true,
      count: trucks.length,
      trucks,
      files: listTruckFilesOnDisk(),
    });
  });

  // Admin Truck Management APIs (requires Discord login + role 1583776509565599815)
  app.get('/api/trucks', (_req, res) => {
    res.json({
      ok: true,
      trucks: db.listTruckModels({ includeDisabled: true }),
      files: listTruckFilesOnDisk(),
    });
  });

  app.post('/api/trucks', auth.requireAdmin, (req, res) => {
    try {
      const truck = db.upsertTruckModel(req.body || {});
      res.json({ ok: true, truck });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.patch('/api/trucks/:id', auth.requireAdmin, (req, res) => {
    try {
      const existing = db.getTruckModel(req.params.id);
      if (!existing) {
        return res.status(404).json({ ok: false, error: 'Truck model not found' });
      }
      const truck = db.upsertTruckModel({ ...req.body, id: req.params.id });
      return res.json({ ok: true, truck });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.delete('/api/trucks/:id', auth.requireAdmin, (req, res) => {
    try {
      db.deleteTruckModel(req.params.id);
      return res.json({ ok: true });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/trucks/upload-file', auth.requireAdmin, (req, res) => {
    const { fileName, base64Data } = req.body || {};
    if (!fileName || !base64Data) {
      return res.status(400).json({ ok: false, error: 'Missing fileName or base64Data' });
    }
    const safeName = path.basename(String(fileName)).replace(/[^a-zA-Z0-9._-]/g, '_');
    if (!/\.(rbxm|rbxmx)$/i.test(safeName)) {
      return res.status(400).json({ ok: false, error: 'รองรับเฉพาะไฟล์ .rbxm หรือ .rbxmx เท่านั้น' });
    }
    fs.mkdirSync(config.TRUCKS_DIR, { recursive: true });
    const dest = path.join(config.TRUCKS_DIR, safeName);
    fs.writeFileSync(dest, Buffer.from(String(base64Data), 'base64'));
    const modelKey = safeName.replace(/\.(rbxm|rbxmx)$/i, '');
    let truck = null;
    if (req.body?.autoCreate !== false) {
      const cleanId = modelKey.toLowerCase().replace(/[^a-z0-9_-]/g, '_').slice(0, 50) || `truck_${Date.now()}`;
      truck = db.upsertTruckModel({
        id: cleanId,
        name: String(req.body?.name || modelKey).trim(),
        description: String(req.body?.description || `อัปโหลดจากไฟล์ ${safeName}`).trim(),
        modelFile: modelKey,
        cabColor: req.body?.cabColor,
        neonColor: req.body?.neonColor,
        barColor: req.body?.barColor,
        isStarter: Boolean(req.body?.isStarter),
        enabled: true,
      });
    }
    return res.json({
      ok: true,
      fileName: safeName,
      modelKey,
      truck,
    });
  });

  app.get('/api/trucks/files/:fileName', (req, res) => {
    const safeName = path.basename(String(req.params.fileName));
    const filePath = path.join(config.TRUCKS_DIR, safeName);
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ ok: false, error: 'File not found' });
    }
    return res.download(filePath, safeName);
  });

  // Admin Player Truck Ownership & Settings Management
  app.get('/api/players', auth.requireAdmin, (_req, res) => {
    res.json({ ok: true, players: db.listPlayerProfiles() });
  });

  app.post('/api/players/:userId/settings', auth.requireAdmin, (req, res) => {
    const { username, ownedModels, equippedModel } = req.body || {};
    const profile = db.savePlayerProfile(req.params.userId, {
      username,
      ownedModels,
      equippedModel,
    });
    return res.json({ ok: true, profile });
  });

  // Lookup or create a player profile by Roblox Username or User ID
  app.post('/api/players/lookup', auth.requireAdmin, async (req, res) => {
    const raw = String(req.body?.query || '').trim();
    if (!raw) {
      return res.status(400).json({ ok: false, error: 'กรุณาใส่ Roblox User ID หรือ Username' });
    }
    try {
      let userId = raw;
      let username = '';
      if (!/^\d+$/.test(raw)) {
        const resolved = await roblox.resolveUserIdByUsername(raw);
        userId = resolved.userId;
        username = resolved.username;
      }
      const profile = db.getOrCreatePlayerProfile(userId, username);
      return res.json({ ok: true, profile });
    } catch (err) {
      return res.status(404).json({ ok: false, error: err.message });
    }
  });

  // Save full player truck settings (ownedModels + equippedModel)
  app.put('/api/players/:userId/trucks', auth.requireAdmin, (req, res) => {
    const { ownedModels, equippedModel, username } = req.body || {};
    const updated = db.savePlayerProfile(req.params.userId, {
      username,
      ownedModels: Array.isArray(ownedModels) ? ownedModels : undefined,
      equippedModel,
    });
    return res.json({ ok: true, profile: updated });
  });

  app.post('/api/players/:userId/trucks', auth.requireAdmin, (req, res) => {
    const { modelId, action } = req.body || {};
    const cleanModelId = String(modelId || '').trim();
    if (!cleanModelId) {
      return res.status(400).json({ ok: false, error: 'Missing modelId' });
    }
    const current = db.getOrCreatePlayerProfile(req.params.userId);
    let owned = [...current.ownedModels];
    if (action === 'revoke') {
      if (cleanModelId === 'starter_truck') {
        return res.status(400).json({ ok: false, error: 'ไม่สามารถถอดรถเริ่มต้น (starter_truck) ได้' });
      }
      owned = owned.filter((m) => m !== cleanModelId);
    } else {
      if (!owned.includes(cleanModelId)) {
        owned.push(cleanModelId);
      }
    }
    const updated = db.savePlayerProfile(req.params.userId, { ownedModels: owned });
    return res.json({ ok: true, profile: updated });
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
