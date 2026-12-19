const config = require('./config');
const binaries = require('./binaries');
const { startWebServer } = require('./server');
const { startDiscordBot } = require('./bot');

console.log('=== BotMusic Starting ===');
console.log(`Target Roblox share account: @${config.ROBLOX_SHARE_USERNAME}`);

binaries.ensureYtDlp()
  .then((p) => console.log(`[Binaries] yt-dlp ready: ${p}`))
  .catch((err) => console.warn(`[Binaries] yt-dlp pre-check warning: ${err.message}`));

startWebServer();
startDiscordBot();
