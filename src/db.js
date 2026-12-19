const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const config = require('./config');

fs.mkdirSync(config.DATA_DIR, { recursive: true });
fs.mkdirSync(config.TEMP_DIR, { recursive: true });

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
`);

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
};
