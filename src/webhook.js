const path = require('node:path');
const config = require('./config');

function formatDuration(sec) {
  const s = Number(sec) || 0;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

async function sendSongUploadedWebhook(song) {
  if (!config.DISCORD_WEBHOOK_URL) {
    return { sent: false, reason: 'not_configured' };
  }

  const isShared = song.share_status === 'shared';
  const shareText = isShared
    ? `แชร์สิทธิ์ให้ @${song.shared_to_username || config.ROBLOX_SHARE_USERNAME} แล้ว`
    : `แชร์สิทธิ์ไม่สำเร็จ (${song.share_error || 'unknown'})`;

  const fileName = song.local_file_path ? path.basename(song.local_file_path) : '-';

  const payload = {
    username: 'BotMusic Notifier',
    embeds: [
      {
        title: '🎵 อัปโหลดเพลงขึ้น Roblox Creator เสร็จแล้ว',
        color: isShared ? 0x22c55e : 0xf59e0b,
        fields: [
          { name: 'ชื่อเพลง', value: String(song.title || 'Untitled'), inline: false },
          { name: 'Roblox Asset ID', value: `\`${song.roblox_asset_id}\``, inline: true },
          { name: 'ความยาว', value: formatDuration(song.duration_sec), inline: true },
          { name: 'สถานะแชร์สิทธิ์', value: shareText, inline: false },
          { name: 'ไฟล์ในโฟลเดอร์ music', value: `\`${fileName}\``, inline: true },
          { name: 'ผู้อัปโหลด', value: String(song.uploaded_by_discord_tag || '-'), inline: true },
          { name: 'ลิงก์ต้นฉบับ', value: String(song.source_url || '-'), inline: false },
        ],
        footer: { text: `BotMusic • ${config.PUBLIC_BASE_URL}` },
        timestamp: new Date().toISOString(),
      },
    ],
  };

  try {
    const res = await fetch(config.DISCORD_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const text = await res.text();
      console.error(`[Webhook] Discord webhook failed (${res.status}): ${text}`);
      return { sent: false, reason: `http_${res.status}` };
    }
    return { sent: true };
  } catch (err) {
    console.error('[Webhook] Failed to send Discord webhook:', err.message);
    return { sent: false, reason: err.message };
  }
}

module.exports = {
  sendSongUploadedWebhook,
};
