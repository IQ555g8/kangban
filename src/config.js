const crypto = require('node:crypto');
require('dotenv').config();
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');
const EPHEMERAL_SESSION_SECRET = crypto.randomBytes(32).toString('hex');

function parsePositiveInt(val, fallback) {
  const n = Number.parseInt(val, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

module.exports = {
  ROOT_DIR,
  DATA_DIR: path.join(ROOT_DIR, 'data'),
  TEMP_DIR: path.join(ROOT_DIR, 'temp'),
  MUSIC_DIR: path.join(ROOT_DIR, 'music'),
  TRUCKS_DIR: path.join(ROOT_DIR, 'trucks'),

  DISCORD_TOKEN: (process.env.DISCORD_TOKEN || '').trim(),
  DISCORD_CLIENT_ID: (process.env.DISCORD_CLIENT_ID || '').trim(),
  DISCORD_CLIENT_SECRET: (process.env.DISCORD_CLIENT_SECRET || '').trim(),
  DISCORD_GUILD_ID: (process.env.DISCORD_GUILD_ID || '').trim(),
  DISCORD_WEBHOOK_URL: (process.env.DISCORD_WEBHOOK_URL || '').trim(),
  DISCORD_ADMIN_ROLE_ID: (process.env.DISCORD_ADMIN_ROLE_ID || '1583776509565599815').trim(),
  DISCORD_REDIRECT_URI: (process.env.DISCORD_REDIRECT_URI || '').trim(),
  SESSION_SECRET: (process.env.SESSION_SECRET || EPHEMERAL_SESSION_SECRET).trim(),

  ROBLOX_API_KEY: (process.env.ROBLOX_API_KEY || '').trim(),
  ROBLOX_CREATOR_TYPE: (process.env.ROBLOX_CREATOR_TYPE || 'user').trim().toLowerCase(),
  ROBLOX_CREATOR_ID: (process.env.ROBLOX_CREATOR_ID || '').trim(),

  ROBLOX_SHARE_USERNAME: (process.env.ROBLOX_SHARE_USERNAME || 'oaR5Lv0').replace(/^@/, '').trim(),
  ROBLOX_SHARE_USER_ID: (process.env.ROBLOX_SHARE_USER_ID || '').trim(),
  ROBLOX_SHARE_ACTION: (process.env.ROBLOX_SHARE_ACTION || 'Use').trim(),
  ROBLOX_UNIVERSE_ID: (process.env.ROBLOX_UNIVERSE_ID || '').trim(),

  PORT: parsePositiveInt(process.env.PORT, 3000),
  PUBLIC_BASE_URL: (process.env.PUBLIC_BASE_URL || `http://localhost:${parsePositiveInt(process.env.PORT, 3000)}`).replace(/\/+$/, ''),
  ROBLOX_WEBHOOK_SECRET: (process.env.ROBLOX_WEBHOOK_SECRET || '').trim(),

  MAX_AUDIO_DURATION_SEC: parsePositiveInt(process.env.MAX_AUDIO_DURATION_SEC, 420),
  MAX_AUDIO_SIZE_MB: parsePositiveInt(process.env.MAX_AUDIO_SIZE_MB, 19),
};
