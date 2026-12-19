const db = require('./db');
const downloader = require('./downloader');
const roblox = require('./roblox');
const { sendSongUploadedWebhook } = require('./webhook');

async function processSingleMusicUrl({
  url,
  customTitle = '',
  discordUserId = '',
  discordUserTag = '',
  discordChannelId = '',
  discordMessageId = '',
  onProgress = null,
}) {
  const { canonicalUrl, sourceId } = downloader.normalizeUrl(url);

  // 1. Pre-download duplicate check (URL / sourceId)
  const existingPre = db.findDuplicate({ canonicalUrl, sourceId });
  if (existingPre) {
    return {
      status: 'skipped',
      reason: `Duplicate (${existingPre.reason})`,
      song: existingPre.song,
      url,
    };
  }

  if (onProgress) await onProgress(`Downloading: ${url}`);

  const downloaded = await downloader.downloadAudio(url, customTitle);
  try {
    // 2. Post-download duplicate check (sourceId from extractor + audio SHA-256 hash)
    const existingPost = db.findDuplicate({
      canonicalUrl: downloaded.canonicalUrl,
      sourceId: downloaded.sourceId,
      audioHash: downloaded.audioHash,
    });
    if (existingPost) {
      return {
        status: 'skipped',
        reason: `Duplicate (${existingPost.reason})`,
        song: existingPost.song,
        url,
      };
    }

    const finalTitle = (customTitle || downloaded.title || 'Untitled Audio').slice(0, 50);

    if (onProgress) await onProgress(`Uploading "${finalTitle}" to Roblox Creator...`);

    const uploaded = await roblox.uploadAudioAsset({
      filePath: downloaded.filePath,
      title: finalTitle,
      description: `Uploaded from Discord (${downloaded.canonicalUrl})`,
    });

    if (onProgress) await onProgress(`Sharing Asset ID ${uploaded.assetId} to @oaR5Lv0...`);

    const shareResult = await roblox.shareAssetToTargetAccount(uploaded.assetId);

    const savedSong = db.addSong({
      canonical_url: downloaded.canonicalUrl,
      source_url: url,
      source_id: downloaded.sourceId,
      audio_hash: downloaded.audioHash,
      title: finalTitle,
      artist: downloaded.artist,
      duration_sec: downloaded.durationSec,
      roblox_asset_id: uploaded.assetId,
      shared_to_username: shareResult.username,
      shared_to_user_id: shareResult.userId,
      share_status: shareResult.status,
      share_error: shareResult.error,
      uploaded_by_discord_id: discordUserId,
      uploaded_by_discord_tag: discordUserTag,
      discord_channel_id: discordChannelId,
      discord_message_id: discordMessageId,
      local_file_path: downloaded.savedPath || downloaded.filePath,
    });

    await sendSongUploadedWebhook(savedSong);

    return {
      status: 'uploaded',
      song: savedSong,
      shareResult,
      url,
    };
  } finally {
    downloaded.cleanup();
  }
}

module.exports = {
  processSingleMusicUrl,
};
