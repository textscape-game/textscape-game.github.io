# Running a Textscape online server (with Caddy)

Textscape's multiplayer rooms run on `server.py`, a single Python file with no dependencies. The game itself stays on https://textscape-game.github.io/: your server only relays positions and chat between players in the same room. Players pick your server in Multiplayer > Server.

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

## Updating
When the game's owner says the server changed:
```sh
cd /opt/textscape && sudo git pull && sudo systemctl restart textscape
```
Games in progress reconnect by themselves within a few seconds. If the server falls behind, players are told the server "runs another version of the game", and can pick another server.

## Good to know
- **What the server sees:** players' internet addresses, names, chat, and positions in the game, as any game server does. `server.py` keeps none of it on disk. Caddy logs requests only if a `log` directive is added.
- **Limits:** 16 players a room, 200 rooms, 400 connections. They're set at the top of `server.py`.
