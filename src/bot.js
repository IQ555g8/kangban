const {
  Client,
  EmbedBuilder,
  GatewayIntentBits,
  REST,
  Routes,
  SlashCommandBuilder,
} = require('discord.js');
const config = require('./config');
const db = require('./db');
const downloader = require('./downloader');
const { processSingleMusicUrl } = require('./uploaderService');

const uploadMusicCommand = new SlashCommandBuilder()
  .setName('upload_music')
  .setDescription('ดึงลิงก์เพลงจาก Discord แล้วอัปโหลดขึ้น Roblox Creator พร้อมแชร์สิทธิ์ไปที่ @oaR5Lv0')
  .addStringOption((opt) =>
    opt
      .setName('url')
      .setDescription('ลิงก์เพลง (ถ้าไม่ใส่ จะสแกนหาลิงก์เพลงจากข้อความล่าสุดในห้องนี้)')
      .setRequired(false)
  )
  .addStringOption((opt) =>
    opt
      .setName('title')
      .setDescription('ตั้งชื่อเพลงเอง (ใช้เมื่อใส่ url เดี่ยว)')
      .setRequired(false)
  )
  .addIntegerOption((opt) =>
    opt
      .setName('scan_limit')
      .setDescription('จำนวนข้อความล่าสุดที่จะสแกนหาลิงก์เพลง (ค่าเริ่มต้น 25, สูงสุด 100)')
      .setMinValue(1)
      .setMaxValue(100)
      .setRequired(false)
  )
  .addChannelOption((opt) =>
    opt
      .setName('channel')
      .setDescription('เลือกห้อง Discord ที่ต้องการสแกนหาลิงก์เพลง')
      .setRequired(false)
  );

async function registerSlashCommands() {
  if (!config.DISCORD_TOKEN || !config.DISCORD_CLIENT_ID) {
    console.warn('[Discord] Skipping slash command registration (DISCORD_TOKEN or DISCORD_CLIENT_ID missing)');
    return;
  }

  const rest = new REST({ version: '10' }).setToken(config.DISCORD_TOKEN);
  const body = [uploadMusicCommand.toJSON()];

  if (config.DISCORD_GUILD_ID) {
    await rest.put(
      Routes.applicationGuildCommands(config.DISCORD_CLIENT_ID, config.DISCORD_GUILD_ID),
      { body }
    );
    console.log(`[Discord] Registered /upload_music to guild ${config.DISCORD_GUILD_ID}`);
  } else {
    await rest.put(Routes.applicationCommands(config.DISCORD_CLIENT_ID), { body });
    console.log('[Discord] Registered /upload_music globally');
  }
}

function collectCandidateUrlsFromMessages(messages) {
  const candidates = [];
  const seen = new Set();

  // Process oldest to newest so order feels natural
  const ordered = [...messages.values()].reverse();
  for (const msg of ordered) {
    if (msg.author?.bot) continue;

    // 1. Links in message content
    const links = downloader.extractLinksFromText(msg.content);
    for (const url of links) {
      const { canonicalUrl } = downloader.normalizeUrl(url);
      if (!seen.has(canonicalUrl)) {
        seen.add(canonicalUrl);
        candidates.push({ url, messageId: msg.id, channelId: msg.channelId, title: '' });
      }
    }

    // 2. Audio attachments
    for (const att of msg.attachments.values()) {
      const isAudio = (att.contentType && att.contentType.startsWith('audio/')) ||
        /\.(mp3|ogg|wav|flac|m4a|aac)$/i.test(att.name || '');
      if (isAudio && att.url) {
        const { canonicalUrl } = downloader.normalizeUrl(att.url);
        if (!seen.has(canonicalUrl)) {
          seen.add(canonicalUrl);
          const cleanName = (att.name || 'Audio').replace(/\.[^.]+$/, '');
          candidates.push({ url: att.url, messageId: msg.id, channelId: msg.channelId, title: cleanName });
        }
      }
    }
  }

  return candidates;
}

function buildSummaryEmbed(results) {
  const uploaded = results.filter((r) => r.status === 'uploaded');
  const skipped = results.filter((r) => r.status === 'skipped');
  const failed = results.filter((r) => r.status === 'failed');

  const embed = new EmbedBuilder()
    .setTitle('สรุปการอัปโหลดเพลงขึ้น Roblox Creator')
    .setColor(failed.length > 0 && uploaded.length === 0 ? 0xef4444 : 0x22c55e)
    .setDescription(
      `อัปโหลดสำเร็จ: **${uploaded.length}** | ข้าม (เคยลงแล้ว): **${skipped.length}** | ล้มเหลว: **${failed.length}**`
    )
    .setTimestamp();

  if (uploaded.length > 0) {
    const lines = uploaded.slice(0, 10).map((r) => {
      const shareText = r.shareResult?.status === 'shared'
        ? `แชร์สิทธิ์ให้ @${r.shareResult.username} แล้ว`
        : `แชร์สิทธิ์ไม่สำเร็จ (${r.shareResult?.error || 'unknown'})`;
      return `• **${r.song.title}**\n  ID: \`${r.song.roblox_asset_id}\` | ${shareText}`;
    });
    if (uploaded.length > 10) lines.push(`...และอีก ${uploaded.length - 10} เพลง`);
    embed.addFields({ name: 'เพลงที่อัปโหลดใหม่', value: lines.join('\n').slice(0, 1024) });
  }

  if (skipped.length > 0) {
    const lines = skipped.slice(0, 8).map((r) =>
      `• **${r.song?.title || r.url}** (ID: \`${r.song?.roblox_asset_id || '-'}\`) — ข้ามเพราะเคยลงแล้ว`
    );
    if (skipped.length > 8) lines.push(`...และอีก ${skipped.length - 8} เพลง`);
    embed.addFields({ name: 'เพลงที่ข้าม (ซ้ำ)', value: lines.join('\n').slice(0, 1024) });
  }

  if (failed.length > 0) {
    const lines = failed.slice(0, 5).map((r) =>
      `• ${r.url}\n  Error: ${String(r.error || 'Unknown error').slice(0, 150)}`
    );
    embed.addFields({ name: 'รายการที่ล้มเหลว', value: lines.join('\n').slice(0, 1024) });
  }

  embed.setFooter({ text: `ดูรายชื่อเพลงทั้งหมดได้ที่ ${config.PUBLIC_BASE_URL}` });
  return embed;
}

async function handleUploadMusic(interaction) {
  await interaction.deferReply();

  const urlOption = interaction.options.getString('url');
  const titleOption = interaction.options.getString('title') || '';
  const scanLimit = interaction.options.getInteger('scan_limit') || 25;
  const targetChannel = interaction.options.getChannel('channel') || interaction.channel;

  let candidates = [];

  if (urlOption) {
    const extracted = downloader.extractLinksFromText(urlOption);
    const finalUrl = extracted[0] || urlOption.trim();
    candidates.push({
      url: finalUrl,
      title: titleOption,
      channelId: interaction.channelId,
      messageId: interaction.id,
    });
  } else {
    if (!targetChannel || !targetChannel.isTextBased()) {
      await interaction.editReply('ไม่สามารถอ่านข้อความจากห้องที่เลือกได้');
      return;
    }
    await interaction.editReply(`กำลังสแกน ${scanLimit} ข้อความล่าสุดใน <#${targetChannel.id}> เพื่อหาลิงก์เพลง...`);
    const messages = await targetChannel.messages.fetch({ limit: scanLimit });
    candidates = collectCandidateUrlsFromMessages(messages);
  }

  if (candidates.length === 0) {
    await interaction.editReply('ไม่พบลิงก์เพลงหรือไฟล์เสียงในข้อความที่สแกน');
    return;
  }

  const results = [];
  for (let i = 0; i < candidates.length; i += 1) {
    const item = candidates[i];
    const prefix = `[${i + 1}/${candidates.length}]`;

    try {
      const res = await processSingleMusicUrl({
        url: item.url,
        customTitle: item.title,
        discordUserId: interaction.user.id,
        discordUserTag: interaction.user.tag,
        discordChannelId: item.channelId,
        discordMessageId: item.messageId,
        onProgress: async (msg) => {
          try {
            await interaction.editReply(`${prefix} ${msg}`);
          } catch {
            // ignore Discord rate limit edits
          }
        },
      });
      results.push(res);
    } catch (err) {
      results.push({
        status: 'failed',
        url: item.url,
        error: err.message || String(err),
      });
    }
  }

  const embed = buildSummaryEmbed(results);
  await interaction.editReply({ content: '', embeds: [embed] });
}

function startDiscordBot() {
  if (!config.DISCORD_TOKEN) {
    console.warn('[Discord] DISCORD_TOKEN is not set. Discord bot will not start.');
    return null;
  }

  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
  });

  client.once('clientReady', async () => {
    console.log(`[Discord] Logged in as ${client.user.tag}`);
    try {
      await registerSlashCommands();
    } catch (err) {
      console.error('[Discord] Failed to register slash commands:', err);
    }
  });

  client.on('interactionCreate', async (interaction) => {
    if (!interaction.isChatInputCommand()) return;
    if (interaction.commandName === 'upload_music') {
      try {
        await handleUploadMusic(interaction);
      } catch (err) {
        console.error('[Discord] /upload_music error:', err);
        const replyMsg = `เกิดข้อผิดพลาด: ${err.message || err}`;
        if (interaction.deferred || interaction.replied) {
          await interaction.editReply(replyMsg).catch(() => {});
        } else {
          await interaction.reply({ content: replyMsg, ephemeral: true }).catch(() => {});
        }
      }
    }
  });

  client.login(config.DISCORD_TOKEN).catch((err) => {
    console.error('[Discord] Login failed:', err);
  });

  return client;
}

module.exports = {
  startDiscordBot,
  registerSlashCommands,
};
