const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const config = require('./config');

fs.mkdirSync(config.DATA_DIR, { recursive: true });
fs.mkdirSync(config.TEMP_DIR, { recursive: true });
fs.mkdirSync(config.TRUCKS_DIR, { recursive: true });

const dbPath = path.join(config.DATA_DIR, 'botmusic.db');
const db = new DatabaseSync(dbPath);

db.exec(`
  PRAGMA journal_mode = WAL;

  CREATE TABLE IF NOT EXISTS songs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    canonical_url TEXT UNIQUE NOT NULL,
    source_url TEXT NOT NULL,
    source_id TEXT,
    audio_hash TEXT,
    title TEXT NOT NULL,
    artist TEXT DEFAULT '',
    duration_sec INTEGER DEFAULT 0,
    roblox_asset_id TEXT NOT NULL,
    shared_to_username TEXT DEFAULT '',
    shared_to_user_id TEXT DEFAULT '',
    share_status TEXT DEFAULT 'pending',
    share_error TEXT DEFAULT '',
    uploaded_by_discord_id TEXT DEFAULT '',
    uploaded_by_discord_tag TEXT DEFAULT '',
    discord_channel_id TEXT DEFAULT '',
    discord_message_id TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_songs_source_id ON songs(source_id);
  CREATE INDEX IF NOT EXISTS idx_songs_audio_hash ON songs(audio_hash);
  CREATE INDEX IF NOT EXISTS idx_songs_asset_id ON songs(roblox_asset_id);

  CREATE TABLE IF NOT EXISTS player_profiles (
    roblox_user_id TEXT PRIMARY KEY,
    username TEXT DEFAULT '',
    owned_models TEXT DEFAULT '["starter_truck"]',
    equipped_model TEXT DEFAULT 'starter_truck',
    mixer_json TEXT DEFAULT '{"volume":0.5,"playbackSpeed":1,"lowGain":0,"midGain":0,"highGain":0,"reverbEnabled":false}',
    updated_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS truck_models (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT DEFAULT '',
    model_file TEXT DEFAULT '',
    cab_color TEXT DEFAULT '#ef4444',
    neon_color TEXT DEFAULT '#38bdf8',
    bar_color TEXT DEFAULT '#facc15',
    is_starter INTEGER DEFAULT 0,
    enabled INTEGER DEFAULT 1,
    created_at TEXT DEFAULT (datetime('now'))
  );
`);

// Seed default truck models if table is empty
const truckCount = db.prepare('SELECT COUNT(*) AS cnt FROM truck_models').get().cnt;
if (truckCount === 0) {
  const seedTruck = db.prepare(`
    INSERT INTO truck_models (id, name, description, model_file, cab_color, neon_color, bar_color, is_starter, enabled)
    VALUES (@id, @name, @description, @model_file, @cab_color, @neon_color, @bar_color, @is_starter, @enabled)
  `);
  seedTruck.run({
    id: 'starter_truck',
    name: 'รถแห่เริ่มต้น (Starter)',
    description: 'รถแห่มาตรฐานสำหรับผู้เล่นทุกคน',
    model_file: 'starter_truck',
    cab_color: '#ef4444',
    neon_color: '#38bdf8',
    bar_color: '#facc15',
    is_starter: 1,
    enabled: 1,
  });
  seedTruck.run({
    id: 'neon_festival_truck',
    name: 'รถแห่นีออนเฟสติวัล',
    description: 'รถแห่ไฟนีออนม่วง-ชมพู สายปาร์ตี้',
    model_file: 'neon_festival_truck',
    cab_color: '#9333ea',
    neon_color: '#ec4899',
    bar_color: '#22d3ee',
    is_starter: 0,
    enabled: 1,
  });
  seedTruck.run({
    id: 'vip_gold_truck',
    name: 'รถแห่ทองคำ VIP',
    description: 'รถแห่สีทองพรีเมียม',
    model_file: 'vip_gold_truck',
    cab_color: '#eab308',
    neon_color: '#fde047',
    bar_color: '#ffffff',
    is_starter: 0,
    enabled: 1,
  });
}

// Ensure local_file_path column exists on existing databases
const columns = db.prepare('PRAGMA table_info(songs)').all().map((c) => c.name);
if (!columns.includes('local_file_path')) {
  db.exec("ALTER TABLE songs ADD COLUMN local_file_path TEXT DEFAULT ''");
}

const stmts = {
  findByCanonicalUrl: db.prepare('SELECT * FROM songs WHERE canonical_url = ? LIMIT 1'),
  findBySourceId: db.prepare('SELECT * FROM songs WHERE source_id = ? LIMIT 1'),
  findByAudioHash: db.prepare('SELECT * FROM songs WHERE audio_hash = ? LIMIT 1'),
  findById: db.prepare('SELECT * FROM songs WHERE id = ? LIMIT 1'),
  findByAssetId: db.prepare('SELECT * FROM songs WHERE roblox_asset_id = ? LIMIT 1'),
  listAll: db.prepare('SELECT * FROM songs ORDER BY id DESC'),
  searchSongs: db.prepare(`
    SELECT * FROM songs
    WHERE title LIKE ? OR artist LIKE ? OR roblox_asset_id LIKE ?
    ORDER BY id DESC
  `),
  insertSong: db.prepare(`
    INSERT INTO songs (
      canonical_url, source_url, source_id, audio_hash, title, artist,
      duration_sec, roblox_asset_id, shared_to_username, shared_to_user_id,
      share_status, share_error, uploaded_by_discord_id, uploaded_by_discord_tag,
      discord_channel_id, discord_message_id, local_file_path
    ) VALUES (
      @canonical_url, @source_url, @source_id, @audio_hash, @title, @artist,
      @duration_sec, @roblox_asset_id, @shared_to_username, @shared_to_user_id,
      @share_status, @share_error, @uploaded_by_discord_id, @uploaded_by_discord_tag,
      @discord_channel_id, @discord_message_id, @local_file_path
    )
  `),
  deleteById: db.prepare('DELETE FROM songs WHERE id = ?'),
  updateShareStatus: db.prepare(`
    UPDATE songs
    SET shared_to_username = ?, shared_to_user_id = ?, share_status = ?, share_error = ?
    WHERE id = ?
  `),
  updateSongDetails: db.prepare(`
    UPDATE songs
    SET title = ?, artist = ?, roblox_asset_id = ?
    WHERE id = ?
  `),
  getPlayerProfile: db.prepare('SELECT * FROM player_profiles WHERE roblox_user_id = ? LIMIT 1'),
  listPlayerProfiles: db.prepare('SELECT * FROM player_profiles ORDER BY updated_at DESC'),
  upsertPlayerProfile: db.prepare(`
    INSERT INTO player_profiles (roblox_user_id, username, owned_models, equipped_model, mixer_json, updated_at)
    VALUES (@roblox_user_id, @username, @owned_models, @equipped_model, @mixer_json, datetime('now'))
    ON CONFLICT(roblox_user_id) DO UPDATE SET
      username = excluded.username,
      owned_models = excluded.owned_models,
      equipped_model = excluded.equipped_model,
      mixer_json = excluded.mixer_json,
      updated_at = datetime('now')
  `),
  listAllTrucks: db.prepare('SELECT * FROM truck_models ORDER BY is_starter DESC, created_at ASC'),
  listEnabledTrucks: db.prepare('SELECT * FROM truck_models WHERE enabled = 1 ORDER BY is_starter DESC, created_at ASC'),
  getTruckById: db.prepare('SELECT * FROM truck_models WHERE id = ? LIMIT 1'),
  upsertTruck: db.prepare(`
    INSERT INTO truck_models (id, name, description, model_file, cab_color, neon_color, bar_color, is_starter, enabled)
    VALUES (@id, @name, @description, @model_file, @cab_color, @neon_color, @bar_color, @is_starter, @enabled)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      description = excluded.description,
      model_file = excluded.model_file,
      cab_color = excluded.cab_color,
      neon_color = excluded.neon_color,
      bar_color = excluded.bar_color,
      is_starter = excluded.is_starter,
      enabled = excluded.enabled
  `),
  deleteTruckById: db.prepare('DELETE FROM truck_models WHERE id = ?'),
};

function findDuplicate({ canonicalUrl, sourceId, audioHash }) {
  if (canonicalUrl) {
    const byUrl = stmts.findByCanonicalUrl.get(canonicalUrl);
    if (byUrl) return { reason: 'url', song: byUrl };
  }
  if (sourceId) {
    const byId = stmts.findBySourceId.get(sourceId);
    if (byId) return { reason: 'source_id', song: byId };
  }
  if (audioHash) {
    const byHash = stmts.findByAudioHash.get(audioHash);
    if (byHash) return { reason: 'audio_hash', song: byHash };
  }
  return null;
}

function addSong(record) {
  const result = stmts.insertSong.run({
    canonical_url: record.canonical_url,
    source_url: record.source_url,
    source_id: record.source_id || null,
    audio_hash: record.audio_hash || null,
    title: record.title,
    artist: record.artist || '',
    duration_sec: Math.round(record.duration_sec || 0),
    roblox_asset_id: String(record.roblox_asset_id),
    shared_to_username: record.shared_to_username || '',
    shared_to_user_id: record.shared_to_user_id || '',
    share_status: record.share_status || 'pending',
    share_error: record.share_error || '',
    uploaded_by_discord_id: record.uploaded_by_discord_id || '',
    uploaded_by_discord_tag: record.uploaded_by_discord_tag || '',
    discord_channel_id: record.discord_channel_id || '',
    discord_message_id: record.discord_message_id || '',
    local_file_path: record.local_file_path || '',
  });
  return stmts.findById.get(Number(result.lastInsertRowid));
}

function listSongs(query = '') {
  const q = String(query || '').trim();
  if (!q) return stmts.listAll.all();
  const like = `%${q}%`;
  return stmts.searchSongs.all(like, like, like);
}

function getSongById(id) {
  return stmts.findById.get(Number(id));
}

function getSongByAssetId(assetId) {
  return stmts.findByAssetId.get(String(assetId));
}

function deleteSong(id) {
  return stmts.deleteById.run(Number(id));
}

function updateShareStatus(id, { username, userId, status, error }) {
  stmts.updateShareStatus.run(
    username || '',
    userId || '',
    status || 'pending',
    error || '',
    Number(id)
  );
  return stmts.findById.get(Number(id));
}

function updateSongDetails(id, { title, artist, roblox_asset_id }) {
  const existing = getSongById(id);
  if (!existing) return null;
  const nextTitle = title !== undefined ? String(title).trim().slice(0, 50) : existing.title;
  const nextArtist = artist !== undefined ? String(artist).trim().slice(0, 50) : existing.artist;
  const nextAssetId = roblox_asset_id !== undefined ? String(roblox_asset_id).trim() : existing.roblox_asset_id;
  stmts.updateSongDetails.run(nextTitle || existing.title, nextArtist, nextAssetId || existing.roblox_asset_id, Number(id));
  return getSongById(id);
}

const DEFAULT_MIXER = {
  volume: 0.5,
  playbackSpeed: 1,
  lowGain: 0,
  midGain: 0,
  highGain: 0,
  reverbEnabled: false,
};

function getOrCreatePlayerProfile(robloxUserId, username = '') {
  const uid = String(robloxUserId);
  let row = stmts.getPlayerProfile.get(uid);
  if (!row) {
    stmts.upsertPlayerProfile.run({
      roblox_user_id: uid,
      username: String(username || ''),
      owned_models: JSON.stringify(['starter_truck']),
      equipped_model: 'starter_truck',
      mixer_json: JSON.stringify(DEFAULT_MIXER),
    });
    row = stmts.getPlayerProfile.get(uid);
  }
  let ownedModels = ['starter_truck'];
  try {
    const parsed = JSON.parse(row.owned_models || '["starter_truck"]');
    if (Array.isArray(parsed) && parsed.length > 0) ownedModels = parsed;
  } catch {}
  if (!ownedModels.includes('starter_truck')) {
    ownedModels.unshift('starter_truck');
  }

  let mixer = { ...DEFAULT_MIXER };
  try {
    mixer = { ...DEFAULT_MIXER, ...JSON.parse(row.mixer_json || '{}') };
  } catch {}

  return {
    robloxUserId: row.roblox_user_id,
    username: row.username,
    ownedModels,
    equippedModel: ownedModels.includes(row.equipped_model) ? row.equipped_model : 'starter_truck',
    mixer,
    updatedAt: row.updated_at,
  };
}

function savePlayerProfile(robloxUserId, { username, ownedModels, equippedModel, mixer }) {
  const current = getOrCreatePlayerProfile(robloxUserId, username);
  let nextOwned = Array.isArray(ownedModels) ? [...new Set(ownedModels.map(String))] : current.ownedModels;
  if (!nextOwned.includes('starter_truck')) {
    nextOwned.unshift('starter_truck');
  }
  const nextEquipped = equippedModel && nextOwned.includes(String(equippedModel))
    ? String(equippedModel)
    : current.equippedModel;
  const nextMixer = mixer && typeof mixer === 'object'
    ? { ...current.mixer, ...mixer }
    : current.mixer;

  stmts.upsertPlayerProfile.run({
    roblox_user_id: String(robloxUserId),
    username: String(username || current.username || ''),
    owned_models: JSON.stringify(nextOwned),
    equipped_model: nextEquipped,
    mixer_json: JSON.stringify(nextMixer),
  });

  return getOrCreatePlayerProfile(robloxUserId, username);
}

function listPlayerProfiles() {
  return stmts.listPlayerProfiles.all().map((row) => {
    let ownedModels = ['starter_truck'];
    try {
      const parsed = JSON.parse(row.owned_models || '["starter_truck"]');
      if (Array.isArray(parsed) && parsed.length > 0) ownedModels = parsed;
    } catch {}
    return {
      robloxUserId: row.roblox_user_id,
      username: row.username,
      ownedModels,
      equippedModel: row.equipped_model,
      updatedAt: row.updated_at,
    };
  });
}

function normalizeTruckRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    description: row.description || '',
    modelFile: row.model_file || row.id,
    cabColor: row.cab_color || '#ef4444',
    neonColor: row.neon_color || '#38bdf8',
    barColor: row.bar_color || '#facc15',
    isStarter: Boolean(row.is_starter),
    enabled: Boolean(row.enabled),
    createdAt: row.created_at,
  };
}

function listTruckModels({ includeDisabled = false } = {}) {
  const rows = includeDisabled ? stmts.listAllTrucks.all() : stmts.listEnabledTrucks.all();
  return rows.map(normalizeTruckRow);
}

function getTruckModel(id) {
  return normalizeTruckRow(stmts.getTruckById.get(String(id)));
}

function upsertTruckModel(data) {
  const cleanId = String(data.id || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .slice(0, 50);
  if (!cleanId) throw new Error('Invalid truck model ID');

  const existing = stmts.getTruckById.get(cleanId);
  stmts.upsertTruck.run({
    id: cleanId,
    name: String(data.name || existing?.name || cleanId).trim().slice(0, 60),
    description: String(data.description ?? existing?.description ?? '').trim().slice(0, 200),
    model_file: String(data.modelFile ?? data.model_file ?? existing?.model_file ?? cleanId).trim().slice(0, 100),
    cab_color: String(data.cabColor ?? data.cab_color ?? existing?.cab_color ?? '#ef4444').trim(),
    neon_color: String(data.neonColor ?? data.neon_color ?? existing?.neon_color ?? '#38bdf8').trim(),
    bar_color: String(data.barColor ?? data.bar_color ?? existing?.bar_color ?? '#facc15').trim(),
    is_starter: (data.isStarter ?? data.is_starter ?? existing?.is_starter) ? 1 : 0,
    enabled: (data.enabled ?? existing?.enabled ?? 1) ? 1 : 0,
  });

  return getTruckModel(cleanId);
}

function deleteTruckModel(id) {
  if (String(id) === 'starter_truck') {
    throw new Error('ไม่สามารถลบโมเดลเริ่มต้น (starter_truck) ได้');
  }
  return stmts.deleteTruckById.run(String(id));
}

module.exports = {
  db,
  findDuplicate,
  addSong,
  listSongs,
  getSongById,
  getSongByAssetId,
  deleteSong,
  updateShareStatus,
  updateSongDetails,
  getOrCreatePlayerProfile,
  savePlayerProfile,
  listPlayerProfiles,
  listTruckModels,
  getTruckModel,
  upsertTruckModel,
  deleteTruckModel,
};
