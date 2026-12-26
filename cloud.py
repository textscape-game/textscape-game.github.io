"""Textscape cloud saves: an optional login with Discord, and one save per account.

Part of server.py, on only when it is started with --cloud FOLDER (see server-setup.md). Python
standard library only: the accounts are one SQLite file, FOLDER/cloud.db.

What is kept: the Discord ID, "tester" or "admin" (from the roles on Textscape's Discord server), the
save and the one before it, and dates. No names, no e-mail addresses, no Discord tokens. Logins and
link codes are kept only as hashes. Never log an ID, a code or an address.

Logging in (OAuth2 with PKCE, so this server holds no Discord secret):
  1. the page makes a random proof, keeps it, and opens /cloud/login?c=HASH-OF-PROOF
  2. Discord asks the player, then sends them to /cloud/callback; we ask Discord who it is
  3. we send them back to the game with a one-time ticket: SITE#cloud=TICKET
  4. the page trades ticket + proof for a session token (/cloud/claim). Without the proof the ticket is
     worth nothing, so nobody can log somebody else into their own account, or use a ticket they saw.

Signed papers (they work in every game, also on the other online server and peer-to-peer):
  - /cloud/pass: "player 5 in this game is a tester", for a tester or an admin who wears a special look;
  - /cloud/order: what an admin does, to a game ("low gravity": the players' browsers check it) or to an
    online server ("close that game": server.py checks it: admin_order).
  Each is a short JSON text and its RSA signature. FOLDER/key.pem signs, made at the first start by the
  openssl program (without it: no papers, the rest works). Its public half goes into js/config.js
  (CLOUD_KEY), where every browser and every online server finds it.

By hand, on the server:  python3 cloud.py FOLDER stats | backup FILE | logout DISCORD_ID | delete DISCORD_ID
"""
import base64
import collections
import hashlib
import hmac
import ipaddress
import json
import os
import re
import secrets
import sqlite3
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from contextlib import closing

# Public IDs, not secrets: the Discord application, Textscape's Discord server, and the roles that count.
APP = '1586015823103922340'
GUILD = '1586007394885042217'
ROLES = {'1586024567590097017': 'tester', '1586024564671123476': 'admin'}
SCOPES = 'identify guilds.members.read'
DISCORD = 'https://discord.com'
AGENT = 'DiscordBot (https://textscape-game.github.io, 1)'   # (Discord turns Python's own name away)

DAY = 86400
SESSION_DAYS, ADMIN_DAYS = 90, 30
MAX_SAVE = 2 * 1024 * 1024      # letters in a packed save
MAX_SMALL = 4096                # every other request
MAX_DB = 2 * 1024 * 1024 * 1024 # bytes of all accounts together: no upload may make it more than this
BODY_WITHIN = 60                # seconds for a whole upload
MAX_UPLOADS = 8                 # at the same time
LOGIN_WITHIN, TICKET_WITHIN = 600, 120   # seconds
MAX_WAITING = 2000              # logins on their way
RATE = 120                      # requests a minute from one address (a school shares one)
CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
CODE_LEN = 8
CODE_FOR = {'10m': 600, '1h': 3600, '1d': DAY, '1w': 7 * DAY}
CODE_TRIES = 3                  # wrong link codes from one address, then a cooldown...
CODE_WAITS = (60, 300, 900)     # ...longer each time
CODE_FORGET = 3600              # an hour without a wrong one: all forgotten
MAX_TEXT = 60                   # letters in an admin's big text or message
ORDER_WITHIN = 30               # seconds an order for a server is good for
MAX_BLOCKS, MAX_SETTINGS = 8, 6 # an admin's move: blocks in it, and settings of each
MAX_TARGETS = 16                # players it can name
MAX_MOVE = 700                  # letters of a move as JSON (browsers read papers up to 1000)
BLOCK_NAME = re.compile(r'[a-z]{1,12}')
PACKED = re.compile(r'[rj]\.[A-Za-z0-9_-]+')
RANDOM = re.compile(r'[A-Za-z0-9_-]{43}')   # 32 bytes as base64url


class No(Exception):
    """The answer is no: an HTTP status, a word for the page, and anything else it should know."""
    def __init__(self, status, why, **more):
        super().__init__(why)
        self.status, self.body = status, dict(more, err=why)


def b64(raw):
    return base64.urlsafe_b64encode(raw).decode().rstrip('=')


def digest(text):
    return hashlib.sha256(text.encode()).hexdigest()


def challenge(proof):
    return b64(hashlib.sha256(proof.encode()).digest())


def clean_code(s):
    return ''.join(ch for ch in str(s or '').upper()[:40] if ch in CODE_CHARS)


def words(grants):
    return [g for g in grants.split(',') if g]


class Store:
    """The accounts file. Every call opens it, does one transaction and closes it."""
    def __init__(self, folder):
        self.path = os.path.join(folder, 'cloud.db')
        with closing(self.open()) as db:
            db.executescript('''
                CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, made INTEGER NOT NULL,
                    rev INTEGER NOT NULL DEFAULT 0, save TEXT, saved INTEGER, prev TEXT, prev_saved INTEGER);
                CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, user TEXT NOT NULL,
                    grants TEXT NOT NULL, ends INTEGER NOT NULL);
                CREATE INDEX IF NOT EXISTS by_user ON sessions (user);
                CREATE TABLE IF NOT EXISTS codes (user TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE,
                    grants TEXT NOT NULL, ends INTEGER NOT NULL, session_ends INTEGER NOT NULL);''')

    def open(self):
        db = sqlite3.connect(self.path, timeout=10, isolation_level=None)
        db.row_factory = sqlite3.Row
        db.execute('PRAGMA secure_delete = ON')     # what is deleted is really gone from the file
        return db

    def run(self, work):
        """work(db) inside one transaction (nobody else writes meanwhile). No: undone, passed on."""
        with closing(self.open()) as db:
            db.execute('BEGIN IMMEDIATE')
            try:
                out = work(db)
            except BaseException:
                db.execute('ROLLBACK')
                raise
            db.execute('COMMIT')
            return out

    def size(self):
        return os.path.getsize(self.path)

    @staticmethod
    def used(db):
        """Bytes really in use. The file never gets smaller: what was deleted leaves free pages in it, which the
        next saves fill first. In a transaction this counts what it has changed so far. (Three numbers from the
        file's header: no work.)"""
        pages, free, size = (db.execute('PRAGMA ' + what).fetchone()[0] for what in ('page_count', 'freelist_count', 'page_size'))
        return (pages - free) * size

    # ---------- sessions ----------
    @staticmethod
    def _session(db, user, grants, ends):
        token = secrets.token_urlsafe(32)
        db.execute('INSERT INTO sessions VALUES (?, ?, ?, ?)', (digest(token), user, grants, ends))
        return {'token': token, 'grants': words(grants), 'ends': ends}

    def login(self, user, grants):
        now = int(time.time())

        def work(db):
            db.execute('DELETE FROM sessions WHERE ends <= ?', (now,))
            db.execute('DELETE FROM codes WHERE ends <= ?', (now,))
            db.execute('INSERT OR IGNORE INTO users (id, made) VALUES (?, ?)', (user, now))
            # a role taken away on Discord goes from this account's other computers and its code too
            for table in ('sessions', 'codes'):
                for row in db.execute('SELECT hash, grants FROM %s WHERE user = ?' % table, (user,)).fetchall():
                    left = ','.join(g for g in words(row['grants']) if g in grants)
                    db.execute('UPDATE %s SET grants = ? WHERE hash = ?' % table, (left, row['hash']))
            days = ADMIN_DAYS if 'admin' in grants else SESSION_DAYS
            return self._session(db, user, ','.join(grants), now + days * DAY)
        return self.run(work)

    def session(self, token):
        """Who is this? (None: nobody, or the login has ended)"""
        with closing(self.open()) as db:
            return db.execute('SELECT hash, user, grants, ends FROM sessions WHERE hash = ? AND ends > ?',
                              (digest(token), int(time.time()))).fetchone()

    def logout(self, token_hash):
        self.run(lambda db: db.execute('DELETE FROM sessions WHERE hash = ?', (token_hash,)))

    def logout_all(self, user):
        def work(db):
            db.execute('DELETE FROM codes WHERE user = ?', (user,))
            return db.execute('DELETE FROM sessions WHERE user = ?', (user,)).rowcount
        return self.run(work)

    def delete(self, user):
        def work(db):
            db.execute('DELETE FROM codes WHERE user = ?', (user,))
            db.execute('DELETE FROM sessions WHERE user = ?', (user,))
            return db.execute('DELETE FROM users WHERE id = ?', (user,)).rowcount
        return self.run(work)

    # ---------- link codes ----------
    def make_code(self, who, seconds, admin):
        now = int(time.time())
        code = ''.join(secrets.choice(CODE_CHARS) for _ in range(CODE_LEN))
        grants = ','.join(g for g in words(who['grants']) if g != 'admin' or admin)
        # (a login made with a code never outlasts the one that made it, or codes could keep one alive forever)
        ends = min(now + seconds, who['ends'])
        self.run(lambda db: db.execute('INSERT OR REPLACE INTO codes VALUES (?, ?, ?, ?, ?)',
                                       (who['user'], digest(code), grants, ends, who['ends'])))
        return {'code': code, 'ends': ends}

    def use_code(self, code):
        now = int(time.time())

        def work(db):
            row = db.execute('SELECT * FROM codes WHERE hash = ? AND ends > ?', (digest(code), now)).fetchone()
            if row is None:
                return None
            db.execute('DELETE FROM codes WHERE user = ?', (row['user'],))
            return self._session(db, row['user'], row['grants'], row['session_ends'])
        return self.run(work)

    # ---------- the save ----------
    def about(self, user):
        with closing(self.open()) as db:
            row = db.execute('SELECT rev, saved, prev_saved FROM users WHERE id = ?', (user,)).fetchone()
        return {'rev': row['rev'], 'at': row['saved'], 'before': row['prev_saved']} if row else None

    def load(self, user, before=False):
        with closing(self.open()) as db:
            row = db.execute('SELECT rev, save, saved, prev, prev_saved FROM users WHERE id = ?', (user,)).fetchone()
        data = row and row['prev' if before else 'save']
        if not data:
            raise No(404, 'nothing')
        return {'rev': row['rev'], 'at': row['prev_saved' if before else 'saved'], 'data': data}

    def save(self, user, rev, data):
        """rev: the save this computer last saw. Another one there now: no, until the player has heard.
        Too much for MAX_DB: no, and nothing has changed. That is looked at with the new save in place and before
        anybody else can write, so uploads at the same time can't get past it together."""
        now = int(time.time())

        def work(db):
            row = db.execute('SELECT rev, save, saved FROM users WHERE id = ?', (user,)).fetchone()
            if row is None:
                raise No(401, 'login')
            if row['save'] is not None and row['rev'] != rev:
                raise No(409, 'newer', rev=row['rev'], at=row['saved'])
            before = self.used(db)
            db.execute('UPDATE users SET prev = save, prev_saved = saved, save = ?, saved = ?, rev = rev + 1 WHERE id = ?',
                       (data, now, user))
            after = self.used(db)
            if after > MAX_DB and after > before:       # (one that takes no more room than what it replaces is fine)
                raise No(507, 'full')
        self.run(work)
        return self.about(user)

    def forget_save(self, user):
        self.run(lambda db: db.execute('UPDATE users SET save = NULL, saved = NULL, prev = NULL, prev_saved = NULL, '
                                       'rev = rev + 1 WHERE id = ?', (user,)))


class Limits:
    """Per internet address, in memory only: requests a minute, and wrong link codes."""
    def __init__(self):
        self.lock = threading.Lock()
        self.asked = {}         # address -> [minute, requests]
        self.wrong = {}         # address -> [wrong codes, no more until, the last one]

    @staticmethod
    def key(addr):
        """One customer of an internet provider gets a whole /64 of IPv6 addresses: count them as one."""
        try:
            ip = ipaddress.ip_address(addr.split('%')[0])
        except ValueError:
            return addr
        if ip.version == 6 and ip.ipv4_mapped is None:
            return str(ipaddress.ip_network((ip, 64), strict=False))
        return str(ip)

    def request(self, addr):
        minute = int(time.time() // 60)
        with self.lock:
            if len(self.asked) > 10000:
                self.asked = {k: v for k, v in self.asked.items() if v[0] == minute}
            a = self.asked.setdefault(self.key(addr), [minute, 0])
            if a[0] != minute:
                a[0], a[1] = minute, 0
            a[1] += 1
            if a[1] > RATE:
                raise No(429, 'slow')

    def try_code(self, addr, attempt):
        """attempt() -> a login or None. One at a time, so a burst of guesses can't slip past the count."""
        now, key = time.time(), self.key(addr)
        with self.lock:
            self.wrong = {k: v for k, v in self.wrong.items() if now - v[2] < CODE_FORGET}
            w = self.wrong.get(key, [0, 0, now])
            if now < w[1]:
                raise No(429, 'wait', secs=int(w[1] - now) + 1)
            out = attempt()
            if out:
                return out
            w[0] += 1
            w[2] = now
            self.wrong[key] = w
            left = -w[0] % CODE_TRIES
            if left:
                raise No(404, 'code', left=left)
            secs = CODE_WAITS[min(w[0] // CODE_TRIES, len(CODE_WAITS)) - 1]
            w[1] = now + secs
            raise No(429, 'wait', secs=secs)


class Waiting:
    """Things good for one use within a short time (logins on their way, tickets), in memory only."""
    def __init__(self, seconds):
        self.seconds = seconds
        self.lock = threading.Lock()
        self.items = collections.OrderedDict()

    def put(self, value):
        key, now = secrets.token_urlsafe(32), time.time()
        with self.lock:
            while self.items and (len(self.items) >= MAX_WAITING or next(iter(self.items.values()))[0] < now):
                self.items.popitem(last=False)
            self.items[key] = (now + self.seconds, value)
        return key

    def take(self, key):
        with self.lock:
            ends, value = self.items.pop(key, (0, None))
        return value if ends > time.time() else None


class Discord:
    """The three questions we ask Discord during a login."""
    def __init__(self, base, callback):
        self.base, self.callback = base, callback

    def ask_url(self, state, proof):
        return self.base + '/oauth2/authorize?' + urllib.parse.urlencode({
            'response_type': 'code', 'client_id': APP, 'scope': SCOPES, 'state': state,
            'redirect_uri': self.callback, 'code_challenge': challenge(proof), 'code_challenge_method': 'S256'})

    def call(self, path, token=None, form=None):
        head = {'User-Agent': AGENT, 'Accept': 'application/json'}
        if token:
            head['Authorization'] = 'Bearer ' + token
        data = urllib.parse.urlencode(form).encode() if form else None
        req = urllib.request.Request(self.base + '/api/v10' + path, data=data, headers=head)
        with urllib.request.urlopen(req, timeout=10) as r:
            return json.loads(r.read(1 << 20).decode('utf-8'))

    def who(self, code, proof):
        """-> (Discord ID, name, grants). The token is forgotten when this returns."""
        token = self.call('/oauth2/token', form={
            'grant_type': 'authorization_code', 'client_id': APP, 'code': code,
            'redirect_uri': self.callback, 'code_verifier': proof})['access_token']
        me = self.call('/users/@me', token)
        try:
            roles = self.call('/users/@me/guilds/%s/member' % GUILD, token).get('roles') or []
        except urllib.error.HTTPError as e:
            if e.code != 404:
                raise
            roles = []                      # not on Textscape's Discord server: just a player
        uid = str(me['id'])
        if not re.fullmatch(r'\d{5,25}', uid):
            raise ValueError('not an ID')
        return uid, str(me.get('global_name') or me.get('username') or ''), sorted({ROLES[r] for r in roles if r in ROLES})


class Signer:
    """RSA-2048 with SHA-256, by the openssl program (Python has no signing built in)."""
    def __init__(self, folder, log):
        self.path, self.public = os.path.join(folder, 'key.pem'), ''
        self.lock, self.last = threading.Lock(), 0
        try:
            if not os.path.exists(self.path):
                new = self.path + '.new'
                os.close(os.open(new, os.O_CREAT | os.O_WRONLY | os.O_TRUNC, 0o600))    # nobody else may read it
                self.openssl('genpkey', '-algorithm', 'RSA', '-pkeyopt', 'rsa_keygen_bits:2048', '-out', new)
                os.replace(new, self.path)
            out = self.openssl('rsa', '-in', self.path, '-noout', '-modulus').decode()
            self.public = b64(bytes.fromhex(re.search(r'Modulus=([0-9A-Fa-f]{512})\s*$', out).group(1)))
        except (OSError, subprocess.SubprocessError, AttributeError) as e:
            log('cloud: no signing key (%s): no special looks or admin orders. Is openssl installed?' % type(e).__name__)

    @staticmethod
    def openssl(*args, data=None):
        return subprocess.run(['openssl', *args], input=data, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                              timeout=20, check=True).stdout

    def sign(self, paper):
        """-> { s: the text, g: its signature }. n goes up with every paper, so an old one can't come back."""
        if not self.public:
            raise No(501, 'nokey')
        now = time.time()
        with self.lock:
            self.last = max(self.last + 1, int(now * 1000))
            text = json.dumps(dict(paper, n=self.last, at=int(now)), separators=(',', ':'))
        try:
            return {'s': text, 'g': b64(self.openssl('dgst', '-sha256', '-sign', self.path, data=text.encode()))}
        except subprocess.SubprocessError:
            raise No(500, 'server')


class Cloud:
    def __init__(self, folder, url, site, origins, log):
        if not re.match(r'^https?://[^\s?#/]+/?$', url or ''):
            raise ValueError('--cloud-url must be this server\'s own address, like https://textscape.your-domain.com')
        if not site or not origins:
            raise ValueError('--cloud also needs --site and --origins')
        os.makedirs(folder, mode=0o700, exist_ok=True)
        base = os.environ.get('CLOUD_DISCORD') or DISCORD       # (a pretend Discord, for tests on this computer only)
        if base != DISCORD and not re.match(r'^http://(127\.0\.0\.1|localhost):\d+$', base):
            raise ValueError('CLOUD_DISCORD is for tests: only an address on this computer')
        self.store = Store(folder)
        self.discord = Discord(base, url.rstrip('/') + '/cloud/callback')
        self.site, self.origins, self.log = site, origins, log
        self.limits = Limits()
        self.logins, self.tickets = Waiting(LOGIN_WITHIN), Waiting(TICKET_WITHIN)
        self.uploads = threading.BoundedSemaphore(MAX_UPLOADS)
        self.signer = Signer(folder, log)

    # ---------- requests ----------
    # (method, path after /cloud) -> (what to do, needs a login). GET /login and /callback are pages, not here.
    ROUTES = {
        ('GET', '/status'): ('status', False), ('POST', '/claim'): ('claim', False), ('POST', '/pair'): ('pair', False),
        ('GET', '/me'): ('me', True), ('GET', '/save'): ('load', True), ('GET', '/before'): ('load_before', True),
        ('PUT', '/save'): ('save', True), ('DELETE', '/save'): ('forget_save', True), ('POST', '/code'): ('code', True),
        ('POST', '/logout'): ('logout', True), ('DELETE', '/account'): ('delete', True),
        ('POST', '/pass'): ('pass', True), ('POST', '/order'): ('order', True),
    }

    def http(self, h, method):
        """One request to /cloud/...; h: the Handler in server.py."""
        path, _, query = h.path.partition('?')
        path = path[len('/cloud'):]
        if method == 'GET' and path in ('/login', '/callback'):
            return self.page(h, path, urllib.parse.parse_qs(query))
        origin = h.headers.get('Origin', '')
        if origin not in self.origins:
            return self.answer(h, 403, {'err': 'origin'}, '', close=True)
        if method == 'OPTIONS':
            return self.answer(h, 204, None, origin)
        h.unread = max(0, self.length(h))       # bytes of the request's body still to come (chunks() counts)
        try:
            self.limits.request(h.player_addr())
            name, private = self.ROUTES.get((method, path)) or ('', False)
            if not name:
                raise No(404, 'what')
            who = None
            if private:
                m = re.fullmatch(r'Bearer ([A-Za-z0-9_-]{43})', h.headers.get('Authorization', ''))
                who = self.store.session(m.group(1)) if m else None
                if who is None:
                    raise No(401, 'login')
            body = {}
            if method in ('POST', 'PUT'):
                body = self.save_body(h) if name == 'save' else self.body(h, MAX_SMALL)
            status, out = 200, getattr(self, 'do_' + name)(h, who, body)
        except No as e:
            status, out = e.status, e.body
        except (sqlite3.Error, OSError, ValueError) as e:       # (the message could hold data: only its kind)
            self.log('cloud: %s in %s' % (type(e).__name__, path if (method, path) in self.ROUTES else '?'))
            status, out = 500, {'err': 'server'}
        return self.answer(h, status, out, origin, close=not self.drain(h))

    def answer(self, h, status, out, origin, close=False):
        body = b'' if out is None else json.dumps(out, separators=(',', ':')).encode()
        h.send_response(status)
        if origin:
            h.send_header('Access-Control-Allow-Origin', origin)
            h.send_header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE')
            h.send_header('Access-Control-Allow-Headers', 'Authorization, Content-Type')
            h.send_header('Access-Control-Max-Age', '600')
        h.send_header('Vary', 'Origin')
        if out is not None:
            h.send_header('Content-Type', 'application/json')
        if status != 204:
            h.send_header('Content-Length', str(len(body)))
        if close:
            h.send_header('Connection', 'close')
            h.close_connection = True
        h.end_headers()
        h.wfile.write(body)

    @staticmethod
    def length(h):
        n = h.headers.get('Content-Length', '')
        return int(n) if re.fullmatch(r'\d{1,12}', n) and not h.headers.get('Transfer-Encoding') else -1

    @staticmethod
    def chunks(h):
        """The rest of the request's body, within BODY_WITHIN seconds in all."""
        ends = time.time() + BODY_WITHIN
        while h.unread > 0:
            got = h.rfile.read1(min(h.unread, 65536))
            if not got or time.time() > ends:
                raise No(400, 'cut')
            h.unread -= len(got)
            yield got

    @classmethod
    def drain(cls, h):
        """Read past what nobody wanted, so the answer gets through and the connection can be used again.
        False: it can't."""
        if h.headers.get('Transfer-Encoding') or h.unread > MAX_SAVE + MAX_SMALL:
            return False
        try:
            for _ in cls.chunks(h):
                pass
        except (No, OSError):
            return False
        return True

    def body(self, h, most):
        n = self.length(h)
        if n < 0:
            raise No(411, 'length')
        if n > most:
            raise No(413, 'big')
        try:
            d = json.loads(b''.join(self.chunks(h)).decode('utf-8'))
        except (ValueError, RecursionError):    # (or lists in lists in lists...)
            raise No(400, 'json')
        if not isinstance(d, dict):
            raise No(400, 'json')
        return d

    def save_body(self, h):
        if not self.uploads.acquire(timeout=5):
            raise No(503, 'busy')
        try:
            return self.body(h, MAX_SAVE + MAX_SMALL)
        finally:
            self.uploads.release()

    # ---------- logging in ----------
    def page(self, h, path, q):
        """/login and /callback: the browser itself comes here, and is always sent on somewhere."""
        one = lambda k: (q.get(k) or [''])[0]
        try:
            self.limits.request(h.player_addr())
            to = self.login(one) if path == '/login' else self.site + '#cloud=' + self.callback(one)
        except No as e:
            to = self.site + '#cloud=!' + e.body['err']
        h.send_response(302)
        h.send_header('Location', to)
        h.send_header('Referrer-Policy', 'no-referrer')
        h.send_header('Content-Length', '0')
        h.end_headers()

    def login(self, one):
        if not RANDOM.fullmatch(one('c')):
            raise No(400, 'failed')
        proof = secrets.token_urlsafe(48)       # ours, for Discord (PKCE); the page has its own
        return self.discord.ask_url(self.logins.put((one('c'), proof)), proof)

    def callback(self, one):
        waiting = self.logins.take(one('state'))
        if waiting is None:
            raise No(400, 'late')
        if one('error') or not one('code'):
            raise No(400, 'cancelled' if one('error') == 'access_denied' else 'failed')
        try:
            who = self.discord.who(one('code'), waiting[1])
        except urllib.error.HTTPError as e:     # (only the number: the answer could name the player)
            self.log('cloud: a login failed, Discord said %d' % e.code)
            raise No(502, 'failed')
        except (OSError, ValueError, KeyError, TypeError, AttributeError) as e:
            self.log('cloud: a login failed (%s)' % type(e).__name__)
            raise No(502, 'failed')
        return self.tickets.put((waiting[0], who))

    def do_claim(self, h, who, body):
        ticket, proof = body.get('ticket'), body.get('proof')
        if not (isinstance(ticket, str) and isinstance(proof, str) and RANDOM.fullmatch(proof)):
            raise No(400, 'failed')
        waiting = self.tickets.take(ticket)
        if waiting is None:
            raise No(400, 'late')
        if not hmac.compare_digest(waiting[0], challenge(proof)):
            raise No(400, 'failed')
        uid, name, grants = waiting[1]
        return dict(self.store.login(uid, grants), name=name[:40], save=self.store.about(uid))

    def do_pair(self, h, who, body):
        code = clean_code(body.get('code'))
        if len(code) != CODE_LEN:
            raise No(400, 'short')              # can't be a code: not a guess either
        return self.limits.try_code(h.player_addr(), lambda: self.store.use_code(code))

    def do_code(self, h, who, body):
        seconds = CODE_FOR.get(body.get('for')) if isinstance(body.get('for'), str) else None
        if seconds is None:
            raise No(400, 'what')
        return self.store.make_code(who, seconds, body.get('admin') is True)

    # ---------- the rest ----------
    def do_status(self, h, who, body):
        return {'cloud': 1, 'key': self.signer.public}

    def do_me(self, h, who, body):
        return {'grants': words(who['grants']), 'ends': who['ends'], 'save': self.store.about(who['user'])}

    def do_load(self, h, who, body):
        return self.store.load(who['user'])

    def do_load_before(self, h, who, body):
        return self.store.load(who['user'], before=True)

    def do_save(self, h, who, body):
        data, rev = body.get('data'), body.get('rev')
        if not isinstance(data, str) or type(rev) is not int or not PACKED.fullmatch(data):
            raise No(400, 'json')
        if len(data) > MAX_SAVE:
            raise No(413, 'big')
        try:
            return self.store.save(who['user'], rev, data)
        except No as e:
            if e.status == 507:
                self.log('cloud: the accounts file is full (MAX_DB in cloud.py): an upload was refused')
            raise

    def do_forget_save(self, h, who, body):
        self.store.forget_save(who['user'])
        return self.store.about(who['user'])

    def do_logout(self, h, who, body):
        self.store.logout(who['hash'])
        return {}

    def do_delete(self, h, who, body):
        self.store.delete(who['user'])
        return {}


    # ---------- signed papers ----------
    @staticmethod
    def where(body):
        """The game a paper is for: which server ('p2p': none), its code, and the player's number in it."""
        place, room, pid = body.get('place'), body.get('room'), body.get('id')
        if not (isinstance(place, str) and re.fullmatch(r'p2p|https?://[A-Za-z0-9.:-]{1,100}', place)
                and isinstance(room, str) and re.fullmatch(r'[A-Z0-9]{4,8}', room) and type(pid) is int and 0 < pid < 1e9):
            raise No(400, 'what')
        return {'place': place, 'room': room, 'id': pid}

    def do_pass(self, h, who, body):
        grants = words(who['grants'])
        if not grants:
            raise No(403, 'grants')
        return self.signer.sign(dict(self.where(body), k='pass', g=grants))

    def do_order(self, h, who, body):
        if 'admin' not in words(who['grants']):
            raise No(403, 'grants')
        do = body.get('do')
        if not isinstance(do, dict):
            raise No(400, 'what')
        if body.get('server') is not None:          # for an online server
            place = body['server']
            if not (isinstance(place, str) and re.fullmatch(r'https?://[A-Za-z0-9.:-]{1,100}', place)):
                raise No(400, 'what')
            return self.signer.sign({'k': 'server', 'place': place, 'do': self.server_order(do), 'ends': int(time.time()) + ORDER_WITHIN})
        return self.signer.sign(dict(self.where(body), k='game', do=self.game_order(do)))

    @staticmethod
    def text(v):
        v = ''.join(ch for ch in v if ' ' <= ch <= '~').strip()[:MAX_TEXT] if isinstance(v, str) else ''
        if not v:
            raise No(400, 'what')
        return v

    @classmethod
    def server_order(cls, do):
        if 'say' in do:
            return {'say': cls.text(do['say'])}
        for what in ('who', 'close', 'kick'):
            if isinstance(do.get(what), str) and re.fullmatch(r'[A-Z0-9]{4,8}', do[what]):
                if what != 'kick':
                    return {what: do[what]}
                if type(do.get('id')) is int:
                    return {'kick': do['kick'], 'id': do['id']}
        raise No(400, 'what')

    @classmethod
    def game_order(cls, do):
        """move: a list of blocks, see below. From before there were moves (older pages still send them):
        on: the effects from now on ({}: none); launch: a player's number, 0 = everyone; text: in big letters."""
        if 'move' in do:
            return cls.move(do)
        if 'text' in do:
            return {'text': cls.text(do['text'])}
        if type(do.get('launch')) is int and 0 <= do['launch'] < 1e9:
            return {'launch': do['launch']}
        on = do.get('on')
        if not isinstance(on, dict):
            raise No(400, 'what')
        out = {}
        for name, lo, hi in (('gravity', 0.2, 2), ('speed', 0.5, 1.5)):
            v = on.get(name)
            if type(v) in (int, float) and lo <= v <= hi and v != 1:
                out[name] = round(v, 2)
        out.update((name, True) for name in ('dashes', 'stamina', 'invincible') if on.get(name) is True)
        return {'on': out}

    @classmethod
    def move(cls, do):
        """{ move: [[name, { setting: a number, true, or text: words }], ...], to: [players' numbers] }
        (without to: everyone). Only the shape is checked. What a block does, and how far its settings may
        go, is in the players' own browsers (js/moves.js): so a new move or block needs nothing new here."""
        move, to = do['move'], do.get('to')
        if not (isinstance(move, list) and 0 < len(move) <= MAX_BLOCKS):
            raise No(400, 'what')
        out = []
        for b in move:
            if not (isinstance(b, list) and len(b) == 2 and isinstance(b[0], str) and BLOCK_NAME.fullmatch(b[0])
                    and isinstance(b[1], dict) and len(b[1]) <= MAX_SETTINGS):
                raise No(400, 'what')
            settings = {}
            for k, v in b[1].items():
                if k == 'text':
                    v = cls.text(v)
                elif type(v) in (int, float) and -1e6 <= v <= 1e6:      # (NaN isn't)
                    v = round(v, 2)
                elif v is not True:
                    raise No(400, 'what')
                if not BLOCK_NAME.fullmatch(k):
                    raise No(400, 'what')
                settings[k] = v
            out.append([b[0], settings])
        order = {'move': out}
        if to is not None:
            if not (isinstance(to, list) and 0 < len(to) <= MAX_TARGETS and all(type(i) is int and 0 < i < 1e9 for i in to)):
                raise No(400, 'what')
            order['to'] = to
        if len(json.dumps(order, separators=(',', ':'))) > MAX_MOVE:
            raise No(400, 'what')
        return order


def main(args):
    ok = len(args) == 2 and args[1] == 'stats' or len(args) == 3 and args[1] in ('backup', 'logout', 'delete')
    if not ok or not os.path.isfile(os.path.join(args[0], 'cloud.db')):
        print('python3 cloud.py FOLDER stats | backup FILE | logout DISCORD_ID | delete DISCORD_ID     (FOLDER: with cloud.db in it)')
        return 1
    store = Store(args[0])
    if args[1] == 'stats':
        with closing(store.open()) as db:
            users, saves = db.execute('SELECT COUNT(*), COUNT(save) FROM users').fetchone()
            used = store.used(db)
        print('%d accounts, %d with a save, %.1f MB in use of %.0f (the file: %.1f MB)' % (users, saves, used / 1e6, MAX_DB / 1e6, store.size() / 1e6))
    elif args[1] == 'backup':                   # (a plain copy could catch the file halfway through a change)
        if os.path.exists(args[2]):
            print('That file is there already: pick another name.')
            return 1
        with closing(store.open()) as db, closing(sqlite3.connect(args[2])) as to:
            db.backup(to)
        print('Saved.')
    elif args[1] == 'logout':
        print('Logged out on %d computers.' % store.logout_all(args[2]))
    else:
        print('Deleted.' if store.delete(args[2]) else 'No such account.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main(sys.argv[1:]))
