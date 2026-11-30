# Discord text and voice on Railway

Railclaw uses the official `@openclaw/discord` plugin. Its reviewed version and
voice defaults are pinned in `config/discord.json`. The container installs or
updates that exact package through OpenClaw's official npm installer after startup migrations
when Discord setup is requested. Package files and installer metadata live on
the persistent `/data` volume; subsequent starts reuse the matching version.

## Railway variables

Set these on the existing `openclaw` service. Keep secret values in Railway.

| Variable | Purpose |
| --- | --- |
| `OPENCLAW_DISCORD_ENABLED=1` | Request Discord setup at startup |
| `DISCORD_BOT_TOKEN` | Secret bot token from Discord Developer Portal → Bot |
| `OPENAI_API_KEY` | Secret API key with access to the configured realtime model |
| `DISCORD_GUILD_ID` | Server ID |
| `DISCORD_USER_ID` | Your user ID; added to this server's authorized users |
| `DISCORD_VOICE_CHANNEL_ID` | Voice channel to permit and join when occupied |

`OPENCLAW_GATEWAY_TOKEN` remains necessary for the existing web gateway. No
Discord client secret, user account token, or telephony credentials are needed.
`DISCORD_TOKEN` is not the supported default bot-token variable.

Enabling setup without a bot token installs the plugin but leaves channel
activation pending. Adding `DISCORD_BOT_TOKEN` and redeploying completes it. If
no voice-channel ID is supplied, a fresh config denies voice joins until a room
is configured. Existing voice residency rules are preserved in that case.
Setting `OPENCLAW_DISCORD_ENABLED=0` stops environment-driven setup; it does not
disable an already configured channel. Use OpenClaw's channel settings to do that.

Existing agents, other channels, routing, and provider settings are preserved.
Fresh server configuration admits only the selected voice channel. Existing
server channel allowlists are extended to include that room.
Before changing config, startup saves a private
`/data/.openclaw/openclaw.json.railclaw-pre-discord` backup. Environment-provided
IDs and credentials take effect on each startup. Remove the setup flag and token
variable if you want to manage the Discord config entirely through OpenClaw.

## Discord application

1. Create a bot in <https://discord.com/developers/applications>.
2. Privileged intents are unnecessary for the default voice/DM setup. For full
   guild message content, enable Message Content Intent in Discord and set
   `channels.discord.intents.messageContent=true`. Server Members Intent is
   needed for role-based access rules.
3. Invite it using the `bot` and `applications.commands` scopes.
4. Give it View Channel, Send Messages, and Read Message History in the channels
   it should use. Give it Connect and Speak in the configured voice channel.
5. Enable Developer Mode in Discord and copy the server, user, and voice-channel
   IDs into the Railway variables above.

Server text messages retain OpenClaw's existing mention policy. New config uses
the server allowlist and DM pairing. New voice configuration uses `agent-proxy` with OpenAI
`gpt-realtime-2.1` and the `cedar` voice unless existing realtime settings override
those defaults. DAVE encryption stays enabled. The voice frontend delegates work
to the routed OpenClaw agent; its normal model configuration is preserved.

Startup preserves an explicitly configured voice mode, consultation policy, and
realtime instructions. For more direct voice replies, set
`channels.discord.voice.mode` to `bidi` and
`channels.discord.voice.realtime.consultPolicy` to `auto`. The realtime model
can then answer directly and consult the routed agent when needed. Set
`channels.discord.voice.realtime.instructions` to request one or two short
sentences per spoken reply.

## Verify

After a deployment with the variables configured:

```sh
openclaw plugins info discord --json
openclaw channels status --probe
openclaw channels capabilities --channel discord --target channel:VOICE_CHANNEL_ID
```

Join the voice channel and check that the bot follows. In Discord, use
`/vc status`, `/vc join channel:VOICE_CHANNEL_ID`, and `/vc leave` as needed.
Test both microphone input and spoken output. A working `/healthz` endpoint only
checks the web process. Discord voice also needs its separate WebSocket and
outbound UDP transport with returning packets. No extra Railway HTTP or TCP
proxy is required for that client connection.

For a one-to-one call, create a private voice channel in your own server and add
only yourself and the bot. Server owners and administrators retain Discord's
normal access. Ordinary Discord DM calls are not supported by this integration.

`ffmpeg` and `ffprobe` are included for voice-message attachments and media
conversion. Realtime voice uses the Discord plugin's bundled Opus codec.

References: [OpenClaw Discord voice](https://docs.openclaw.ai/channels/discord/voice-channels),
[Discord setup](https://docs.openclaw.ai/channels/discord/setup),
[Discord voice transport](https://docs.discord.com/developers/topics/voice-connections).
