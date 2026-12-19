const fs = require('node:fs');
const path = require('node:path');
const config = require('./config');

let cachedShareUser = null;

function sanitizeDisplayName(name) {
  const cleaned = String(name || 'Discord Music')
    .replace(/[^\p{L}\p{N}\s\-_.()[\]]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return (cleaned || 'Discord Music').slice(0, 50);
}

async function resolveUserIdByUsername(username) {
  const cleanName = String(username || '').replace(/^@/, '').trim();
  if (!cleanName) throw new Error('Target Roblox username is empty');

  if (cachedShareUser && cachedShareUser.username.toLowerCase() === cleanName.toLowerCase()) {
    return cachedShareUser;
  }

  if (config.ROBLOX_SHARE_USER_ID && cleanName.toLowerCase() === config.ROBLOX_SHARE_USERNAME.toLowerCase()) {
    cachedShareUser = { username: cleanName, userId: config.ROBLOX_SHARE_USER_ID };
    return cachedShareUser;
  }

  const res = await fetch('https://users.roblox.com/v1/usernames/users', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      usernames: [cleanName],
      excludeBannedUsers: false,
    }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Failed to resolve Roblox username @${cleanName}: ${res.status} ${text}`);
  }

  const data = await res.json();
  const match = Array.isArray(data.data) ? data.data[0] : null;
  if (!match || !match.id) {
    throw new Error(`Roblox user @${cleanName} not found`);
  }

  cachedShareUser = {
    username: match.name || cleanName,
    userId: String(match.id),
  };
  return cachedShareUser;
}

async function pollOperation(operationPath, apiKey, timeoutMs = 90_000) {
  const cleanPath = String(operationPath || '').replace(/^\/+/, '');
  const url = cleanPath.startsWith('http')
    ? cleanPath
    : `https://apis.roblox.com/assets/v1/${cleanPath}`;

  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    const res = await fetch(url, {
      method: 'GET',
      headers: { 'x-api-key': apiKey },
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Operation poll failed (${res.status}): ${text}`);
    }

    const op = await res.json();
    if (op.done) {
      if (op.error) {
        throw new Error(`Roblox asset processing error: ${op.error.message || JSON.stringify(op.error)}`);
      }
      if (!op.response || !op.response.assetId) {
        throw new Error(`Operation completed without assetId: ${JSON.stringify(op)}`);
      }
      return op.response;
    }

    await new Promise((r) => setTimeout(r, 2000));
  }

  throw new Error('Timed out waiting for Roblox asset upload operation to complete');
}

async function uploadAudioAsset({ filePath, title, description }) {
  if (!config.ROBLOX_API_KEY) {
    throw new Error('ROBLOX_API_KEY is not configured in .env');
  }
  if (!config.ROBLOX_CREATOR_ID) {
    throw new Error('ROBLOX_CREATOR_ID is not configured in .env');
  }

  const creator = config.ROBLOX_CREATOR_TYPE === 'group'
    ? { groupId: String(config.ROBLOX_CREATOR_ID) }
    : { userId: String(config.ROBLOX_CREATOR_ID) };

  const requestMetadata = {
    assetType: 'Audio',
    displayName: sanitizeDisplayName(title),
    description: String(description || 'Uploaded from Discord via BotMusic').slice(0, 1000),
    creationContext: {
      creator,
    },
  };

  const fileBuffer = fs.readFileSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const mimeMap = {
    '.mp3': 'audio/mpeg',
    '.ogg': 'audio/ogg',
    '.wav': 'audio/wav',
    '.flac': 'audio/flac',
  };
  const mimeType = mimeMap[ext] || 'audio/mpeg';

  const form = new FormData();
  form.append('request', JSON.stringify(requestMetadata));
  form.append('fileContent', new Blob([fileBuffer], { type: mimeType }), path.basename(filePath));

  const res = await fetch('https://apis.roblox.com/assets/v1/assets', {
    method: 'POST',
    headers: {
      'x-api-key': config.ROBLOX_API_KEY,
    },
    body: form,
  });

  const bodyText = await res.text();
  if (!res.ok) {
    throw new Error(`Roblox upload failed (${res.status}): ${bodyText}`);
  }

  const data = JSON.parse(bodyText);
  if (data.done && data.response?.assetId) {
    return {
      assetId: String(data.response.assetId),
      displayName: data.response.displayName || requestMetadata.displayName,
    };
  }

  if (!data.path) {
    throw new Error(`Unexpected Roblox upload response: ${bodyText}`);
  }

  const opResponse = await pollOperation(data.path, config.ROBLOX_API_KEY);
  return {
    assetId: String(opResponse.assetId),
    displayName: opResponse.displayName || requestMetadata.displayName,
  };
}

async function grantAssetPermission({ assetId, subjectType, subjectId, action = 'Use', grantToDependencies = false }) {
  const res = await fetch('https://apis.roblox.com/asset-permissions-api/v1/assets/permissions', {
    method: 'PATCH',
    headers: {
      'x-api-key': config.ROBLOX_API_KEY,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      subjectType,
      subjectId: String(subjectId),
      action,
      requests: [
        {
          assetId: Number(assetId),
          grantToDependencies,
        },
      ],
    }),
  });

  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Permission grant failed (${res.status}): ${text}`);
  }
  return text ? JSON.parse(text) : { ok: true };
}

async function shareAssetToTargetAccount(assetId) {
  const target = await resolveUserIdByUsername(config.ROBLOX_SHARE_USERNAME);

  // If the creator is already the target user, sharing to self is unnecessary
  if (config.ROBLOX_CREATOR_TYPE === 'user' && String(config.ROBLOX_CREATOR_ID) === String(target.userId)) {
    if (config.ROBLOX_UNIVERSE_ID) {
      await grantAssetPermission({
        assetId,
        subjectType: 'Universe',
        subjectId: config.ROBLOX_UNIVERSE_ID,
        action: 'Use',
        grantToDependencies: true,
      });
    }
    return {
      username: target.username,
      userId: target.userId,
      status: 'shared',
      error: '',
    };
  }

  try {
    await grantAssetPermission({
      assetId,
      subjectType: 'User',
      subjectId: target.userId,
      action: config.ROBLOX_SHARE_ACTION || 'Use',
      grantToDependencies: false,
    });

    if (config.ROBLOX_UNIVERSE_ID) {
      await grantAssetPermission({
        assetId,
        subjectType: 'Universe',
        subjectId: config.ROBLOX_UNIVERSE_ID,
        action: 'Use',
        grantToDependencies: true,
      });
    }

    return {
      username: target.username,
      userId: target.userId,
      status: 'shared',
      error: '',
    };
  } catch (err) {
    return {
      username: target.username,
      userId: target.userId,
      status: 'failed',
      error: err.message,
    };
  }
}

module.exports = {
  resolveUserIdByUsername,
  uploadAudioAsset,
  grantAssetPermission,
  shareAssetToTargetAccount,
};
