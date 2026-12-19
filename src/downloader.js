const { execFile } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { promisify } = require('node:util');
const config = require('./config');
const binaries = require('./binaries');

const execFileAsync = promisify(execFile);

const URL_REGEX = /https?:\/\/[^\s<>()]+/gi;

function extractLinksFromText(text) {
  if (!text) return [];
  const matches = String(text).match(URL_REGEX) || [];
  return [...new Set(matches.map((u) => u.replace(/[.,!?;:'"\]]+$/, '')))];
}

function extractYouTubeId(parsed) {
  const host = parsed.hostname.replace(/^www\./, '').toLowerCase();
  if (host === 'youtu.be') {
    const id = parsed.pathname.split('/').filter(Boolean)[0];
    return id || null;
  }
  if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com') {
    if (parsed.pathname === '/watch') {
      return parsed.searchParams.get('v');
    }
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts[0] === 'shorts' || parts[0] === 'live' || parts[0] === 'embed') {
      return parts[1] || null;
    }
  }
  return null;
}

function normalizeUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { canonicalUrl: trimmed, sourceId: null };
  }

  const ytId = extractYouTubeId(parsed);
  if (ytId) {
    return {
      canonicalUrl: `https://www.youtube.com/watch?v=${ytId}`,
      sourceId: `yt:${ytId}`,
    };
  }

  // Strip common tracking / timestamp params
  const stripParams = ['si', 't', 'feature', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'];
  for (const key of stripParams) {
    parsed.searchParams.delete(key);
  }

  // For Discord CDN attachments, strip expiry query params (ex, is, hm) so same attachment URL is normalized
  if (parsed.hostname === 'cdn.discordapp.com' || parsed.hostname === 'media.discordapp.net') {
    parsed.search = '';
  }

  return {
    canonicalUrl: parsed.toString(),
    sourceId: null,
  };
}

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

function isDirectAudioUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    return /\.(mp3|ogg|wav|flac|m4a|aac|webm)$/i.test(u.pathname);
  } catch {
    return false;
  }
}

async function reencodeMp3(inputPath, outputPath, bitrate = '96k') {
  const ffmpegBin = binaries.getFfmpegPath();
  await execFileAsync(ffmpegBin, [
    '-y',
    '-i', inputPath,
    '-vn',
    '-ar', '44100',
    '-ac', '2',
    '-b:a', bitrate,
    outputPath,
  ], { timeout: 120_000 });
}

async function getAudioDurationSec(filePath) {
  try {
    const ffprobeBin = binaries.getFfprobePath();
    const { stdout } = await execFileAsync(ffprobeBin, [
      '-v', 'error',
      '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1',
      filePath,
    ], { timeout: 20_000 });
    const sec = Number.parseFloat(stdout.trim());
    return Number.isFinite(sec) ? Math.round(sec) : 0;
  } catch {
    return 0;
  }
}

async function downloadDirectAudio(rawUrl, jobDir, suggestedTitle) {
  const res = await fetch(rawUrl);
  if (!res.ok) {
    throw new Error(`Failed to download audio (${res.status} ${res.statusText})`);
  }
  const arrayBuf = await res.arrayBuffer();
  const urlObj = new URL(rawUrl);
  const rawName = path.basename(urlObj.pathname) || 'audio.mp3';
  const rawPath = path.join(jobDir, rawName);
  fs.writeFileSync(rawPath, Buffer.from(arrayBuf));

  const mp3Path = path.join(jobDir, 'output.mp3');
  await reencodeMp3(rawPath, mp3Path, '160k');

  const durationSec = await getAudioDurationSec(mp3Path);
  if (durationSec > config.MAX_AUDIO_DURATION_SEC) {
    throw new Error(`Audio duration (${durationSec}s) exceeds Roblox limit (${config.MAX_AUDIO_DURATION_SEC}s)`);
  }

  const maxBytes = config.MAX_AUDIO_SIZE_MB * 1024 * 1024;
  if (fs.statSync(mp3Path).size > maxBytes) {
    const compactPath = path.join(jobDir, 'output_compact.mp3');
    await reencodeMp3(mp3Path, compactPath, '96k');
    fs.renameSync(compactPath, mp3Path);
    if (fs.statSync(mp3Path).size > maxBytes) {
      throw new Error(`Audio file exceeds ${config.MAX_AUDIO_SIZE_MB}MB limit`);
    }
  }

  const title = (suggestedTitle || rawName.replace(/\.[^.]+$/, '')).slice(0, 50);
  const audioHash = await sha256File(mp3Path);

  return {
    filePath: mp3Path,
    title,
    artist: '',
    durationSec,
    audioHash,
  };
}

async function probeWithYtDlp(rawUrl) {
  const ytDlpBin = await binaries.ensureYtDlp();
  const { stdout } = await execFileAsync(ytDlpBin, [
    '--dump-single-json',
    '--no-playlist',
    '--no-warnings',
    rawUrl,
  ], { timeout: 45_000, maxBuffer: 10 * 1024 * 1024 });
  return JSON.parse(stdout);
}

async function downloadWithYtDlp(rawUrl, jobDir) {
  const ytDlpBin = await binaries.ensureYtDlp();
  const ffmpegBin = binaries.getFfmpegPath();
  const info = await probeWithYtDlp(rawUrl);
  const durationSec = Math.round(info.duration || 0);
  if (durationSec > config.MAX_AUDIO_DURATION_SEC) {
    throw new Error(`Song "${info.title || rawUrl}" is ${durationSec}s, exceeding Roblox limit of ${config.MAX_AUDIO_DURATION_SEC}s`);
  }

  const outTemplate = path.join(jobDir, 'track.%(ext)s');
  const ytArgs = [
    '-x',
    '--audio-format', 'mp3',
    '--audio-quality', '192K',
    '--postprocessor-args', 'ffmpeg:-ar 44100 -ac 2',
    '--no-playlist',
    '--no-warnings',
    '-o', outTemplate,
  ];
  if (ffmpegBin && ffmpegBin !== 'ffmpeg') {
    ytArgs.push('--ffmpeg-location', path.dirname(ffmpegBin));
  }
  ytArgs.push(rawUrl);

  await execFileAsync(ytDlpBin, ytArgs, { timeout: 180_000, maxBuffer: 10 * 1024 * 1024 });

  const mp3Path = path.join(jobDir, 'track.mp3');
  if (!fs.existsSync(mp3Path)) {
    const files = fs.readdirSync(jobDir).filter((f) => f.endsWith('.mp3'));
    if (files.length === 0) {
      throw new Error('yt-dlp did not produce an MP3 file');
    }
    fs.renameSync(path.join(jobDir, files[0]), mp3Path);
  }

  const maxBytes = config.MAX_AUDIO_SIZE_MB * 1024 * 1024;
  if (fs.statSync(mp3Path).size > maxBytes) {
    const compactPath = path.join(jobDir, 'track_compact.mp3');
    await reencodeMp3(mp3Path, compactPath, '96k');
    fs.renameSync(compactPath, mp3Path);
    if (fs.statSync(mp3Path).size > maxBytes) {
      throw new Error(`Audio file exceeds ${config.MAX_AUDIO_SIZE_MB}MB limit even after compression`);
    }
  }

  const audioHash = await sha256File(mp3Path);
  const sourceId = info.extractor_key && info.id ? `${info.extractor_key.toLowerCase()}:${info.id}` : null;

  return {
    filePath: mp3Path,
    title: String(info.title || 'Untitled Audio').slice(0, 50),
    artist: String(info.artist || info.uploader || info.channel || '').slice(0, 50),
    durationSec,
    sourceId,
    audioHash,
  };
}

function sanitizeFilename(name) {
  return String(name || 'track')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || 'track';
}

function saveToMusicFolder(tempMp3Path, title, audioHash) {
  fs.mkdirSync(config.MUSIC_DIR, { recursive: true });
  const safeTitle = sanitizeFilename(title);
  const shortHash = String(audioHash || Date.now()).slice(0, 8);
  const fileName = `${safeTitle} [${shortHash}].mp3`;
  const destPath = path.join(config.MUSIC_DIR, fileName);
  fs.copyFileSync(tempMp3Path, destPath);
  return destPath;
}

async function downloadAudio(rawUrl, suggestedTitle = '') {
  const jobId = `${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const jobDir = path.join(config.TEMP_DIR, jobId);
  fs.mkdirSync(jobDir, { recursive: true });

  const cleanup = () => {
    try {
      fs.rmSync(jobDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
  };

  try {
    const normalized = normalizeUrl(rawUrl);
    let result;
    if (isDirectAudioUrl(rawUrl)) {
      result = await downloadDirectAudio(rawUrl, jobDir, suggestedTitle);
    } else {
      result = await downloadWithYtDlp(rawUrl, jobDir);
    }

    const musicFilePath = saveToMusicFolder(result.filePath, result.title, result.audioHash);

    return {
      ...result,
      filePath: musicFilePath,
      savedPath: musicFilePath,
      canonicalUrl: normalized.canonicalUrl,
      sourceId: result.sourceId || normalized.sourceId,
      cleanup,
    };
  } catch (err) {
    cleanup();
    throw err;
  }
}

module.exports = {
  extractLinksFromText,
  normalizeUrl,
  probeWithYtDlp,
  downloadAudio,
};
