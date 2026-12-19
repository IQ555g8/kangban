const config = require('./config');
const { startWebServer } = require('./server');
const { startDiscordBot } = require('./bot');

console.log('=== BotMusic Starting ===');
console.log(`Target Roblox share account: @${config.ROBLOX_SHARE_USERNAME}`);

startWebServer();
startDiscordBot();
