const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const config = require('./config');

const BIN_DIR = path.join(config.DATA_DIR, 'bin');
let cachedYtDlpPath = null;
let cachedFfmpegPath = null;
let cachedFfprobePath = null;
let ytDlpDownloadPromise = null;

function canRunBinary(binPath, args = ['--version']) {
  try {
    execFileSync(binPath, args, { stdio: 'ignore', timeout: 5000 });
    return true;
  } catch {
    return false;
  }
}

function getYtDlpDownloadUrl() {
  if (process.platform === 'win32') {
    return 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe';
  }
  if (process.platform === 'darwin') {
    return 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos';
  }
  if (process.arch === 'arm64') {
    return 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux_aarch64';
  }
  return 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux';
}

async function ensureYtDlp() {
  if (cachedYtDlpPath && canRunBinary(cachedYtDlpPath)) {
    return cachedYtDlpPath;
  }

  const exeName = process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp';
  const localBin = path.join(BIN_DIR, exeName);
  const homeDir = os.homedir();

  const candidates = [
    process.env.YTDLP_PATH,
    localBin,
    'yt-dlp',
    path.join(homeDir, '.local', 'bin', exeName),
    '/usr/local/bin/yt-dlp',
    '/usr/bin/yt-dlp',
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (canRunBinary(candidate)) {
      cachedYtDlpPath = candidate;
      return candidate;
    }
  }

  if (!ytDlpDownloadPromise) {
    ytDlpDownloadPromise = (async () => {
      fs.mkdirSync(BIN_DIR, { recursive: true });
      const url = getYtDlpDownloadUrl();
      console.log(`[Binaries] yt-dlp not found in PATH; downloading standalone binary from ${url}...`);
      const res = await fetch(url, { redirect: 'follow' });
      if (!res.ok) {
        throw new Error(`Failed to download yt-dlp (${res.status} ${res.statusText})`);
      }
      const buf = Buffer.from(await res.arrayBuffer());
      fs.writeFileSync(localBin, buf);
      if (process.platform !== 'win32') {
        fs.chmodSync(localBin, 0o755);
      }
      console.log(`[Binaries] Downloaded yt-dlp to ${localBin}`);
      cachedYtDlpPath = localBin;
      return localBin;
    })().finally(() => {
      ytDlpDownloadPromise = null;
    });
  }

  return ytDlpDownloadPromise;
}

function getFfmpegPath() {
  if (cachedFfmpegPath) return cachedFfmpegPath;

  if (canRunBinary('ffmpeg', ['-version'])) {
    cachedFfmpegPath = 'ffmpeg';
    return cachedFfmpegPath;
  }

  try {
    const staticFfmpeg = require('ffmpeg-static');
    if (staticFfmpeg && fs.existsSync(staticFfmpeg)) {
      cachedFfmpegPath = staticFfmpeg;
      return cachedFfmpegPath;
    }
  } catch {
    // ignore
  }

  return 'ffmpeg';
}

function getFfprobePath() {
  if (cachedFfprobePath) return cachedFfprobePath;

  if (canRunBinary('ffprobe', ['-version'])) {
    cachedFfprobePath = 'ffprobe';
    return cachedFfprobePath;
  }

  try {
    const staticFfprobe = require('ffprobe-static');
    if (staticFfprobe?.path && fs.existsSync(staticFfprobe.path)) {
      cachedFfprobePath = staticFfprobe.path;
      return cachedFfprobePath;
    }
  } catch {
    // ignore
  }

  return 'ffprobe';
}

module.exports = {
  ensureYtDlp,
  getFfmpegPath,
  getFfprobePath,
};
