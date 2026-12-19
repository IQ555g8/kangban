const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const downloader = require('../src/downloader');
const db = require('../src/db');
const config = require('../src/config');
const { sendSongUploadedWebhook } = require('../src/webhook');
const { createServer } = require('../src/server');

test('normalizeUrl normalizes YouTube variants to same canonical URL and sourceId', () => {
  const a = downloader.normalizeUrl('https://youtu.be/dQw4w9WgXcQ?t=42');
  const b = downloader.normalizeUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ&si=abc123');
  assert.equal(a.canonicalUrl, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(b.canonicalUrl, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(a.sourceId, 'yt:dQw4w9WgXcQ');
  assert.equal(b.sourceId, 'yt:dQw4w9WgXcQ');
});

test('extractLinksFromText extracts unique clean URLs', () => {
  const links = downloader.extractLinksFromText('ฟังเพลงนี้ https://youtu.be/abc123! และ https://youtu.be/abc123');
  assert.deepEqual(links, ['https://youtu.be/abc123']);
});

test('db detects duplicate songs by canonicalUrl, sourceId, and audioHash', () => {
  const uniqueSuffix = Date.now();
  const inserted = db.addSong({
    canonical_url: `https://example.com/song-${uniqueSuffix}`,
    source_url: `https://example.com/song-${uniqueSuffix}`,
    source_id: `test:${uniqueSuffix}`,
    audio_hash: `hash_${uniqueSuffix}`,
    title: 'Test Track',
    artist: 'Tester',
    duration_sec: 120,
    roblox_asset_id: `999${uniqueSuffix}`,
    shared_to_username: 'oaR5Lv0',
    shared_to_user_id: '12345',
    share_status: 'shared',
  });

  try {
    const dupUrl = db.findDuplicate({ canonicalUrl: inserted.canonical_url });
    assert.equal(dupUrl?.reason, 'url');

    const dupId = db.findDuplicate({ sourceId: inserted.source_id });
    assert.equal(dupId?.reason, 'source_id');

    const dupHash = db.findDuplicate({ audioHash: inserted.audio_hash });
    assert.equal(dupHash?.reason, 'audio_hash');
  } finally {
    db.deleteSong(inserted.id);
  }
});

test('web server responds on /api/health, /api/roblox/songs, player profiles, and protects admin routes', async () => {
  const app = createServer();
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    const healthRes = await fetch(`http://127.0.0.1:${port}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.ok, true);

    const songsRes = await fetch(`http://127.0.0.1:${port}/api/roblox/songs`);
    assert.equal(songsRes.status, 200);
    const songsJson = await songsRes.json();
    assert.equal(songsJson.ok, true);
    assert.ok(Array.isArray(songsJson.songs));

    // Admin edit endpoint must require Discord login + role 1583776509565599815
    const unauthPatch = await fetch(`http://127.0.0.1:${port}/api/songs/1`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Unauthorized Edit' }),
    });
    assert.equal(unauthPatch.status, 401);

    // Player profile persistence endpoint
    const testUid = `test_${Date.now()}`;
    const getProf = await fetch(`http://127.0.0.1:${port}/api/roblox/player/${testUid}?username=Tester`);
    assert.equal(getProf.status, 200);
    const profJson = await getProf.json();
    assert.equal(profJson.ok, true);
    assert.ok(profJson.profile.ownedModels.includes('starter_truck'));
    assert.equal(profJson.profile.equippedModel, 'starter_truck');

    const saveProf = await fetch(`http://127.0.0.1:${port}/api/roblox/player/${testUid}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'Tester',
        mixer: { volume: 1.25, reverbEnabled: true },
      }),
    });
    assert.equal(saveProf.status, 200);
    const savedJson = await saveProf.json();
    assert.equal(savedJson.profile.mixer.volume, 1.25);
    assert.equal(savedJson.profile.mixer.reverbEnabled, true);

    // Truck catalog endpoint for Roblox & public web
    const trucksRes = await fetch(`http://127.0.0.1:${port}/api/roblox/trucks`);
    assert.equal(trucksRes.status, 200);
    const trucksJson = await trucksRes.json();
    assert.equal(trucksJson.ok, true);
    assert.ok(Array.isArray(trucksJson.trucks));
    assert.ok(trucksJson.trucks.some((t) => t.id === 'starter_truck'));

    // Admin truck creation must require Discord login + role
    const unauthTruck = await fetch(`http://127.0.0.1:${port}/api/trucks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'test_truck', name: 'Test' }),
    });
    assert.equal(unauthTruck.status, 401);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('config sets MUSIC_DIR to D:\\botmusic\\music and webhook skips cleanly if unset', async () => {
  assert.ok(config.MUSIC_DIR.toLowerCase().endsWith('music'));
  if (!config.DISCORD_WEBHOOK_URL) {
    const res = await sendSongUploadedWebhook({
      title: 'Test',
      roblox_asset_id: '123',
      share_status: 'shared',
    });
    assert.equal(res.sent, false);
  }
});
