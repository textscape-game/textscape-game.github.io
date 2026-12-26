# Running a Textscape online server (with Caddy)

Textscape's multiplayer rooms run on `server.py`, a single Python file with no dependencies. The game itself stays on https://textscape-game.github.io/: your server relays positions and chat between players in the same room and, if you turn it on, keeps cloud saves (section 6). Players pick your server in Multiplayer > Server.

**You need:**
- Python 3.8 or newer;
- Caddy, with a subdomain (e.g. `textscape.your-domain.com`) pointing at the server.

Only ports 80 and 443 (Caddy's) need to be open. `server.py` listens on 127.0.0.1 only.

## 1. Get the code
```sh
sudo git clone https://github.com/textscape-game/textscape-game.github.io.git /opt/textscape
```

## 2. Try it once by hand
```sh
python3 /opt/textscape/server.py --bind 127.0.0.1 --port 7878 --trust-proxy \
  --origins https://textscape-game.github.io,https://mladiburneraccount.github.io \
  --site https://textscape-game.github.io/
```
- `--origins`: only the game's website may connect. A copy of the game opened from a file or hosted elsewhere is refused (it may have been edited). The second address is the game's old one.
- `--trust-proxy`: the player's address comes from the last `X-Forwarded-For` entry, which Caddy sets. The server limits connections and wrong room codes per address.
  - **If Cloudflare's proxy (orange cloud) is in front of Caddy**, every player would look like a Cloudflare address. Use `--ip-header CF-Connecting-IP` instead of `--trust-proxy`.
- `--site`: the server's front page sends visitors to the game.

Ctrl+C stops it.

## 3. Caddyfile
```
textscape.your-domain.com {
	reverse_proxy 127.0.0.1:7878
}
```
Caddy gets the HTTPS certificate and passes WebSockets through by itself. Then run `sudo systemctl reload caddy`.

## 4. Keep it running (systemd)
Save as `/etc/systemd/system/textscape.service`:
```ini
[Unit]
Description=Textscape online server
After=network-online.target
Wants=network-online.target

[Service]
DynamicUser=yes
ExecStart=/usr/bin/python3 /opt/textscape/server.py --bind 127.0.0.1 --port 7878 --trust-proxy --origins https://textscape-game.github.io,https://mladiburneraccount.github.io --site https://textscape-game.github.io/
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```
```sh
sudo systemctl daemon-reload
sudo systemctl enable --now textscape
journalctl -u textscape -f     # the log
```
The log has only rooms opening and closing, and counts. It never holds names, chat or addresses.

Not on Linux? `server.py` runs the same on Windows and macOS. Use Task Scheduler (Windows) or launchd (macOS) to start it at boot and restart it.

## 5. Check
```sh
curl https://textscape.your-domain.com/health    # ok
curl https://textscape.your-domain.com/rooms     # {"v": 2, "max": 16, "rooms": []}
curl -I https://textscape.your-domain.com/       # 302, Location: https://textscape-game.github.io/
```
Then send the game's owner the address, `https://textscape.your-domain.com`.

## 6. Cloud saves (optional)
Players can log in with Discord and keep a copy of their saves on your server. It's off unless you turn it on, and needs nothing installed (only the `openssl` program, which nearly every Linux has): the accounts are one SQLite file.

**You'd be storing personal data:** each player's Discord ID, their saves (with their player name and the levels they made), and dates. No Discord names, e-mails or passwords, and there's no Discord secret on your server. The game links to https://textscape-game.github.io/privacy.html, which tells players this.

1. Tell the game's owner your server's address: they allow `https://textscape.your-domain.com/cloud/callback` in the Discord application.
2. In `/etc/systemd/system/textscape.service`, add a line under `DynamicUser=yes` (the folder `/var/lib/textscape`, which only the service can read):
   ```ini
   StateDirectory=textscape
   StateDirectoryMode=0700
   ```
   and at the end of the `ExecStart=` line:
   ```
   --cloud /var/lib/textscape --cloud-url https://textscape.your-domain.com
   ```
3. `sudo systemctl daemon-reload && sudo systemctl restart textscape`. The log says "with cloud saves".
4. Check:
   ```sh
   curl -H "Origin: https://textscape-game.github.io" https://textscape.your-domain.com/cloud/status    # {"cloud":1,"key":"..."}
   ```
   Tell the game's owner that it runs. They copy the `key` (it's public) into the game, and special looks for testers and the admin panel start working for everyone. An empty key means `openssl` is missing.

**`/var/lib/textscape/key.pem` is secret:** whoever has it can sign admin orders for every game. It's made at the first start and only the service can read it. If it gets out or is lost: stop the service, delete it, start again, and tell the game's owner the new key.

**By hand** (from any folder):
```sh
sudo python3 /opt/textscape/cloud.py /var/lib/textscape stats
sudo python3 /opt/textscape/cloud.py /var/lib/textscape backup /root/textscape-2026-12-31.db   # a safe copy while it runs
sudo python3 /opt/textscape/cloud.py /var/lib/textscape logout DISCORD_ID    # on all their computers
sudo python3 /opt/textscape/cloud.py /var/lib/textscape delete DISCORD_ID    # the account and its saves
```
Keep backups private and delete old ones: they hold accounts that players may have deleted since. `backup` doesn't copy the key: copy `key.pem` once yourself, somewhere safe.

**Taking an admin's powers away at once.** Removing the role on Discord is not enough: a login keeps the powers it started with until it ends (up to 30 days), and so does every computer linked to it with a code.
1. The game's owner removes the role on Discord. This comes first, or the person can log in again and have it back.
2. `sudo python3 /opt/textscape/cloud.py /var/lib/textscape logout DISCORD_ID`. The server can keep running. All their logins end at once, and a link code they made stops working. Their saves stay. (For the ID: Discord's Developer Mode, right-click the person, Copy User ID.)
3. Run the same command again three minutes later. A login that was already on its way in step 1 can still arrive with the old role.
4. If they are in a game right now, its host should kick them, or another admin closes it. Orders signed before step 2 still work in that one game, for up to a day.

## Updating
When the game's owner says the server changed:
```sh
cd /opt/textscape && sudo git pull && sudo systemctl restart textscape
```
Games in progress reconnect by themselves within a few seconds. If the server falls behind, players are told the server "runs another version of the game", and can pick another server.

## Good to know
- **What the server sees:** players' internet addresses, names, chat, and positions in the game, as any game server does. `server.py` keeps none of it on disk (cloud saves, if on, are section 6). Caddy logs requests only if a `log` directive is added.
- **Limits:** 16 players a room, 200 rooms, 400 connections. They're set at the top of `server.py`. Cloud saves: 2 MB each (and the one before it), 2 GB in all, at the top of `cloud.py`. The 2 GB count what is in use (`stats` shows it): `cloud.db` never gets smaller, but the room of deleted saves is used again.
