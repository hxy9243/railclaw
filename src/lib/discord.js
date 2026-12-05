import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const defaults = JSON.parse(await fs.readFile(new URL('../../config/discord.json', import.meta.url), 'utf8'));

// Use the official installer so package provenance and the plugin index survive
// redeploys along with the rest of /data. Do not register an untrusted load path.
export async function configureDiscord({ dataDir = '/data', env = process.env, run = exec } = {}) {
  const requested = env.OPENCLAW_DISCORD_ENABLED;
  if (requested && !['1', 'true', '0', 'false'].includes(requested)) {
    throw new Error('OPENCLAW_DISCORD_ENABLED must be 1, true, 0, or false');
  }
  if (requested === '0' || requested === 'false' || (!requested && !env.DISCORD_BOT_TOKEN)) {
    return { configured: false, reason: 'not requested' };
  }

  const guildId = snowflake(env.DISCORD_GUILD_ID, 'DISCORD_GUILD_ID');
  const userId = snowflake(env.DISCORD_USER_ID, 'DISCORD_USER_ID');
  const channelId = snowflake(env.DISCORD_VOICE_CHANNEL_ID, 'DISCORD_VOICE_CHANNEL_ID');
  if (channelId && (!guildId || !userId)) {
    throw new Error('DISCORD_VOICE_CHANNEL_ID requires DISCORD_GUILD_ID and DISCORD_USER_ID');
  }

  const options = { env, timeout: 300_000, maxBuffer: 4 * 1024 * 1024 };
  let installed;
  try {
    const result = await run('openclaw', ['plugins', 'info', 'discord', '--json'], options);
    installed = JSON.parse(result.stdout).plugin;
  } catch {
    // Missing plugins are expected on a new volume.
  }
  if (installed?.version !== defaults.version || !installed.trustedOfficialInstall || installed.status === 'error') {
    await run('openclaw', [
      'plugins', 'install', `npm:${defaults.package}@${defaults.version}`, '--pin', '--force',
    ], options);
    const result = await run('openclaw', ['plugins', 'info', 'discord', '--json'], options);
    installed = JSON.parse(result.stdout).plugin;
    if (installed?.version !== defaults.version || !installed.trustedOfficialInstall || installed.status === 'error') {
      throw new Error('Discord plugin did not load as the pinned official package; check plugin policy and local overrides');
    }
  }
  if (installed.enabled === false) {
    await run('openclaw', ['plugins', 'enable', 'discord'], options);
  }

  // The installer can change plugin metadata in config. Read after it finishes.
  const configPath = path.join(dataDir, '.openclaw', 'openclaw.json');
  const before = await fs.readFile(configPath, 'utf8');
  const config = JSON.parse(before);
  const current = config.channels?.discord ?? {};
  if (!env.DISCORD_BOT_TOKEN && !current.token) {
    return { configured: false, reason: 'awaiting DISCORD_BOT_TOKEN', version: defaults.version };
  }
  const mode = current.voice?.mode ?? defaults.voiceMode;
  const { toolPolicy, ...realtime } = defaults.realtime;
  if (mode === defaults.voiceMode) realtime.toolPolicy = toolPolicy;
  const discord = {
    ...current,
    enabled: true,
    commands: { ...current.commands, native: true },
    voice: {
      ...current.voice,
      enabled: true,
      mode,
      daveEncryption: true,
      realtime: { ...realtime, ...current.voice?.realtime },
    },
  };
  if (env.DISCORD_BOT_TOKEN) {
    discord.token = { source: 'env', provider: 'default', id: 'DISCORD_BOT_TOKEN' };
  }
  discord.groupPolicy ??= 'allowlist';
  discord.dmPolicy ??= 'pairing';
  // Voice, DMs, and explicitly mentioned guild messages work without Discord's
  // privileged Message Content Intent. Preserve an existing explicit opt-in.
  discord.intents = { messageContent: false, ...current.intents };
  discord.joinIntro ??= false;
  if (guildId && userId) {
    const guild = discord.guilds?.[guildId] ?? {};
    discord.guilds = {
      ...discord.guilds,
      [guildId]: { ...guild, users: [...new Set([...(guild.users ?? []), userId])] },
    };
  }
  if (guildId && channelId) {
    const room = { guildId, channelId };
    discord.voice.allowedChannels = [room];
    discord.voice.autoJoin = [{ ...room, whenOccupied: true }];
    // Existing channel maps are allowlists: admit the voice channel explicitly.
    const guild = discord.guilds[guildId];
    guild.channels = { ...guild.channels, [channelId]: { ...guild.channels?.[channelId], enabled: true } };
  } else {
    discord.voice.allowedChannels ??= [];
  }
  config.channels = { ...config.channels, discord };

  const after = `${JSON.stringify(config, null, 2)}\n`;
  if (after !== before) {
    await fs.copyFile(configPath, `${configPath}.railclaw-pre-discord`);
    await fs.chmod(`${configPath}.railclaw-pre-discord`, 0o600);
    const temporary = `${configPath}.discord-${process.pid}.tmp`;
    await fs.writeFile(temporary, after, { mode: 0o600 });
    await fs.rename(temporary, configPath);
  }
  return { configured: true, version: defaults.version, autoJoin: Boolean(channelId) };
}

function snowflake(value, name) {
  if (value === undefined || value === '') return undefined;
  if (!/^\d{16,22}$/.test(value)) throw new Error(`${name} must be a numeric Discord ID`);
  return value;
}
