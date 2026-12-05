import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { configureDiscord } from '../src/lib/discord.js';

const { version } = JSON.parse(await fs.readFile(new URL('../config/discord.json', import.meta.url), 'utf8'));
const env = {
  OPENCLAW_DISCORD_ENABLED: '1', DISCORD_BOT_TOKEN: 'test-only-token',
  DISCORD_GUILD_ID: '111111111111111111', DISCORD_USER_ID: '222222222222222222',
  DISCORD_VOICE_CHANNEL_ID: '333333333333333333',
};
const info = { stdout: JSON.stringify({ plugin: { version, trustedOfficialInstall: true, status: 'loaded' } }) };

async function fixture(run) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'railclaw-discord-'));
  const file = path.join(dataDir, '.openclaw/openclaw.json');
  await fs.mkdir(path.dirname(file));
  const original = { agents: { defaults: { model: 'existing/model' } }, channels: { telegram: { enabled: true } } };
  await fs.writeFile(file, `${JSON.stringify(original, null, 2)}\n`);
  try { await run({ dataDir, file, original }); }
  finally { await fs.rm(dataDir, { recursive: true, force: true }); }
}

test('Discord setup preserves agents and other channels, stores a SecretRef, and restricts voice to the requested room', () => fixture(async ({ dataDir, file, original }) => {
  const calls = [];
  const run = async (cmd, args) => { calls.push(args); return info; };
  const result = await configureDiscord({ dataDir, env, run });
  const c = JSON.parse(await fs.readFile(file, 'utf8'));
  assert.equal(result.configured, true);
  assert.deepEqual(c.agents, original.agents);
  assert.deepEqual(c.channels.telegram, original.channels.telegram);
  assert.deepEqual(c.channels.discord.token, { source: 'env', provider: 'default', id: 'DISCORD_BOT_TOKEN' });
  assert.equal((await fs.readFile(file, 'utf8')).includes('test-only-token'), false);
  assert.deepEqual(c.channels.discord.voice.allowedChannels, [{ guildId: env.DISCORD_GUILD_ID, channelId: env.DISCORD_VOICE_CHANNEL_ID }]);
  assert.deepEqual(Object.keys(c.channels.discord.guilds[env.DISCORD_GUILD_ID].channels), [env.DISCORD_VOICE_CHANNEL_ID]);
  assert.equal(c.channels.discord.voice.autoJoin[0].whenOccupied, true);
  assert.equal(c.channels.discord.voice.daveEncryption, true);
  assert.equal(c.channels.discord.voice.mode, 'agent-proxy');
  assert.equal(c.channels.discord.voice.realtime.toolPolicy, 'owner');
  assert.equal(c.channels.discord.joinIntro, false);
  assert.equal(c.channels.discord.intents.messageContent, false);
  assert.deepEqual(JSON.parse(await fs.readFile(`${file}.railclaw-pre-discord`, 'utf8')), original);
  assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  await configureDiscord({ dataDir, env, run });
  assert.equal(calls.length, 2, 'matching official version is reused on each start');
  assert.deepEqual(JSON.parse(await fs.readFile(`${file}.railclaw-pre-discord`, 'utf8')), original, 'idempotent starts preserve the backup');
}));

test('repeated starts preserve a customized voice mode, consultation policy, and reply instructions', () => fixture(async ({ dataDir, file, original }) => {
  const voice = {
    mode: 'bidi',
    realtime: { consultPolicy: 'auto', instructions: 'Keep spoken replies to one or two short sentences.' },
  };
  original.channels.discord = { voice };
  await fs.writeFile(file, JSON.stringify(original));
  for (let start = 0; start < 2; start++) {
    await configureDiscord({ dataDir, env, run: async () => info });
    const configured = JSON.parse(await fs.readFile(file, 'utf8')).channels.discord.voice;
    assert.equal(configured.mode, voice.mode);
    assert.equal(configured.realtime.consultPolicy, voice.realtime.consultPolicy);
    assert.equal(configured.realtime.toolPolicy, undefined);
    assert.equal(configured.realtime.instructions, voice.realtime.instructions);
  }
}));

test('missing token installs the official plugin but leaves activation pending', () => fixture(async ({ dataDir, file, original }) => {
  const calls = [];
  const result = await configureDiscord({ dataDir, env: { OPENCLAW_DISCORD_ENABLED: '1' }, run: async (cmd, args) => {
    calls.push(args);
    if (calls.length === 1) throw new Error('not installed');
    return info;
  } });
  assert.equal(result.reason, 'awaiting DISCORD_BOT_TOKEN');
  assert.deepEqual(calls[1], ['plugins', 'install', `npm:@openclaw/discord@${version}`, '--pin', '--force']);
  assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')), original);
}));

test('new voice setup without IDs cannot join arbitrary channels', () => fixture(async ({ dataDir, file }) => {
  await configureDiscord({ dataDir, env: { DISCORD_BOT_TOKEN: 'test-only-token' }, run: async () => info });
  const c = JSON.parse(await fs.readFile(file, 'utf8')).channels.discord;
  assert.deepEqual(c.voice.allowedChannels, []);
  assert.equal(c.groupPolicy, 'allowlist');
  assert.equal(c.dmPolicy, 'pairing');
}));

test('invalid identifiers fail before any plugin or config mutation', () => fixture(async ({ dataDir, file, original }) => {
  await assert.rejects(configureDiscord({ dataDir, env: { ...env, DISCORD_USER_ID: 'oldgunix' }, run: () => assert.fail('must not install') }), /numeric Discord ID/);
  assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')), original);
}));

test('disabled setup leaves existing channel state untouched', () => fixture(async ({ dataDir, file, original }) => {
  const result = await configureDiscord({ dataDir, env: { ...env, OPENCLAW_DISCORD_ENABLED: '0' }, run: () => assert.fail('must not install') });
  assert.equal(result.configured, false);
  assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')), original);
}));

test('a conflicting local plugin override cannot masquerade as an official installation', () => fixture(async ({ dataDir }) => {
  await assert.rejects(configureDiscord({ dataDir, env, run: async () => ({ stdout: JSON.stringify({ plugin: { version, trustedOfficialInstall: false } }) }) }), /pinned official package/);
}));

test('explicit setup re-enables an installed plugin without reinstalling its package', () => fixture(async ({ dataDir }) => {
  const calls = [];
  await configureDiscord({ dataDir, env, run: async (cmd, args) => {
    calls.push(args);
    return { stdout: JSON.stringify({ plugin: { version, trustedOfficialInstall: true, enabled: false } }) };
  } });
  assert.deepEqual(calls[1], ['plugins', 'enable', 'discord']);
}));
