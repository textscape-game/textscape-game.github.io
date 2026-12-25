#!/usr/bin/env python3
"""Textscape online server: game rooms for multiplayer.

In the game, one player picks Multiplayer > Host a game and gets a short room code.
Public games are also listed for everyone; private ones can only be joined with the code.
Friends pick Join with a code, or a game from the public list. The server passes
positions, chat and shared levels between the players in the same room. Every game runs
its own physics, so other players are "ghosts" you can see but not touch.

Standard library only: Python 3.8+ on Linux, macOS or Windows. Made to run on Render
(it listens on $PORT). It also runs on your own computer, for testing:

    python3 server.py        (on Windows: python server.py)
    then open http://localhost:7878  (the server serves the game too)

Options (each also works as an environment variable, which is how Render passes them):
    --port N        PORT=N          port to listen on (default 7878)
    --bind ADDR     BIND=ADDR       address to listen on (default: all)
    --origins LIST  ORIGINS=LIST    only pages from these sites may connect, comma-separated,
                                    e.g. https://you.github.io,null  ("null" = opened from a file).
                                    Default: any page.
    --ip-header H   IP_HEADER=H     take players' addresses from this one header, set by the proxy in
                                    front of the server. On Render the default is CF-Connecting-IP
                                    (Cloudflare sets it and refuses requests that fake it).
                                    IP_HEADER=none turns that default off.
    --trust-proxy   TRUST_PROXY=1   take players' addresses from X-Forwarded-For (the last entry),
                                    for a proxy that adds itself last. Not right for Render: there the
                                    last entry is Render's own internal address.
    --site URL      SITE_URL=URL    the game's own website (e.g. its GitHub Pages address): the server's
                                    front page then sends visitors there (with ?room= links intact),
                                    so there is one place to play. Rooms, /health and /rooms work as
                                    before. Default: the server shows the game itself.
    --cloud FOLDER  CLOUD_DIR=...   cloud saves and the Discord login (cloud.py), kept in this folder.
                                    Needs --site, --origins and --cloud-url. Default: off.
    --cloud-url URL CLOUD_URL=URL   this server's own public address. Discord sends players back to it, and
                                    an admin's orders name it (without it they are refused).
Ctrl+C stops it.
"""
import argparse
import base64
import collections
import hashlib
import json
import os
import queue
import re
import secrets
import socket
import struct
import threading
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

PROTOCOL = 2                    # bumped when the messages change; older pages are told to reload
GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'   # fixed by the WebSocket standard
ROOT = os.path.dirname(os.path.abspath(__file__))
STATIC = re.compile(r'^/(index\.html|privacy\.html|style\.css|js/[A-Za-z0-9_/-]+\.js)$')   # all the game needs

MAX_PER_ROOM = 16
MAX_ROOMS = 200
MAX_CLIENTS = 400
MAX_LISTED = 40                 # public games in the list
MAX_FRAME = 512 * 1024          # a shared level can be a few hundred KB at most
MAX_SMALL = 4096                # every other message is tiny
MAX_BACKLOG = 2 * 1024 * 1024   # unsent bytes for one player before we give up on them
RATE, BURST = 60, 120           # messages per second on average, and the slack on top
# Per internet address. Generous, because a whole school (or home) shares one address.
MAX_PER_ADDR = 60               # open connections: one machine can't take every place
MAX_FAILS, FAIL_WINDOW = 30, 60 # codes that don't exist, per minute: stops guessing private games
HELLO_WITHIN = 20               # seconds a new connection gets to say hello
SILENT_DROP = 60                # players we have not heard from in this long are dropped
CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'   # no 0/O or 1/I: easy to read out loud
CODE_LEN = 4
RELAYED = {'st', 'ev', 'chat', 'lvreq', 'lvdata'}
DEFAULT_COLOR = '#e8e8e8'

lock = threading.Lock()         # guards clients, rooms, addrs, next_id and each room's members, host and banned
clients = {}                    # id -> Client (every open connection)
rooms = {}                      # code -> Room
addrs = {}                      # internet address -> Addr (kept in memory only, never logged)
next_id = 1
allowed_origins = None          # None = any page may connect
trust_proxy = False             # take addresses from X-Forwarded-For
ip_header = ''                  # take addresses from this header ('' = don't)
ip_header_seen = None           # logged once: was ip_header there? (never the address itself)
site_url = ''                   # the front page redirects here ('' = serve the game)
cloud = None                    # cloud saves (cloud.py), only with --cloud


def log(text):
    print(time.strftime('%H:%M:%S ') + text, flush=True)


def clean_text(s, n):
    return ''.join(ch for ch in str(s or '') if 32 <= ord(ch) < 127).strip()[:n]


def clean_color(c):
    c = str(c or '')
    ok = len(c) == 7 and c[0] == '#' and all(ch in '0123456789abcdefABCDEF' for ch in c[1:])
    return c.lower() if ok else DEFAULT_COLOR


def clean_code(s):
    s = ''.join(ch for ch in str(s or '').upper() if ch.isascii() and ch.isalnum())
    return s if 4 <= len(s) <= 8 else ''


def new_code():                 # call with lock held
    while True:
        code = ''.join(secrets.choice(CODE_CHARS) for _ in range(CODE_LEN))
        if code not in rooms:
            return code


class Addr:
    """What one internet address is doing: open connections, and recent tries of codes that don't exist."""
    def __init__(self):
        self.conns = 0
        self.fails = collections.deque()

    def prune(self, now):
        while self.fails and now - self.fails[0] > FAIL_WINDOW:
            self.fails.popleft()

    def guessing(self, now):
        self.prune(now)
        return len(self.fails) >= MAX_FAILS


class Room:
    def __init__(self, code, public, name):
        self.code = code
        self.public = public
        self.name = name
        self.members = {}       # id -> Client, in the order they came
        self.host = 0           # who may kick: whoever opened it, then whoever has been here longest
        self.banned = set()     # addresses kicked from a public game (gone with the room)


class Client:
    def __init__(self, cid, sock, addr=''):
        self.id = cid
        self.sock = sock
        self.addr = addr
        self.name = 'player%d' % cid
        self.color = DEFAULT_COLOR
        self.room = None
        self.since = self.last = time.time()
        self.tokens, self.tokens_t = BURST, self.since
        self.closing = False    # we said goodbye: stop reading
        self.dead = False       # the connection is gone or hopeless: send nothing more
        # Messages go out through a queue and a writer thread, so a player whose connection
        # stalls (a laptop lid closed mid-game) never holds up everyone else in the room.
        self.out = queue.Queue()
        self.backlog = 0
        self.qlock = threading.Lock()
        self.writer = threading.Thread(target=self.write_loop, daemon=True)
        self.writer.start()

    def info(self):
        return {'id': self.id, 'name': self.name, 'color': self.color}

    def send_frame(self, opcode, data):
        n = len(data)
        if n < 126:
            head = struct.pack('!BB', 0x80 | opcode, n)
        elif n < 65536:
            head = struct.pack('!BBH', 0x80 | opcode, 126, n)
        else:
            head = struct.pack('!BBQ', 0x80 | opcode, 127, n)
        frame = head + data
        with self.qlock:
            if self.dead:
                return
            if self.backlog + len(frame) > MAX_BACKLOG:
                self.dead = True
            else:
                self.backlog += len(frame)
        if self.dead:
            drop(self)
            return
        self.out.put(frame)

    def send(self, obj):
        self.send_frame(0x1, json.dumps(obj, separators=(',', ':')).encode('utf-8'))

    def write_loop(self):
        while True:
            frame = self.out.get()
            if frame is None:
                return
            try:
                self.sock.sendall(frame)
            except OSError:                 # gone, or stuck for SILENT_DROP seconds
                drop(self)
                return
            with self.qlock:
                self.backlog -= len(frame)

    def allow(self):
        """Rate limit: True while the player stays under RATE messages a second (plus BURST)."""
        now = time.time()
        self.tokens = min(BURST, self.tokens + (now - self.tokens_t) * RATE)
        self.tokens_t = now
        self.tokens -= 1
        return self.tokens >= 0

    def refuse(self, why):
        self.send({'t': 'nope', 'why': why})
        self.send_frame(0x8, struct.pack('!H', 1000))
        self.closing = True

    def kill(self):
        """Shut the connection. On Linux this also wakes a reader or writer stuck on it; on
        Windows it may not, so nothing relies on that (see drop() and the socket timeout)."""
        try:
            self.sock.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass

    def finish(self):
        """Let the writer send what is queued (e.g. a goodbye), then stop it."""
        self.out.put(None)
        self.writer.join(3)


def broadcast(room, obj, exclude=None):
    data = json.dumps(obj, separators=(',', ':')).encode('utf-8')
    with lock:
        targets = [c for c in room.members.values() if c.id != exclude]
    for c in targets:
        c.send_frame(0x1, data)


def public_rooms():
    with lock:
        listed = sorted((r for r in rooms.values() if r.public and r.members), key=lambda r: -len(r.members))
        return {'v': PROTOCOL, 'max': MAX_PER_ROOM,
                'rooms': [{'code': r.code, 'name': r.name, 'n': len(r.members)} for r in listed[:MAX_LISTED]]}


def counts():
    return '%d rooms, %d players' % (len(rooms), sum(len(r.members) for r in rooms.values()))


# ---------- WebSocket frames ----------
def read_exact(f, n):
    data = f.read(n)
    if data is None or len(data) < n:
        raise ConnectionError('closed')
    return data


def unmask(data, mask):
    n = len(data)
    if not n:
        return data
    m = (mask * (n // 4 + 1))[:n]
    return (int.from_bytes(data, 'big') ^ int.from_bytes(m, 'big')).to_bytes(n, 'big')


def read_message(f):
    """Read one complete message: returns (opcode, payload bytes)."""
    parts, size, first_op = [], 0, None
    while True:
        b1, b2 = read_exact(f, 2)
        fin, op = b1 & 0x80, b1 & 0x0F
        n = b2 & 0x7F
        if n == 126:
            n = struct.unpack('!H', read_exact(f, 2))[0]
        elif n == 127:
            n = struct.unpack('!Q', read_exact(f, 8))[0]
        if n > MAX_FRAME:
            raise ConnectionError('message too big')
        mask = read_exact(f, 4) if b2 & 0x80 else None
        data = read_exact(f, n)
        if mask:
            data = unmask(data, mask)
        if op >= 0x8:                       # control frames come whole, even mid-message
            return op, data
        if first_op is None:
            first_op = op
        size += n
        if data:                            # (empty pieces would pile up without ever reaching the limit)
            parts.append(data)
        if size > MAX_FRAME:                # (a running total: summing the parts each time let a message
                                            # in thousands of tiny pieces keep the server busy for minutes)
            raise ConnectionError('message too big')
        if fin:
            return first_op, b''.join(parts)


# ---------- messages ----------
def hello(c, msg):
    """First hello: host a new room, or join one by code. Later hellos: a new name or color."""
    c.name = clean_text(msg.get('name'), 12) or c.name
    c.color = clean_color(msg.get('color'))
    if c.room is not None:
        broadcast(c.room, dict(t='name', **c.info()), exclude=c.id)
        return
    if msg.get('v') != PROTOCOL:
        c.refuse('old')
        return
    code = clean_code(msg.get('room'))
    public = msg.get('public') is True
    why, room, made = None, None, False
    with lock:
        if msg.get('create') is True:
            if len(rooms) >= MAX_ROOMS:
                why = 'busy'
            else:
                room = Room(new_code(), public, (c.name + "'s game")[:24])
                made = True
        else:
            now = time.time()
            a = addrs.get(c.addr)
            if a is not None and a.guessing(now):
                why = 'slow'                # too many codes that don't exist from here: wait a minute
            else:
                room = rooms.get(code)
                if room is None and a is not None:
                    a.fails.append(now)     # a remake that reopens a room counts too (else it could be used to guess)
                if room is None and code and msg.get('remake') is True and len(rooms) < MAX_ROOMS:
                    # someone was in this room before the server restarted: open it again under the same code
                    room = Room(code, public, clean_text(msg.get('rname'), 24) or (c.name + "'s game")[:24])
                    made = True
                if room is None:
                    why = 'no-room'
                elif c.addr in room.banned:
                    why = 'kicked'
                elif len(room.members) >= MAX_PER_ROOM:
                    why = 'full'
        if not why:
            if made:
                rooms[room.code] = room
            others = [o.info() for o in room.members.values()]
            room.members[c.id] = c
            c.room = room
            if made:
                room.host = c.id
            host = room.host
            summary = counts()
    if why:
        c.refuse(why)
        return
    c.send({'t': 'welcome', 'v': PROTOCOL, 'id': c.id, 'room': room.code, 'public': room.public,
            'name': room.name, 'players': others, 'host': host})
    broadcast(room, dict(t='join', **c.info()), exclude=c.id)
    if made:
        log('room opened (%s) - %s' % ('public' if room.public else 'private', summary))


def keep_out(room, target):         # call with lock held
    """Kicked from a public game: their address can't come back while the game lasts, unless someone still in
    it has the same one."""
    if room.public and target.addr and all(o.addr != target.addr for o in room.members.values() if o is not target):
        room.banned.add(target.addr)


def kick(c, to):
    """The host removes a player. In a public game their address can't come back while the game
    lasts, unless someone still in it has the same one (a whole school shares an address). A private
    game's code only goes to friends, so there they can come back with it."""
    with lock:
        room = c.room
        if room is None or room.host != c.id or type(to) is not int or to == c.id:
            return
        target = room.members.pop(to, None)
        if target is None:
            return
        target.room = None
        keep_out(room, target)
    target.refuse('kicked')     # (still in clients: if they stay connected, keepalive drops them)
    broadcast(room, {'t': 'leave', 'id': to, 'why': 'kicked'})


def handle(c, text):
    """One text message from a player. Returns True when they said goodbye ('bye')."""
    if c.closing:
        return True             # refused or kicked: a quick hello must not let them back in
    try:
        msg = json.loads(text)
    except ValueError:
        return
    if not isinstance(msg, dict):
        return
    t = msg.get('t')
    if t == 'hello':
        hello(c, msg)
        return
    if t == 'bye':
        # Leaving. Browsers also send a WebSocket close, but on Render it reaches us late (seconds,
        # until the next ping), and an empty game would stay listed until then.
        return True
    if t == 'kick':
        kick(c, msg.get('to'))
        return
    room = c.room
    if room is None or t not in RELAYED:
        return
    if t != 'lvdata' and len(text) > MAX_SMALL:
        return
    if t == 'chat':
        line = clean_text(msg.get('m'), 100)
        if not line:
            return
        msg = {'t': 'chat', 'm': line}
    msg['id'] = c.id
    to = msg.pop('to', None)
    if to is None:
        broadcast(room, msg, exclude=c.id)
        return
    with lock:
        target = room.members.get(to) if type(to) is int else None
    if target:
        target.send(msg)


def leave(c, why=None):
    with lock:
        if clients.pop(c.id, None) is not None:     # (leave can run twice for one player)
            a = addrs.get(c.addr)
            if a is not None:
                a.conns -= 1
        room, c.room = c.room, None
        host = 0                                    # the new one, if the host left
        if room:
            room.members.pop(c.id, None)
            if not room.members:
                rooms.pop(room.code, None)
            elif room.host == c.id:
                host = room.host = next(iter(room.members))
        summary = counts()
    if room and room.members:
        broadcast(room, dict(t='leave', id=c.id, **({'why': why} if why else {})))
        if host:
            broadcast(room, {'t': 'host', 'id': host})
    elif room:
        log('room closed - ' + summary)


def drop(c):
    """Give up on a player now: out of their room (the others are told) and the connection shut.
    Their threads end by themselves: right away on Linux, within SILENT_DROP seconds anywhere."""
    c.dead = True
    leave(c)
    c.kill()


# ---------- admins ----------
# An admin's page asks the cloud server (cloud.py) for a signed order and brings it to POST /admin on the
# server it is for. Nothing here knows who the admins are: the signature says it is one of them.
SHA256_RSA = bytes.fromhex('3031300d060960864801650304020105000420')     # (how PKCS #1 writes "a SHA-256 hash")
admin_key = 0                   # the public key (RSA modulus): CLOUD_KEY in js/config.js, or cloud.py's own
own_url = ''                    # this server's public address: orders for another one are refused
used_orders = {}                # n of every order still good -> when it ends (guarded by lock)


def key_number(text):
    try:
        n = int.from_bytes(base64.urlsafe_b64decode(text + '=' * (-len(text) % 4)), 'big')
    except ValueError:
        return 0
    return n if n.bit_length() == 2048 else 0


def key_in_game():
    """CLOUD_KEY in js/config.js: one place for the browsers and the servers."""
    try:
        with open(os.path.join(ROOT, 'js', 'config.js'), encoding='utf-8') as f:
            m = re.search(r"^\s*CLOUD_KEY:\s*'([A-Za-z0-9_-]*)'", f.read(), re.M)
    except OSError:
        return ''
    return m.group(1) if m else ''


def signed(text, sig):
    """Did the cloud server's key sign this text? (RSASSA-PKCS1-v1_5: the whole block is compared.)"""
    try:
        raw = base64.urlsafe_b64decode(sig + '=' * (-len(sig) % 4))
    except ValueError:
        return False
    if not admin_key or len(raw) != 256 or int.from_bytes(raw, 'big') >= admin_key:
        return False
    end = SHA256_RSA + hashlib.sha256(text.encode('utf-8')).digest()
    want = b'\x00\x01' + b'\xff' * (253 - len(end)) + b'\x00' + end
    return pow(int.from_bytes(raw, 'big'), 65537, admin_key).to_bytes(256, 'big') == want


def admin_order(body):
    """-> (HTTP status, answer). body: { s: the order's text, g: its signature }, as cloud.py made it."""
    try:
        msg = json.loads(body.decode('utf-8'))
        text, sig = msg['s'], msg['g']
        if not (isinstance(text, str) and isinstance(sig, str) and signed(text, sig)):
            return 403, {'err': 'signature'}
        order = json.loads(text)
        if order.get('k') != 'server' or not own_url or order.get('place') != own_url:
            return 403, {'err': 'place'}
        do, n, ends = order['do'], order['n'], order['ends']
    except (ValueError, KeyError, TypeError, AttributeError, RecursionError):
        return 400, {'err': 'what'}
    now = time.time()
    with lock:
        for k in [k for k, e in used_orders.items() if e < now]:
            del used_orders[k]
        if ends < now or n in used_orders:
            return 403, {'err': 'late'}
        used_orders[n] = ends
        code = do.get('who') or do.get('kick') or do.get('close')
        room = rooms.get(code) if code else None
        everywhere = list(rooms.values())
        members = list(room.members.values()) if room else []
        if code and (room is None or not room.public):
            return 404, {'err': 'game'}         # (a private one: not an admin's business)
        targets = members if 'close' in do else [c for c in members if 'kick' in do and c.id == do.get('id')]
        if 'kick' in do:
            for c in targets:
                keep_out(room, c)
    if 'say' in do:
        for r in everywhere:
            broadcast(r, {'t': 'adm', 'say': do['say']})
        return 200, {'games': len(everywhere)}
    if 'who' in do:
        return 200, {'players': [[c.id, c.name] for c in members]}
    for c in targets:
        c.refuse('closed' if 'close' in do else 'admin')
        leave(c, 'kicked')
    if 'close' in do:
        log('an admin closed a game')
    return (200, {}) if targets else (404, {'err': 'player'})


def serve_client(rfile, sock, addr):
    global next_id
    with lock:
        a = addrs.setdefault(addr, Addr())
        busy = len(clients) >= MAX_CLIENTS or a.conns >= MAX_PER_ADDR
        if not busy:
            a.conns += 1
            cid = next_id
            next_id += 1
            c = clients[cid] = Client(cid, sock, addr)
    if busy:
        tmp = Client(0, sock, addr)
        tmp.refuse('busy')
        tmp.finish()
        return
    try:
        while not c.closing:
            op, data = read_message(rfile)
            c.last = time.time()
            if not c.allow():
                raise ConnectionError('too many messages')
            if op == 0x8:                   # close
                c.send_frame(0x8, data[:2])
                break
            if op == 0x9:                   # ping -> pong
                c.send_frame(0xA, data)
            elif op == 0x1:
                if handle(c, data.decode('utf-8', 'replace')):
                    break
    except (ConnectionError, OSError, ValueError, struct.error):
        pass
    finally:
        leave(c)
        c.finish()


def keepalive():
    """Ping everyone now and then (keeps proxies from closing quiet connections); drop the silent."""
    while True:
        time.sleep(15)
        now = time.time()
        with lock:
            snapshot = list(clients.values())
            for addr, a in list(addrs.items()):    # forget addresses with nothing going on
                a.prune(now)
                if a.conns <= 0 and not a.fails:
                    del addrs[addr]
        for c in snapshot:
            if now - c.last > SILENT_DROP or (c.room is None and now - c.since > HELLO_WITHIN):
                drop(c)
            else:
                c.send_frame(0x9, b'')


# ---------- HTTP ----------
class Handler(SimpleHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'           # browsers refuse a WebSocket upgrade over HTTP/1.0
    timeout = 120                           # idle keep-alive connections for files get closed
    server_version = 'textscape'
    sys_version = ''

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def log_message(self, fmt, *args):
        pass                                # keep the log readable (and free of addresses)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def parse_request(self):
        """A GET, HEAD or OPTIONS with a body: no. Nobody would read the body, so its bytes would count as the
        next request, and the proxy in front shares this connection between players: one would get another's
        answer (their login, their save)."""
        if not super().parse_request():
            return False
        if self.command in ('GET', 'HEAD', 'OPTIONS') and (
                self.headers.get('Transfer-Encoding') or any(n.strip() != '0' for n in self.headers.get_all('Content-Length', []))):
            self.close_connection = True
            self.send_error(400)
            return False
        return True

    def list_directory(self, path):
        self.send_error(404)
        return None

    def do_GET(self):
        self.route(head=False)

    def do_HEAD(self):
        self.route(head=True)

    def do_POST(self):
        self.to_cloud('POST')

    def do_PUT(self):
        self.to_cloud('PUT')

    def do_DELETE(self):
        self.to_cloud('DELETE')

    def do_OPTIONS(self):
        self.to_cloud('OPTIONS')

    def to_cloud(self, method):
        if cloud and self.path.startswith('/cloud/'):
            return cloud.http(self, method)
        if self.path == '/admin' and method in ('POST', 'OPTIONS'):
            return self.from_admin(method)
        self.close_connection = True        # (whatever came along with it stays unread)
        self.send_error(404 if self.path.startswith('/cloud/') else 501)

    def route(self, head):
        path = self.path.split('?', 1)[0]
        if path == '/ws' and not head:
            return self.upgrade()
        if cloud and path.startswith('/cloud/') and not head:
            return cloud.http(self, 'GET')
        if path == '/health':               # also wakes a sleeping free Render service
            return self.small(b'ok\n', 'text/plain; charset=utf-8', head)
        if path == '/rooms':                # the public games list
            return self.small(json.dumps(public_rooms()).encode('utf-8'), 'application/json', head)
        if path in ('/', '/index.html') and site_url:
            return self.to_site(head)
        if path == '/':
            path = '/index.html'
        if not STATIC.match(path):          # only the game's own files: nothing else in this folder
            self.send_error(404)
            return None
        self.path = path
        return super().do_HEAD() if head else super().do_GET()

    def from_admin(self, method):
        origin, n = self.headers.get('Origin', ''), self.headers.get('Content-Length', '')
        if allowed_origins is not None and origin not in allowed_origins:
            status, out, origin = 403, {'err': 'origin'}, ''
        elif method == 'OPTIONS':
            status, out = 200, {}
        elif not re.match(r'^\d{1,4}$', n) or int(n) > MAX_SMALL:
            status, out = 413, {'err': 'big'}
        else:
            status, out = admin_order(self.rfile.read(int(n)))
        body = json.dumps(out, separators=(',', ':')).encode()
        self.send_response(status)
        if origin:
            self.send_header('Access-Control-Allow-Origin', origin)
            self.send_header('Access-Control-Allow-Headers', 'Content-Type')
            self.send_header('Access-Control-Max-Age', '600')
        self.send_header('Vary', 'Origin')
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Connection', 'close')
        self.close_connection = True
        self.end_headers()
        self.wfile.write(body)

    def to_site(self, head):
        """The game lives on its own website: send the visitor there, keeping ?room=CODE."""
        query = self.path.split('?', 1)[1] if '?' in self.path else ''
        target = site_url + ('?' + query if query else '')
        self.send_response(302)
        self.send_header('Location', target)
        self.send_header('Content-Length', '0')
        self.end_headers()

    def small(self, body, ctype, head):
        self.send_response(200)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Access-Control-Allow-Origin', '*')   # the game may be on another site
        self.end_headers()
        if not head:
            self.wfile.write(body)

    def upgrade(self):
        key = self.headers.get('Sec-WebSocket-Key')
        if not key or 'websocket' not in self.headers.get('Upgrade', '').lower():
            self.send_error(400, 'expected a WebSocket')
            return
        if allowed_origins is not None and self.headers.get('Origin', '') not in allowed_origins:
            self.send_error(403, 'this page may not connect')
            return
        accept = base64.b64encode(hashlib.sha1((key + GUID).encode()).digest()).decode()
        self.send_response_only(101, 'Switching Protocols')
        self.send_header('Upgrade', 'websocket')
        self.send_header('Connection', 'Upgrade')
        self.send_header('Sec-WebSocket-Accept', accept)
        SimpleHTTPRequestHandler.end_headers(self)
        self.wfile.flush()
        self.close_connection = True
        # Players send something at least every second (and answer our pings), so a read or a
        # write stuck this long means the connection is dead. This ends its threads on any OS.
        self.connection.settimeout(SILENT_DROP)
        serve_client(self.rfile, self.connection, self.player_addr())

    def player_addr(self):
        """The player's internet address. Behind a proxy: the header it sets (on Render,
        CF-Connecting-IP), or the last X-Forwarded-For entry (earlier entries can be made up).
        Otherwise the connection's own address."""
        global ip_header_seen
        if ip_header:
            value = self.headers.get(ip_header, '').strip()
            if ip_header_seen is None:
                ip_header_seen = bool(value)
                log(('player addresses: from %s' if value else
                     'warning: %s missing, using the connection address') % ip_header)
            if value:
                return value[:64]
        if trust_proxy:
            hops = [h.strip() for h in self.headers.get('X-Forwarded-For', '').split(',') if h.strip()]
            if hops:
                return hops[-1][:64]
        return self.client_address[0]


def main():
    global allowed_origins, trust_proxy, ip_header, site_url, cloud, admin_key, own_url
    ap = argparse.ArgumentParser(description='Textscape online server (multiplayer rooms).')
    ap.add_argument('--port', type=int, default=int(os.environ.get('PORT') or 7878), help='port (default 7878, or $PORT)')
    ap.add_argument('--bind', default=os.environ.get('BIND') or '0.0.0.0', help='address to listen on (default: all)')
    ap.add_argument('--origins', default=os.environ.get('ORIGINS') or '',
                    help='comma-separated sites allowed to connect (default: any)')
    ap.add_argument('--ip-header', default=os.environ.get('IP_HEADER') or
                    ('CF-Connecting-IP' if os.environ.get('RENDER') else ''),
                    help="take players' addresses from this header (default on Render: CF-Connecting-IP)")
    ap.add_argument('--trust-proxy', action='store_true',
                    help="take players' addresses from the last X-Forwarded-For entry (or TRUST_PROXY=1)")
    ap.add_argument('--site', default=os.environ.get('SITE_URL') or '',
                    help="the game's own website: the front page sends visitors there (or SITE_URL)")
    ap.add_argument('--cloud', default=os.environ.get('CLOUD_DIR') or '', metavar='FOLDER',
                    help='turn on cloud saves (cloud.py) and keep them in this folder (or CLOUD_DIR)')
    ap.add_argument('--cloud-url', default=os.environ.get('CLOUD_URL') or '',
                    help="this server's own public address, for --cloud and for admins' orders (or CLOUD_URL)")
    args = ap.parse_args()
    if args.origins.strip():
        allowed_origins = {o.strip().rstrip('/') for o in args.origins.split(',') if o.strip()}
    ip_header = '' if args.ip_header.strip().lower() in ('', 'none') else args.ip_header.strip()
    trust_proxy = args.trust_proxy or os.environ.get('TRUST_PROXY', '') == '1'
    site_url = args.site.strip()
    if site_url and not re.match(r'^https?://[^\s?#]+$', site_url):
        print('--site / SITE_URL must be a web address like https://you.github.io/game/ (no ? or #)')
        return 1
    if args.cloud:
        from cloud import Cloud
        try:
            cloud = Cloud(args.cloud, args.cloud_url.strip(), site_url, allowed_origins, log)
        except (ValueError, OSError) as e:
            print('Cloud saves: %s' % e)
            return 1
    own_url = args.cloud_url.strip().rstrip('/')
    in_game, here = os.environ.get('CLOUD_KEY') or key_in_game(), cloud.signer.public if cloud else ''
    admin_key = key_number(here or in_game)
    if here and here != in_game:
        log('the game has another CLOUD_KEY (js/config.js) than this server. Its owner needs this one: ' + here)

    ThreadingHTTPServer.daemon_threads = True
    try:
        server = ThreadingHTTPServer((args.bind, args.port), Handler)
    except OSError as e:
        print('Could not listen on port %d: %s' % (args.port, e))
        print('Is the server already running? Or pick another port: python3 server.py --port 7879')
        return 1
    threading.Thread(target=keepalive, daemon=True).start()
    log('Textscape server running on port %d%s' % (args.port, ', with cloud saves' if cloud else ''))
    if not os.environ.get('RENDER'):
        print('  Play on this computer: http://localhost:%d' % args.port +
              ('  (sends you to %s)' % site_url if site_url else ''))
        if allowed_origins:
            print('  Pages allowed to connect: ' + ', '.join(sorted(allowed_origins)))
        print('  Ctrl+C stops it.', flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print('\nServer stopped.')
    finally:
        server.server_close()
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
