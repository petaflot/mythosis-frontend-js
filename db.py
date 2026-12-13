#!/usr/bin/env python
# vim: noet ts=4 number
"""
	SQLite persistence: user accounts, login sessions and creatures.

	Creatures are stored with their birth parameters, birth sequence, last effective
	step sequence and lifetime counters ; the mutation history is not kept.
	Stasis discoveries are kept: each stasis sequence and its first finder.

	Sequences are stored packed and independent of the owner's charset (see pack) ;
	this module takes and gives them in BASES (A, C, G, T), the translation to the
	owner's symbols is up to serve.py.
"""

import sqlite3
import hashlib
import hmac
import secrets
import string
from os import environ, path
from datetime import datetime, timedelta, timezone
from functools import wraps

DB_PATH = environ.get("MYTHOSIS_DB", path.join(path.dirname(path.abspath(__file__)), "mythosis.db"))
# score of a new account: steps cost score (see spend_score), stasis discoveries earn some (see record_stasis)
START_SCORE = int(environ.get("MYTHOSIS_START_SCORE", 1000))

SESSION_TTL_REMEMBER = timedelta(days=30)
SESSION_TTL_DEFAULT = timedelta(days=1)

"""
	A charset is the 4 bases of a user's creatures, in the roles of A, C, G, T:
	[0]–[3] and [1]–[2] pair up (like A–T and C–G), [0],[2] are alike (purines) and so are [1],[3].
	The default is the Silicic Nucleic Acid of index.html: R–T and S–Q pair up.
"""
DEFAULT_CHARSET = 'RSQT'

"""
	PACKED SEQUENCES: 2 bits per base, its index in BASES ; 4 bases per byte, little-endian:
	base i is in byte i//4, bits 2*(i%4) and up, so the unused bits (when the length is not
	a multiple of 4) are the high bits of the last (most significant) byte, and are 0.
	The length is stored apart (birth_len, genome_len).
"""
BASES = 'ACGT'
_BASE_INDEX = {b: i for i, b in enumerate(BASES)}

def pack(seq):
	"""BASES string -> bytes ; ValueError on any other symbol"""
	out = bytearray((len(seq) + 3) // 4)
	for i, b in enumerate(seq):
		try:
			out[i >> 2] |= _BASE_INDEX[b] << ((i & 3) * 2)
		except KeyError:
			raise ValueError(f"symbol {b!r} at {i} is not one of {BASES!r}") from None
	return bytes(out)

def unpack(blob, length):
	"""bytes (see pack) and the number of bases -> BASES string"""
	if len(blob) != (length + 3) // 4:
		raise ValueError(f"{len(blob)} bytes cannot hold exactly {length} bases")
	return ''.join(BASES[(blob[i >> 2] >> ((i & 3) * 2)) & 3] for i in range(length))

def random_charset():
	"""4 distinct random bases, for a new account"""
	from random import choice

	return ''.join(secrets.SystemRandom().sample(
		choice([
			'ｦｧｨｩｪｫｬｭｮｯｰｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ',
			'АБВГДЕЖЗИКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯабвгдежзиклмнопрстуфхцчшщъыьэюя',
			'⢀⠠⢠⠐⢐⠰⢰⠈⢈⠨⢨⠘⢘⠸⢸⡀⣀⡠⣠⡐⣐⡰⣰⡈⣈⡨⣨⡘⡸⣘⣸⠄⢄⠤⢤⠔⢔⠴⢴⠌⢌⠬⢬⠜⢜⠼⢼⡄⣄⡤⣤⡔⣔⡴⣴⡌⣌⡬⣬⡜⣜⡼⣼⠂⢂⠢⢢⠒⢒⠲⢲⠊⢊⠪⢪⠚⢚⠺⢺⡂⣂⡢⣢⡒⣒⡲⣲⡊⣊⡪⣪⡚⣚⡺⣺⠆⢆⠦⢦⠖⢖⠶⢶⠎⢎⠮⢮⠞⢞⠾⢾⡆⣆⡦⣦⡖⣖⡶⣶⡎⣎⡮⣮⡞⣞⡾⣾⠁⢁⠡⢡⠑⢑⠱⠉⢉⠩⢩⠙⢙⠹⢱⢹⡁⣁⡡⣡⡑⣑⡱⣱⡉⣉⡩⣩⡙⣙⡹⣹⠅⢅⠥⢥⠕⢕⠵⢵⠍⢍⠭⢭⠝⢝⠽⢽⡅⣅⡥⣥⡕⣕⡵⣵⡍⣍⡭⣭⡝⣝⡽⣽⠃⢃⠣⢣⠓⢓⠳⢳⠋⢋⠫⢫⠛⢛⠻⢻⡃⣃⡣⣣⡓⣓⡳⣳⡋⣋⡫⣫⡛⣛⡻⣻⠇⢇⠧⢧⠗⢗⠷⢷⠏⢏⠯⢯⠟⢟⠿⢿⡇⣇⡧⣧⡗⣗⡷⣷⡏⣏⡯⣯⡟⣟⡿⣿',
			'αβγδεζηθικλμνξοπρστυφχψωςΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩ',
			'',
			string.ascii_uppercase,
		]),	4))

def charset_error(charset):
	"""why charset is not a valid set of bases (a message), or None if it is"""
	if not isinstance(charset, str) or len(charset) != 4:
		return "bases must be exactly 4 characters"
	if len(set(charset)) != 4:
		return "bases must be 4 distinct characters"
	if any(ch.isspace() or not ch.isprintable() for ch in charset):
		return "bases must be visible characters (no spaces)"
	return None

# stasis discoveries: each path (previous sequence -> stasis sequence) and its first finder ; a stasis sequence
# reached from itself or after a forced edit (no previous sequence: empty, length 0) is only recorded if it was never found.
# Later finds are not recorded
STASIS_DISCOVERIES = """
CREATE TABLE IF NOT EXISTS stasis_discoveries (
	id					INTEGER PRIMARY KEY,
	stasis_sequence		BLOB NOT NULL,	-- packed, see pack()
	stasis_len			INTEGER NOT NULL,
	previous_sequence	BLOB NOT NULL,	-- packed: the sequence the step started from (empty: none)
	previous_len		INTEGER NOT NULL,
	user_id				INTEGER REFERENCES users(id) ON DELETE SET NULL,	-- first finder
	creature_id			INTEGER REFERENCES creatures(id) ON DELETE SET NULL,
	bonus				INTEGER NOT NULL DEFAULT 0,	-- credits the finder got for it
	forced				INTEGER NOT NULL DEFAULT 0,	-- found by a step right after a forced edit (no previous sequence kept)
	found_at			TEXT NOT NULL,
	UNIQUE (stasis_sequence, stasis_len, previous_sequence, previous_len)
);
"""

SCHEMA = STASIS_DISCOVERIES + """
CREATE TABLE IF NOT EXISTS users (
	id				INTEGER PRIMARY KEY,
	username		TEXT NOT NULL UNIQUE COLLATE NOCASE,
	password_hash	TEXT NOT NULL,
	is_admin		INTEGER NOT NULL DEFAULT 0,
	max_creatures	INTEGER NOT NULL DEFAULT 1,
	can_destroy		INTEGER NOT NULL DEFAULT 0,	-- may destroy (delete for good) dead creatures
	can_slaughter	INTEGER NOT NULL DEFAULT 0,	-- may kill own living creatures (they go to the Sematary)
	is_god			INTEGER NOT NULL DEFAULT 0,	-- god mode (independent of is_admin): resource history, free resource edits
	charset			TEXT NOT NULL DEFAULT 'RSQT',	-- bases of the user's creatures, see DEFAULT_CHARSET
	credits			INTEGER NOT NULL DEFAULT 0,	-- game credits (see rules.html) ; stasis discoveries earn some
	score			INTEGER NOT NULL DEFAULT 0,	-- earned by stasis discoveries, spent by steps (see START_SCORE)
	record_paths	INTEGER NOT NULL DEFAULT 1,	-- preference: the play page keeps its creatures' paths in the browser
	globe_texture	TEXT NOT NULL DEFAULT 'standard',	-- preference: the Earth's image on globes (see GLOBE_TEXTURES in serve.py)
	first_name		TEXT,
	last_name		TEXT,
	email			TEXT,
	created_at		TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
	token_hash		TEXT PRIMARY KEY,
	user_id			INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	created_at		TEXT NOT NULL,
	expires_at		TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS creatures (
	id					INTEGER PRIMARY KEY,
	user_id				INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	name				TEXT NOT NULL,
	birthdate			TEXT NOT NULL,
	birthplace			TEXT NOT NULL,	-- a place on Earth, see geo.py
	birth_lat			REAL,	-- its coordinates (degrees) ; NULL only for creatures from before birthplaces were located
	birth_lon			REAL,
	lat					REAL,	-- where it is now: from its birthplace, it moves as it steps (see movement.py)
	lon					REAL,
	altitude			REAL,	-- metres ; 0 at birth
	birth_sequence		BLOB NOT NULL,	-- packed, see pack()
	birth_len			INTEGER NOT NULL,	-- bases in birth_sequence
	current_sequence	BLOB NOT NULL,	-- last effective step, packed
	genome_len			INTEGER NOT NULL,	-- bases in current_sequence
	growth_sequence		BLOB,	-- packed: the sequence right after its last growth (NULL: never grew)
	growth_len			INTEGER,	-- bases in growth_sequence
	steps				INTEGER NOT NULL DEFAULT 0,
	mutations			INTEGER NOT NULL DEFAULT 0,	-- total pairs changed by steps
	forced_mutations	INTEGER NOT NULL DEFAULT 0,
	created_at			TEXT NOT NULL,
	died_at				TEXT,	-- NULL while alive ; deceased creatures are in the Sematary
	death_cause			TEXT,
	UNIQUE (user_id, name)
);


-- every stasis sequence each creature reached (a creature in stasis may grow from its current one)
CREATE TABLE IF NOT EXISTS creature_stasis (
	id					INTEGER PRIMARY KEY,
	creature_id			INTEGER NOT NULL REFERENCES creatures(id) ON DELETE CASCADE,
	stasis_sequence		BLOB NOT NULL,	-- packed, see pack()
	stasis_len			INTEGER NOT NULL,
	reached_at			TEXT NOT NULL,	-- the first time
	UNIQUE (creature_id, stasis_sequence, stasis_len)
);
"""

_conn = None

def schema_problems(c):
	"""
		what an existing database lacks compared to SCHEMA (tables, columns), as readable lines ; empty when up to date.
		Older databases are brought up to date by hand: python migrate.py (see there)
	"""
	ref = sqlite3.connect(":memory:")
	ref.executescript(SCHEMA)
	problems = []
	for (table,) in ref.execute("SELECT name FROM sqlite_master WHERE type = 'table'"):
		have = {row[1] for row in c.execute(f"PRAGMA table_info({table})")}
		want = [row[1] for row in ref.execute(f"PRAGMA table_info({table})")]
		if not have:
			problems.append(f"table {table} is missing")
		elif missing := [col for col in want if col not in have]:
			problems.append(f"table {table} lacks {', '.join(missing)}")
	ref.close()
	return problems

def _now():
	return datetime.now(timezone.utc)

def conn():
	"""module-wide connection ; Quart runs on a single event loop thread"""
	global _conn
	if _conn is None:
		_conn = sqlite3.connect(DB_PATH)
		_conn.row_factory = sqlite3.Row
		_conn.execute("PRAGMA foreign_keys = ON")
		_conn.executescript(SCHEMA)	# a new database ; tables that exist already are left as they are
		if problems := schema_problems(_conn):
			import sys
			print(f"WARNING: {DB_PATH} is out of date ({' ; '.join(problems)}): run python migrate.py", file=sys.stderr)
	return _conn


"""
	PASSWORDS
"""
def hash_password(password):
	salt = secrets.token_bytes(16)
	n, r, p = 2**14, 8, 1
	digest = hashlib.scrypt(password.encode(), salt=salt, n=n, r=r, p=p, dklen=32)
	return f"scrypt${n}${r}${p}${salt.hex()}${digest.hex()}"

def check_password(password, stored):
	try:
		algo, n, r, p, salt, digest = stored.split('$')
		if algo != 'scrypt':
			return False
		computed = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), n=int(n), r=int(r), p=int(p), dklen=len(digest)//2)
	except (ValueError, TypeError):
		return False
	return hmac.compare_digest(computed.hex(), digest)


"""
	USERS
"""
def create_user(username, password, max_creatures=1, is_admin=False, can_destroy=False, can_slaughter=False, charset=None, is_god=False,
		first_name=None, last_name=None, email=None):
	"""returns the new user id ; raises sqlite3.IntegrityError if the username is taken ; charset=None: random"""
	with conn() as c:
		cur = c.execute(
			"INSERT INTO users (username, password_hash, is_admin, max_creatures, can_destroy, can_slaughter, is_god, charset, score, "
			"first_name, last_name, email, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
			(username, hash_password(password), int(bool(is_admin)), int(max_creatures), int(bool(can_destroy)), int(bool(can_slaughter)),
				int(bool(is_god)), charset or random_charset(), START_SCORE, first_name, last_name, email, _now().isoformat()),
		)
		return cur.lastrowid

def get_user(user_id):
	return conn().execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()

def get_user_by_name(username):
	return conn().execute("SELECT * FROM users WHERE username = ?", (username,)).fetchone()

def authenticate(username, password):
	"""user row if the credentials are valid, else None"""
	user = get_user_by_name(username)
	if user is None:
		check_password(password, hash_password('timing'))	# similar work whether or not the user exists
		return None
	return user if check_password(password, user['password_hash']) else None

def list_users():
	return conn().execute("""
		SELECT u.*, COUNT(c.id) AS creature_count
		FROM users u LEFT JOIN creatures c ON c.user_id = u.id AND c.died_at IS NULL
		GROUP BY u.id ORDER BY u.username
	""").fetchall()

PERMISSIONS = ('can_destroy', 'can_slaughter', 'is_god')	# per-account settings an admin can change

def set_permission(user_id, permission, value):
	"""permission: one of PERMISSIONS"""
	if permission not in PERMISSIONS:
		raise ValueError(f"unknown permission {permission!r}")
	with conn() as c:
		c.execute(f"UPDATE users SET {permission} = ? WHERE id = ?", (int(bool(value)), user_id))

def set_charset(user_id, charset):
	"""give an account other bases ; stored genomes don't depend on them"""
	with conn() as c:
		c.execute("UPDATE users SET charset = ? WHERE id = ?", (charset, user_id))

def set_score(user_id, score):
	"""god mode: an account's score, whatever it earned and spent"""
	with conn() as c:
		c.execute("UPDATE users SET score = ? WHERE id = ?", (int(score), user_id))

def set_max_creatures(user_id, max_creatures):
	"""god mode: an account's creature limit ; living creatures past it stay, only new ones are refused"""
	with conn() as c:
		c.execute("UPDATE users SET max_creatures = ? WHERE id = ?", (int(max_creatures), user_id))

def set_profile(user_id, first_name, last_name, record_paths, globe_texture):
	"""what a player sets on their profile page (names None: not given)"""
	with conn() as c:
		c.execute("UPDATE users SET first_name = ?, last_name = ?, record_paths = ?, globe_texture = ? WHERE id = ?",
			(first_name, last_name, int(bool(record_paths)), globe_texture, user_id))

def admin_exists():
	return conn().execute("SELECT 1 FROM users WHERE is_admin = 1 LIMIT 1").fetchone() is not None


"""
	SESSIONS (the cookie holds the token, the DB only its hash)
"""
def _token_hash(token):
	return hashlib.sha256(token.encode()).hexdigest()

def create_session(user_id, remember=False):
	token = secrets.token_urlsafe(32)
	now = _now()
	expires = now + (SESSION_TTL_REMEMBER if remember else SESSION_TTL_DEFAULT)
	with conn() as c:
		c.execute("DELETE FROM sessions WHERE expires_at < ?", (now.isoformat(),))
		c.execute(
			"INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
			(_token_hash(token), user_id, now.isoformat(), expires.isoformat()),
		)
	return token

def session_user(token):
	"""user row for a valid, unexpired session token, else None"""
	if not token:
		return None
	return conn().execute("""
		SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
		WHERE s.token_hash = ? AND s.expires_at > ?
	""", (_token_hash(token), _now().isoformat())).fetchone()

def delete_session(token):
	if token:
		with conn() as c:
			c.execute("DELETE FROM sessions WHERE token_hash = ?", (_token_hash(token),))


"""
	CREATURES

	A creature is alive or deceased (died_at set). The deceased go straight to the
	Sematary, where they stay for analysis until destroyed ; they do not count
	towards the owner's max_creatures.
"""
COUNTED = "died_at IS NULL"	# creatures that count towards max_creatures

# creature rows come with their owner's username and charset
_CREATURES = "SELECT c.*, u.username AS owner, u.charset AS charset FROM creatures c JOIN users u ON u.id = c.user_id"

def _creature(row):
	"""a creature row as a dict, its sequences unpacked (BASES) ; None stays None"""
	if row is None:
		return None
	creature = dict(row)
	creature['birth_sequence'] = unpack(creature['birth_sequence'], creature.pop('birth_len'))
	creature['current_sequence'] = unpack(creature['current_sequence'], creature.pop('genome_len'))
	growth_len = creature.pop('growth_len', None)
	creature['growth_sequence'] = None if creature.get('growth_sequence') is None else unpack(creature['growth_sequence'], growth_len)
	return creature

def _creatures(rows):
	return [_creature(row) for row in rows]

def count_creatures(user_id):
	return conn().execute(f"SELECT COUNT(*) FROM creatures WHERE user_id = ? AND {COUNTED}", (user_id,)).fetchone()[0]

def list_creatures(user_id, include_deceased=False):
	"""the user's living creatures (and the deceased too, if asked)"""
	where = "" if include_deceased else f"AND c.{COUNTED}"
	return _creatures(conn().execute(f"{_CREATURES} WHERE c.user_id = ? {where} ORDER BY c.id", (user_id,)))

def list_deceased(user_id):
	"""the user's Sematary, most recent death first"""
	return _creatures(conn().execute(f"{_CREATURES} WHERE c.user_id = ? AND c.died_at IS NOT NULL ORDER BY c.died_at DESC, c.id DESC", (user_id,)))

def player_stats(user_id):
	"""
		a player's statistics: living creatures and their genome lengths, size of the Sematary, longest genome ever
		(the deceased included), stasis discoveries, and score (earned by discoveries, spent by steps: see users.score)
	"""
	c = conn()
	lengths = [row[0] for row in c.execute(f"SELECT genome_len FROM creatures WHERE user_id = ? AND {COUNTED}", (user_id,))]
	deceased, longest = c.execute(
		"SELECT COALESCE(SUM(died_at IS NOT NULL), 0), MAX(genome_len) FROM creatures WHERE user_id = ?", (user_id,)).fetchone()
	discoveries = c.execute("SELECT COUNT(*) FROM stasis_discoveries WHERE user_id = ?", (user_id,)).fetchone()[0]
	score = get_score(user_id)
	return {
		"creatures": len(lengths),
		"deceased": deceased,
		"genome_len": {
			"min": min(lengths, default=None),
			"max": max(lengths, default=None),
			"mean": sum(lengths) / len(lengths) if lengths else None,
			"longest_ever": longest,
		},
		"score": score,
		"discoveries": discoveries,
	}

def get_creature(user_id, name):
	"""one of the user's creatures by name, or None"""
	return _creature(conn().execute(f"{_CREATURES} WHERE c.user_id = ? AND c.name = ?", (user_id, name)).fetchone())

def get_creatures_by_id(ids):
	"""{id: creature} for those of ids that still exist, whoever owns them"""
	ids = list(set(ids))
	if not ids:
		return {}
	rows = conn().execute(f"{_CREATURES} WHERE c.id IN ({','.join('?' * len(ids))})", ids)
	return {creature['id']: creature for creature in _creatures(rows)}

def list_all_creatures():
	"""every creature"""
	return _creatures(conn().execute(f"{_CREATURES} ORDER BY u.username, c.id"))

"""
	creatures changed: each function below that writes one tells the listeners, once its transaction is committed,
	listener(creature_id, removed) ; see serve.py (the Bestiary's live updates)
"""
creature_listeners = []

def _notifies(which):
	"""decorator: which(args, result) -> (creature_id, removed), or None when nothing changed"""
	def decorate(f):
		@wraps(f)
		def wrapper(*args, **kwargs):
			result = f(*args, **kwargs)	# committed on return (the with block)
			if (change := which(args, result)) is not None:
				for listener in creature_listeners:
					try:
						listener(*change)
					except Exception as e:	# a listener's trouble is not the writer's
						print(f"creature listener failed: {e!r}")
			return result
		return wrapper
	return decorate

_CHANGED = lambda args, result: (args[0], False)	# by creature id, always

@_notifies(lambda args, result: None if result is None else (result['id'], False))
def create_creature(user_id, max_creatures, name, birthdate, birthplace, birth_sequence, birth_lat=None, birth_lon=None):
	"""
		birth_sequence in BASES ; birth_lat, birth_lon: where birthplace is (see geo.py) ; returns the new creature, or None when the user already has max_creatures
		(max_creatures=None: no limit, for admins) ;
		raises sqlite3.IntegrityError if the name is already used by this user
	"""
	packed = pack(birth_sequence)
	with conn() as c:
		if max_creatures is not None and c.execute(f"SELECT COUNT(*) FROM creatures WHERE user_id = ? AND {COUNTED}", (user_id,)).fetchone()[0] >= max_creatures:
			return None
		cur = c.execute("""
			INSERT INTO creatures (user_id, name, birthdate, birthplace, birth_lat, birth_lon, lat, lon, altitude,
				birth_sequence, birth_len, current_sequence, genome_len, created_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		""", (user_id, name, birthdate, birthplace, birth_lat, birth_lon, birth_lat, birth_lon, 0.0,
			packed, len(birth_sequence), packed, len(birth_sequence), _now().isoformat()))
		return _creature(c.execute(f"{_CREATURES} WHERE c.id = ?", (cur.lastrowid,)).fetchone())

@_notifies(_CHANGED)
def save_creature_state(creature_id, current_sequence, steps, mutations, forced_mutations, lat=None, lon=None, altitude=None):
	"""current_sequence in BASES ; lat, lon, altitude: where it is now (None: unchanged)"""
	with conn() as c:
		c.execute("""
			UPDATE creatures SET current_sequence = ?, genome_len = ?, steps = ?, mutations = ?, forced_mutations = ?,
				lat = COALESCE(?, lat), lon = COALESCE(?, lon), altitude = COALESCE(?, altitude)
			WHERE id = ?
		""", (pack(current_sequence), len(current_sequence), steps, mutations, forced_mutations, lat, lon, altitude, creature_id))

@_notifies(_CHANGED)
def set_creature_sequence(creature_id, current_sequence):
	"""god mode: replace a creature's current sequence (in BASES), counters unchanged"""
	with conn() as c:
		c.execute("UPDATE creatures SET current_sequence = ?, genome_len = ? WHERE id = ?",
			(pack(current_sequence), len(current_sequence), creature_id))

@_notifies(_CHANGED)
def save_creature_growth(creature_id, growth_sequence):
	"""a creature grew (after a stasis): growth_sequence (in BASES) is its first sequence of this length"""
	with conn() as c:
		c.execute("UPDATE creatures SET growth_sequence = ?, growth_len = ? WHERE id = ?",
			(pack(growth_sequence), len(growth_sequence), creature_id))

@_notifies(lambda args, result: (args[0], False) if result else None)
def kill_creature(creature_id, cause):
	"""a living creature died: it goes to the Sematary ; returns False if it already was there"""
	with conn() as c:
		cur = c.execute(
			"UPDATE creatures SET died_at = ?, death_cause = ? WHERE id = ? AND died_at IS NULL",
			(_now().isoformat(), cause, creature_id),
		)
		return cur.rowcount == 1

def record_stasis(stasis_sequence, previous_sequence, user_id, creature_id, stasis_bonus, path_bonus, forced=False, forced_bonus=0):
	"""
		a step from previous_sequence reached stasis_sequence (both in BASES) ; first finders only:
		- a stasis sequence never found: stasis_bonus (its first path gets no path_bonus on top) ;
		- a path (previous -> stasis) never found to a stasis sequence already found: path_bonus ;
		  a stasis sequence reached from itself is no path ;
		- forced (the step came right after a forced edit): only a stasis sequence never found is recorded, without
		  its path, for forced_bonus ; anything else is neither recorded nor scored.
		The bonus goes to both the finder's credits and score.
		Returns {"new_stasis", "new_path", "bonus", "credits", "score"}
	"""
	if previous_sequence == stasis_sequence or forced:
		previous_sequence = ''
	stasis, previous = pack(stasis_sequence), pack(previous_sequence)
	with conn() as c:
		new_stasis = c.execute("SELECT 1 FROM stasis_discoveries WHERE stasis_sequence = ? AND stasis_len = ?",
			(stasis, len(stasis_sequence))).fetchone() is None
		new_path, bonus = False, 0
		if new_stasis:
			bonus = forced_bonus if forced else stasis_bonus
		elif previous_sequence:
			new_path, bonus = True, path_bonus
		if new_stasis or new_path:	# a stasis already found, reached from itself or after a forced edit: nothing new
			cur = c.execute("""
				INSERT OR IGNORE INTO stasis_discoveries (stasis_sequence, stasis_len, previous_sequence, previous_len,
					user_id, creature_id, bonus, forced, found_at)
				VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
			""", (stasis, len(stasis_sequence), previous, len(previous_sequence), user_id, creature_id, bonus,
				int(forced), _now().isoformat()))
			if cur.rowcount != 1:	# that path was found already
				new_path, bonus = False, 0
		if bonus:
			c.execute("UPDATE users SET credits = credits + ?, score = score + ? WHERE id = ?", (bonus, bonus, user_id))
		row = c.execute("SELECT credits, score FROM users WHERE id = ?", (user_id,)).fetchone()
		return {"new_stasis": new_stasis, "new_path": new_path, "bonus": bonus,
			"credits": row['credits'] if row else None, "score": row['score'] if row else None}

def spend_score(user_id, cost):
	"""takes cost from the user's score if they have that much: returns their score after it, or None (nothing taken)"""
	with conn() as c:
		if c.execute("UPDATE users SET score = score - ? WHERE id = ? AND score >= ?", (cost, user_id, cost)).rowcount != 1:
			return None
		return c.execute("SELECT score FROM users WHERE id = ?", (user_id,)).fetchone()['score']

def refund_score(user_id, amount):
	"""gives back what spend_score took (a step that failed on the server) ; returns the score after it"""
	with conn() as c:
		c.execute("UPDATE users SET score = score + ? WHERE id = ?", (amount, user_id))
		row = c.execute("SELECT score FROM users WHERE id = ?", (user_id,)).fetchone()
		return row['score'] if row else None

def get_score(user_id):
	row = conn().execute("SELECT score FROM users WHERE id = ?", (user_id,)).fetchone()
	return row['score'] if row else None

def record_creature_stasis(creature_id, stasis_sequence):
	"""a creature reached stasis_sequence (in BASES) ; returns True the first time it did"""
	with conn() as c:
		cur = c.execute("""
			INSERT OR IGNORE INTO creature_stasis (creature_id, stasis_sequence, stasis_len, reached_at)
			VALUES (?, ?, ?, ?)
		""", (creature_id, pack(stasis_sequence), len(stasis_sequence), _now().isoformat()))
		return cur.rowcount == 1

def creature_reached_stasis(creature_id, sequence):
	"""whether a creature reached stasis on sequence (in BASES)"""
	return conn().execute(
		"SELECT 1 FROM creature_stasis WHERE creature_id = ? AND stasis_sequence = ? AND stasis_len = ?",
		(creature_id, pack(sequence), len(sequence)),
	).fetchone() is not None

def list_stasis_discoveries():
	"""every stasis discovery, newest first: dicts with the stasis and previous sequences (BASES ; previous None if
	reached from itself), the finder's username (None once the account is gone), the score (the credits the finder
	got for it, see record_stasis), the creature, forced (found right after a forced edit) and found_at"""
	rows = conn().execute("""
		SELECT s.*, u.username
		FROM stasis_discoveries s LEFT JOIN users u ON u.id = s.user_id
		ORDER BY s.found_at DESC, s.id DESC
	""").fetchall()
	return [{
		"stasis_sequence": unpack(row['stasis_sequence'], row['stasis_len']),
		"previous_sequence": unpack(row['previous_sequence'], row['previous_len']) or None,
		"forced": bool(row['forced']),
		"username": row['username'],
		"creature_id": row['creature_id'],	# None once the creature is destroyed
		"score": row['bonus'],
		"found_at": row['found_at'],
	} for row in rows]

@_notifies(lambda args, result: None if result is None else (result, True))
def destroy_creature(user_id, name):
	"""delete one of the user's deceased creatures ; returns its id, or None"""
	with conn() as c:
		row = c.execute("SELECT id FROM creatures WHERE user_id = ? AND name = ? AND died_at IS NOT NULL", (user_id, name)).fetchone()
		if row is None:
			return None
		c.execute("DELETE FROM creatures WHERE id = ?", (row['id'],))
		return row['id']
