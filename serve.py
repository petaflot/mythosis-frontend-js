#!/usr/bin/env python
# vim: noet ts=4 number

from quart import (
	Quart,
	render_template,
	websocket,
	request,
	session,
	jsonify,
	make_response,
	redirect,
	url_for,
	send_from_directory
)

from random import choice, random, randrange
from time import monotonic
from math import floor, log
import hashlib
from copy import copy

from termcolor import cprint, colored
from prettyprinter import pprint
import traceback
import secrets

try:
	import q	# optional debugging aid (pip install q): logs to $TMPDIR/q, e.g. tail -f /tmp/q

	class _QRandom:
		"""q saves strings over 80 chars to $TMPDIR/qNNNNNNNN.txt, named with random.randrange(1e8): a float, refused since Python 3.12"""
		@staticmethod
		def randrange(stop):
			return randrange(int(stop))
	q.random = _QRandom()
except ImportError:
	q = None

def debug_exception(e, **context):
	"""
		full traceback on the console, plus the exception and its context in q's log if q is installed ;
		returns a short reference to quote to the client instead of any detail
	"""
	ref = secrets.token_hex(4)
	cprint(f"[{ref}] " + ''.join(traceback.format_exception(e)), 'red')
	if q is not None:
		try:	# debugging must never break the game
			q.q(ref, e)
			q.q(context)
		except Exception as qe:
			cprint(f"[{ref}] q failed: {qe!r}", 'yellow')
	return ref

DEFAULT_RESOURCE_COUNT = 7*3
MAX_STEPS_PER_SECOND = 4	# server-side cap ; matches the client's "Run" speed (250ms) ; --steps-per-second changes it
STEP_BURST = 2				# steps allowed back-to-back, absorbs network jitter
STASIS_PATH_BONUS = 10		# credits for the first finder of a path (previous sequence -> stasis sequence) to a known stasis
STASIS_NEW_BONUS = 100		# credits for the first finder of a stasis sequence (see db.record_stasis)
STASIS_FORCED_BONUS = 1000	# credits for the first finder of a stasis sequence, by a step right after a forced edit
# those are the rewards for the shortest genome (GENOME_LEN_MIN) ; longer ones earn more, see stasis_reward()
STR_LEN = 42

from os import environ, path, listdir
import db
import geo
import movement
DUMMY_DEATH_RATE = float(environ.get("MYTHOSIS_DUMMY_DEATH_RATE", 0.01))	# dummy Sequence only: chance to die at each step
DUMMY_STASIS_RATE = float(environ.get("MYTHOSIS_DUMMY_STASIS_RATE", 0.02))	# dummy Sequence only: share of sequences in stasis
ADMIN_LOG = environ.get("MYTHOSIS_ADMIN_LOG", path.join(path.dirname(path.abspath(__file__)), "admin.log"))	# what needs an admin
app = Quart(__name__)
app.secret_key = environ.get("MYTHOSIS_GAME_SECRET_KEY", secrets.token_hex(STR_LEN))
# cookies are only sent over HTTPS (browsers also accept them from http://localhost) ;
# set MYTHOSIS_INSECURE_COOKIES=1 to test over plain HTTP from another machine
SECURE_COOKIES = environ.get("MYTHOSIS_INSECURE_COOKIES", "") not in ("1", "true", "yes")
app.config['SESSION_COOKIE_SECURE'] = SECURE_COOKIES	# Quart's own cookie (flash messages)
app.config['SESSION_COOKIE_SAMESITE'] = 'Lax'

try:
	from mitosis import resources_list
except ImportError:
	cprint("Info: using dummy resource list", 'yellow')
	resources_list = []
finally:
	try:
		from game_params import resource_count
	except ImportError:
		cprint("Info: using default resource count", 'white')
		resource_count = {k: DEFAULT_RESOURCE_COUNT for k in resources_list}	# integer value is arbitrary, but seems like a good start


class Environment:
	"""shared environment of finite resources where all creatures reside"""
	def __init__(self, resources_list, resource_count):
		self.resources_list = resources_list
		self.resource_count = resource_count
		self.res_count = len(resources_list)

	def get_res_weights(self):
		"""get relative weights of available resources"""
		return {res: c/sum(self.resource_count.keys()) for res, c in self.resource_count.items()}

	def resource_swap(self, inbound, outbound):
		"""exchange resources with this environment ; inbound and outbound are lists of resources"""
		#print(inbound)
		#print(outbound)
		#if not self._locked:
		#	cprint('environment should be in locked state!','red')
		#	return False
		self.resource_count = {k: self.resource_count[k] + inbound.count(k) - outbound.count(k) for k in self.resource_count.keys()}
		#self._locked = False
		return True
	
	def stats(self):
		from statistics import mean, median, stdev
		values = [v for  _, v in self.resource_count.items()]
		#print("resource count details: ", values)
		return {
			#'type': 'env_stats',
			#'resources_total': sum(values),
			'resource_min': min(values),
			'resource_max': max(values),
			'resources_mean': round(mean(values), 2),
			'resources_median': round(median(values), 2),
			'resources_stdev': round(stdev(values), 2),
			'bucket_value': -1,	# TODO how much cash is here for the winner(s)
		}

	def bucket_fill(self, who, what, count, seed=None):
		"""allows players to increase the size of the bucket"""
		count += 1

		match what:
			case 'one':
				# INABIAF: get one free!
				self.resource_count[choice(self.resources_list)] += count
			case 'mix':
				while (count := count-1):
					self.resource_count[choice(self.resources_list)] += 1
			case 'all':
				while (count := count-1):
					self.resource_count[self.resources_list[RESOURCE_LOCATOR%self.res_count]] += 1
			case _:
				raise ValueError

RESOURCE_LOCATOR = 0
local_environment = Environment(resources_list, resource_count)
from datetime import datetime
ENV_UPDATE_TS = datetime.now()


"""
	RESOURCE HISTORY (god mode only): the count of every resource over time, sampled at each
	broadcast tick and after each god edit. In memory, like the environment itself: a restart clears it.
"""
from collections import deque
from time import time
RESOURCE_HISTORY_MAX = int(environ.get("MYTHOSIS_RESOURCE_HISTORY_MAX", 24*60*60 // 5))	# samples kept (default: a day of 5 s ticks)
GOD_ADJUST_MAX = 1000	# resources added or removed per request

class ResourceHistory:
	"""(timestamp, [count of each resource, in resources_list order]) samples, oldest first"""
	def __init__(self, environment, maxlen=RESOURCE_HISTORY_MAX):
		self.environment = environment
		self.samples = deque(maxlen=maxlen)

	def record(self):
		env = self.environment
		self.samples.append((round(time(), 3), [env.resource_count.get(res, 0) for res in env.resources_list]))

	def since(self, ts=None):
		"""samples strictly after ts (all of them if ts is None)"""
		if ts is None:
			return list(self.samples)
		# newest first: incremental requests usually only want the last few samples
		out = []
		for sample in reversed(self.samples):
			if sample[0] <= ts:
				break
			out.append(sample)
		out.reverse()
		return out

resource_history = ResourceHistory(local_environment)

def sample_stats(counts):
	"""min, max, mean and stdev of one sample's counts, like Environment.stats (sample stdev ; 0 below 2 resources)"""
	from statistics import mean, stdev
	if not counts:
		return None
	return [min(counts), max(counts), round(mean(counts), 2), round(stdev(counts), 2) if len(counts) > 1 else 0]

# resource names: resource i is the i-th fictional element of mendeleiev.py, numbered from 1 like the real table ;
# past its list, the number alone
try:
	from mendeleiev import fake_element_names
	FAKE_ELEMENTS = fake_element_names()
except ImportError as e:	# mendeleiev.py needs periodictable
	cprint(f"Info: resources named by atomic number only ({e})", 'white')
	FAKE_ELEMENTS = []

def resource_label(index):
	"""{"z": atomic number, "symbol": ..., "name": ...} ; symbol and name are None past the list"""
	symbol, name = FAKE_ELEMENTS[index] if index < len(FAKE_ELEMENTS) else (None, None)
	return {"z": index + 1, "symbol": symbol, "name": name.capitalize() if name else None}

def god_adjust(resource_index, delta):
	"""
		add (delta > 0) or remove (delta < 0) resources from the environment, free of charge ;
		a count never goes below 0: returns the change actually applied
	"""
	env = local_environment
	res = env.resources_list[resource_index]
	before = env.resource_count.get(res, 0)
	env.resource_count[res] = max(0, before + delta)
	resource_history.record()
	return env.resource_count[res] - before

MITOSIS_BASES = db.BASES	# the bases Sequence and the DB work with ; a charset gives the owner's bases in these roles (see db.py)

try:
	from mitosis import Sequence	# works in ACGT only: Creature translates from and to the owner's charset
except ImportError:
	cprint("Info: using dummy Sequence", 'yellow')
	from zlib import crc32
	class Sequence:
		"""like mitosis.Sequence, works in ACGT: Creature translates from and to the owner's charset"""
		def __init__(self, birth_sequence, sleep_sequence=None, symbols=MITOSIS_BASES, environment=local_environment):
			self.birth_sequence = birth_sequence
			self.symbols = symbols
			# like mitosis.Sequence: start from the sleep sequence if given, else from the birth sequence
			self._sequence = birth_sequence if sleep_sequence is None else sleep_sequence
			self._half_stepped = False
			self.environment = local_environment

		@property
		def active_sequence(self):
			# like mitosis.Sequence (Chain.half_seq): unreadable after a step failed half-way
			if self._half_stepped:
				raise ValueError
			return self._sequence

		def step(self, force=None):
			# like mitosis.Sequence: a player-edited sequence is applied, and raises ForcedMutation instead of stepping
			if force is not None and force != self.active_sequence:
				force_count = sum(a != b for a, b in zip(self.active_sequence, force)) + abs(len(force) - len(self.active_sequence))
				self._sequence = force
				raise ForcedMutation(force_count)
			# like mitosis.Sequence: whether a sequence is in stasis depends on its letters only (here, a stable hash)
			if crc32(self._sequence.encode()) < DUMMY_STASIS_RATE * 2**32:
				raise StasisAchieved(self._sequence, getattr(self, 'name', None))
			if random() < DUMMY_DEATH_RATE:
				# like mitosis.Sequence: the chain is already expanded when recombination finds no resources
				self._half_stepped = True
				raise MutationImpossible(self.name, position=randrange(len(self._sequence) - 1), missing=['dummy'], weights=[0.0])
			self._sequence = ''.join([choice(self.symbols) for _ in range(len(self._sequence))])	# same length
			return self._sequence

		def dummy_combination_count(self, seq):
			# like Creature.combination_count with mitosis: 1 for a sequence in stasis (see step), stable otherwise
			return 1 if crc32(seq.encode()) < DUMMY_STASIS_RATE * 2**32 else 2 + crc32(seq.encode()) % 997

finally:
	def creature_dic(id, name, birthdate, birthplace, birth_sequence, current_sequence, steps, mutations, forced_mutations,
			charset, died_at=None, death_cause=None, growth_sequence=None, birth_lat=None, birth_lon=None,
			lat=None, lon=None, altitude=None, **extra):
		"""
			creature as sent to the browser ; sequences are given in MITOSIS_BASES and sent in
			the owner's charset (translated here, on the fly) ; extra keys (e.g. owner) are passed through
		"""
		to_charset = str.maketrans(MITOSIS_BASES, charset)
		return {
			"id": id,
			"name": name,
			"birthdate": birthdate,
			"birthplace": birthplace,
			"birth_lat": birth_lat,	# where birthplace is (see geo.py) ; None for creatures from before that
			"birth_lon": birth_lon,
			"lat": lat,	# where it is now, and how high (metres): it moves as it steps (see movement.py)
			"lon": lon,
			"altitude": altitude,
			"birth_sequence": birth_sequence.translate(to_charset),
			"current_sequence": current_sequence.translate(to_charset),
			# what the bases are styled against: the first sequence of the current length (after the last growth)
			"reference_sequence": (growth_sequence or birth_sequence).translate(to_charset),
			"grown": growth_sequence is not None,
			"creature_proj": [],
			"chromosomes": 1,	# TODO multi-chromosomal entities
			"genome_len": len(current_sequence),
			"steps": steps,
			"mutations": mutations,
			"forced_mutations": forced_mutations,
			"dead": died_at is not None,	# deceased: in the Sematary
			"died_at": died_at,
			"death_cause": death_cause,
			**extra,
		}

	class Creature(Sequence):
		"""
			a Creature (like Sequence and the DB) works in ACGT ; only the sequences exchanged
			with the browser are in the owner's charset (symbols): to_bases on the way in, dic on the way out
		"""
		def __init__(self, name, birthdate, birthplace, birth_sequence, current_sequence=None,
				steps=0, mutations=0, forced_mutations=0, creature_id=None, symbols=db.DEFAULT_CHARSET, environment=local_environment,
				growth_sequence=None, birth_lat=None, birth_lon=None, lat=None, lon=None, altitude=None):
			self.id = creature_id
			self.name = name
			self.birthdate = birthdate
			self.birthplace = birthplace
			self.birth_lat, self.birth_lon = birth_lat, birth_lon	# never change
			# where it is now (see movement.py) ; at its birthplace if it never moved
			self.lat = birth_lat if lat is None else lat
			self.lon = birth_lon if lon is None else lon
			self.altitude = movement.BIRTH_ALTITUDE if altitude is None else altitude
			self.charset = symbols
			self._to_bases = str.maketrans(symbols, MITOSIS_BASES)
			self._from_bases = str.maketrans(MITOSIS_BASES, symbols)

			super().__init__(
					birth_sequence = birth_sequence,
					# resume from the last effective step (None: start from the birth sequence)
					sleep_sequence = current_sequence if current_sequence and current_sequence != birth_sequence else None,
					symbols=MITOSIS_BASES, environment=local_environment,
				)
			# last effective step (ACGT), kept here because a failed step can leave active_sequence unreadable
			self.last_sequence, self.previous_sequence = self.active_sequence, self.active_sequence
			self.steps = steps			# actual steps taken since birth
			self.mutations = mutations	# total pairs changed by those steps
			self.forced_mutations = forced_mutations	# pairs changed on the player's request
			self.growth_sequence = growth_sequence	# ACGT, right after its last growth (None: never grew)
			self._step_tokens = STEP_BURST	# rate limiting (token bucket)
			self._step_refill = monotonic()

		def to_bases(self, seq):
			"""owner's charset -> ACGT ; ValueError on any other symbol"""
			if not set(seq) <= set(self.charset):
				raise ValueError(f"{self.name!r}: symbols {''.join(sorted(set(seq) - set(self.charset)))!r} not in charset {self.charset!r}")
			return seq.translate(self._to_bases)

		def from_bases(self, seq):
			"""ACGT -> owner's charset"""
			return seq.translate(self._from_bases)

		@classmethod
		def from_row(cls, row):
			"""row: a creature from db (sequences in ACGT, with its owner's charset)"""
			return cls(
				name=row['name'], birthdate=row['birthdate'], birthplace=row['birthplace'],
				birth_sequence=row['birth_sequence'], current_sequence=row['current_sequence'],
				steps=row['steps'], mutations=row['mutations'], forced_mutations=row['forced_mutations'],
				creature_id=row['id'], symbols=row['charset'], growth_sequence=row.get('growth_sequence'),
				birth_lat=row.get('birth_lat'), birth_lon=row.get('birth_lon'),
				lat=row.get('lat'), lon=row.get('lon'), altitude=row.get('altitude'),
			)

		def allow_step(self):
			"""rate limit, independent of what the client claims its walk/run speed is"""
			now = monotonic()
			self._step_tokens = min(STEP_BURST, self._step_tokens + (now - self._step_refill) * MAX_STEPS_PER_SECOND)
			self._step_refill = now
			if self._step_tokens < 1:
				return False
			self._step_tokens -= 1
			return True

		def step(self, force=None):
			before = self.last_sequence
			forced = None if force is None else self.to_bases(force)
			try:
				super().step(forced)	# raises (and is not counted) when no step took place
			except ForcedMutation:
				# no step, but the sequence is now the forced one: step_creature() then steps from it
				try:
					self.last_sequence = self.active_sequence
				except ValueError:	# unreadable: keep the last effective step
					pass
				raise
			except StasisAchieved:
				# no step either ; the engine keeps the chain it found, which is what gets saved and grown
				try:
					self.last_sequence = self.active_sequence
				except ValueError:
					pass
				raise
			after = self.last_sequence = self.active_sequence
			self.steps += 1
			self.mutations += sum(a != b for a, b in zip(before, after)) + abs(len(after) - len(before))
			# every step moves it a little, as its genome says (see movement.py) ; its birthplace stays
			self.lat, self.lon, self.altitude = movement.move(self.lat, self.lon, self.altitude, before, after)
			return after

		def combination_count(self, seq):
			"""
				god mode: how many chains seq (owner's charset) can still turn into, as in mitosis' chain_summary
				(1: stasis) ; from its letters only, like a step: nothing changes, nothing is taken from the environment
			"""
			bases = self.to_bases(seq)
			if hasattr(self, 'letters_chain'):	# mitosis
				return self.letters_chain(bases).expand_and_crunch().combination_count
			return self.dummy_combination_count(bases)

		def grow(self, side):
			"""
				after a stasis (see grow_creature): one random base added at the 'left' or 'right' end of the sequence,
				applied like a forced sequence but neither stepped nor counted as a forced mutation ; returns the base (owner's charset)
			"""
			base = choice(MITOSIS_BASES)
			grown = base + self.last_sequence if side == 'left' else self.last_sequence + base
			try:
				super().step(grown)
			except ForcedMutation:
				pass
			self.last_sequence = self.growth_sequence = self.active_sequence
			return self.from_bases(base)

		def save(self, previous_sequence = None):
			"""persist last effective step sequence (ACGT, packed by db) and counters"""
			if self.id is not None:
				db.save_creature_state(self.id, self.last_sequence, self.steps, self.mutations, self.forced_mutations,
					self.lat, self.lon, self.altitude)
			if previous_sequence is not None:
				self.previous_sequence = previous_sequence

		def __str__(self):
			return self.name

		def __repr__(self):
			return f"<Creature:{self.name} ({self.from_bases(self.birth_sequence)})>"

		def release_resources(self):
			"""
				it died: what its chain is made of goes back to the environment, once (the test engine, without
				mitosis, holds none). A step that killed it never swapped its chain (see mitosis.Sequence.step):
				it gives back what it held before
			"""
			if getattr(self, '_released', False) or not hasattr(self, 'ref_chain'):
				return
			self._released = True
			self.environment.resource_swap(self.chain_resources(self.ref_chain), [])

		@property
		def dic(self):
			return {
				**creature_dic(
					id=self.id, name=self.name, birthdate=self.birthdate, birthplace=self.birthplace,
					birth_sequence=self.birth_sequence, current_sequence=self.last_sequence,
					steps=self.steps, mutations=self.mutations, forced_mutations=self.forced_mutations,
					charset=self.charset, growth_sequence=self.growth_sequence,
					birth_lat=self.birth_lat, birth_lon=self.birth_lon,
					lat=self.lat, lon=self.lon, altitude=self.altitude,
				),
				# now (see health) ; and what it was computed from, for the play page's health bar
				'health': health(len(self.last_sequence), low := lowest_resource_count()),
				'lowest_resource_count': low,
			}


def lowest_resource_count():
	"""the count of the scarcest resource in the environment (None: it has none)"""
	return min(local_environment.resource_count.values(), default=None)


def health(genome_len, low_count):
	"""
		a living creature's health, in percent (an integer from 0 to 100 ; None: no resources to judge by): how
		scarce the scarcest resource is for a genome of that length. Linear, from 1% when only one is left to 100%
		when there are genome_len - 1 (a creature has genome_len - 1 links, see mitosis) or more ; 0% when none is
		left (or less: counts can go negative). static/script.js computes it the same way (creatureHealth)
	"""
	if low_count is None:
		return None
	if low_count < 1:
		return 0
	full = max(genome_len - 1, 2)	# from 1 (1%) to full (100%)
	return min(100, floor(1.5 + 99 * (low_count - 1) / (full - 1)))	# halves up, as Math.round in script.js


"""
	ACCOUNTS AND CREATURES
"""
from sqlite3 import IntegrityError
from datetime import date

SESSION_COOKIE = "session_token"
MAX_NAME_LEN = 40
MAX_PLACE_LEN = 80
GENOME_LEN_MIN = 6
GENOME_LEN_MAX = 256
MAX_CREATURES_LIMIT = 100	# upper bound the admin can grant

# live Creature objects, loaded from the DB on first use: creature id -> Creature
live_creatures = {}

def live_creature(row):
	"""living creatures only: building a Sequence takes resources from the environment"""
	assert row['died_at'] is None, f"creature {row['name']!r} is dead"
	creature = live_creatures.get(row['id'])
	if creature is None:
		creature = live_creatures[row['id']] = Creature.from_row(row)
	return creature

def creature_view(row):
	"""a creature row as sent to the browser: the live state if alive, the stored one if dead"""
	return creature_dic(**row) if row['died_at'] is not None else live_creature(row).dic

def user_creatures(user_id):
	"""the user's living creatures, as dicts"""
	return [creature_view(row) for row in db.list_creatures(user_id)]

def user_creature(user_id, name):
	"""one of the user's own living creatures, by name ; None if the user doesn't own it, False if it is dead"""
	row = db.get_creature(user_id, name)
	if row is None:
		return None
	return live_creature(row) if row['died_at'] is None else False

def kill(creature, cause):
	"""a creature died: persist its last state and death, and let go of its live object"""
	creature.save()
	db.kill_creature(creature.id, cause)
	live_creatures.pop(creature.id, None)
	creature.release_resources()	# back into the environment (starved or slaughtered alike)

def slaughter(user_id, name, cause):
	"""kill one of the user's living creatures on purpose ; returns False if it has no living creature by that name"""
	creature = user_creature(user_id, name)
	if not creature:	# None: no such creature, False: already deceased
		return False
	kill(creature, cause)
	return True

def current_account(cookies=None):
	"""user row for the request's (or websocket's) session cookie, or None"""
	if cookies is None:
		cookies = request.cookies
	return db.session_user(cookies.get(SESSION_COOKIE))

def current_user(start=False):
	"""session user as a dict (creatures as dicts, see creature_view), or None"""
	account = current_account()

	if not account:
		return None

	if start is True:
		cprint(f"{account['username']} joined the game!",'green')

	return {**dict(account), 'creatures': user_creatures(account['id'])}

def is_logged_in():
	return current_account() is not None

@app.context_processor
async def inject_account():
	"""
		every template gets the logged-in account (or None) for the common header, and whether the birthplace
		field can suggest places (see geo.py)
	"""
	try:
		account = current_account()
	except RuntimeError:	# no request context
		account = None
	return {'account': account, 'place_suggestions': geo.GEOCODER == 'cities', 'globe_textures': globe_textures(account)}


"""
	the Earth's image on globes (see static/globe.js), NASA's Blue Marble Next Generation, January 2004
	(world.200401.3x21600x10800.jpg, resized) ; a player's preference (profile page). WebGL cannot use images wider
	than the graphics card's maximum texture size: the browser then takes the next smaller one
"""
GLOBE_TEXTURES = {	# key -> (file in static/, width, description) ; smallest first
	'standard': ('maps/bluemarble-200401.jpg', 5400, "standard: 5400 × 2700 pixels (about 7 km per pixel), 1.9 MB"),
	'high': ('maps/bluemarble-200401-10800.jpg', 10800, "high: 10800 × 5400 pixels (3.7 km per pixel), 6.2 MB"),
	'highest': ('maps/bluemarble-200401-16384.jpg', 16384, "highest: 16384 × 8192 pixels (2.4 km per pixel), 12 MB ; "
		"needs a graphics card that takes 16384-pixel textures"),
}


def globe_textures(account):
	"""for the page: [{url, width}] from the account's choice down to the smallest, the browser takes the first it can"""
	keys = list(GLOBE_TEXTURES)
	chosen = (account and account['globe_texture']) if account else None
	top = keys.index(chosen) if chosen in GLOBE_TEXTURES else 0
	return [{'url': url_for('static', filename=GLOBE_TEXTURES[key][0]), 'width': GLOBE_TEXTURES[key][1]}
		for key in reversed(keys[:top + 1])]

# for broadcast messages
connected_clients = set()

"""
	LOGIN RATE LIMITING, per username (whether or not the account exists, so that it tells nothing about it):
	at most LOGIN_MAX_FAILURES failed attempts in LOGIN_FAILURE_WINDOW seconds ; past that, attempts are
	refused without even checking the password until the oldest failure is out of the window.
	In memory: a restart clears it (single process, like live_creatures).
"""
LOGIN_MAX_FAILURES = int(environ.get("MYTHOSIS_LOGIN_MAX_FAILURES", 5))
LOGIN_FAILURE_WINDOW = int(environ.get("MYTHOSIS_LOGIN_FAILURE_WINDOW", 15*60))
login_failures = {}	# casefolded username (usernames are COLLATE NOCASE) -> deque of monotonic() failure times

def _login_key(username):
	return username.casefold()

def login_retry_after(username):
	"""seconds before username may try to log in again, 0 if it may now"""
	failures = login_failures.get(_login_key(username))
	if not failures:
		return 0
	now = monotonic()
	while failures and now - failures[0] >= LOGIN_FAILURE_WINDOW:
		failures.popleft()
	if len(failures) < LOGIN_MAX_FAILURES:
		return 0
	return int(LOGIN_FAILURE_WINDOW - (now - failures[0])) + 1

def login_failed(username):
	now = monotonic()
	if len(login_failures) > 10000:	# keep memory bounded: forget usernames with no recent failure
		for key in [k for k, f in login_failures.items() if not f or now - f[-1] >= LOGIN_FAILURE_WINDOW]:
			del login_failures[key]
	login_failures.setdefault(_login_key(username), deque(maxlen=LOGIN_MAX_FAILURES)).append(now)

def login_succeeded(username):
	login_failures.pop(_login_key(username), None)

try:
	from meta_login import login_validator	# external credential check ; the account must still exist in the DB
except ImportError:
	login_validator = None


"""
	BROADCAST-RELATED FUNCTIONS AND ROUTES
"""
from asyncio import sleep as asleep, create_task, CancelledError, get_running_loop
from json import dumps as json_dumps, loads as json_loads
from urllib.parse import urlparse
async def broadcast():
	dead = set()

	while True:
		resource_history.record()	# god mode graph ; never broadcast
		message = json_dumps( local_environment.stats() )

		for client in connected_clients:
			try:
				await client.send(message)
			except Exception as e:
				print(f"Failed to send message to a client: {e}")
				dead.add(client)

		connected_clients.difference_update(dead)

		# TODO do some additional effort to achieve ~constant client update interval
		await asleep(5)


@app.before_serving
async def startup():
    app.periodic_task = create_task(broadcast())


@app.after_serving
async def shutdown():
    app.periodic_task.cancel()
    try:
        await app.periodic_task
    except CancelledError:
        pass


"""
	TEMPLATE ROUTES
"""
from quart import flash, abort

@app.route('/')
async def index():
	return await render_template('index.html')


@app.route('/login', methods=['GET'])
async def login_pre():
	if is_logged_in():
		return redirect(url_for('play_autogol'))

	return await render_template('login.html')


@app.route('/login', methods=['POST'])
async def login_post():
	form = await request.form

	username = (form.get('username') or '').strip()
	password = form.get('password') or ''
	remember = form.get('remember') == 'on'

	# checked first: a locked-out username costs no password hashing either
	if (retry_after := login_retry_after(username)):
		cprint(f"login refused for {username=}: too many failed attempts", 'red')
		response = await make_response(await render_template('login.html',
			error=f"Too many failed attempts: try again in {(retry_after + 59) // 60} minute(s)", username=username), 429)
		response.headers['Retry-After'] = str(retry_after)
		return response

	if login_validator is not None:
		user = db.get_user_by_name(username) if login_validator(username, password) else None
	else:
		user = db.authenticate(username, password)

	if not user:
		login_failed(username)
		cprint(f"login failed for {username=}", 'red')
		return await render_template('login.html', error="Invalid username or password", username=username), 401

	login_succeeded(username)
	# plain form POST + redirect (not fetch), so that browsers' password managers offer to save the login
	token = db.create_session(user['id'], remember)
	response = redirect(url_for('play_autogol'), 303)
	response.set_cookie(
		SESSION_COOKIE,
		token,
		httponly=True,
		secure=SECURE_COOKIES,
		samesite='Lax',	# not sent with cross-site POSTs (CSRF)
		max_age=int(db.SESSION_TTL_REMEMBER.total_seconds()) if remember else None
	)
	return response


@app.route('/logout', methods=['GET'])
async def logout_get():
	"""old links and bookmarks: logging out takes a POST (SameSite cookies keep other sites from sending one)"""
	return redirect(url_for('play_autogol') if is_logged_in() else url_for('login_pre'))


@app.route('/logout', methods=['POST'])
async def logout():
	db.delete_session(request.cookies.get(SESSION_COOKIE))

	response = await make_response(await render_template('logout.html', account=None))
	response.delete_cookie(SESSION_COOKIE)
	response.delete_cookie("extra_data")	# legacy cookie
	return response


@app.route('/play')
async def play_autogol():
	user = current_user(True)
	if not user:
		return redirect(url_for('login_pre'))

	return await render_template(
		'play.html',
		has_creatures=bool(user['creatures']),
		max_creatures=user['max_creatures'],
		can_destroy=bool(user['can_destroy']),
		can_slaughter=bool(user['can_slaughter']),
		is_god=bool(user['is_god']),
		record_paths=bool(user['record_paths']),	# see recordPathPoint in script.js
		steps_per_second=MAX_STEPS_PER_SECOND,
		charset=user['charset'],
		genome_len_min=GENOME_LEN_MIN,
		genome_len_max=GENOME_LEN_MAX,
		default_genome_len=min(GENOME_LEN_MIN, GENOME_LEN_MAX),
		max_name_len=MAX_NAME_LEN,
		max_place_len=MAX_PLACE_LEN,
	)


@app.route('/discoveries')
async def discoveries():
	"""stasis discoveries: each path (previous sequence -> stasis sequence), its first finder and their score"""
	account = current_account()
	charset = account['charset'] if account else db.DEFAULT_CHARSET	# shown in the viewer's bases
	to_charset = str.maketrans(MITOSIS_BASES, charset)
	finds = db.list_stasis_discoveries()
	# the finders' creatures, for the info popup: what the play page shows of them, without the current sequence
	creatures = {}
	for creature_id, row in db.get_creatures_by_id(find['creature_id'] for find in finds if find['creature_id']).items():
		creature = creature_dic(**row)
		del creature['current_sequence']
		creatures[creature_id] = creature
	for find in finds:
		find['genome_len'] = len(find['stasis_sequence'])
		if find['creature_id'] not in creatures:
			find['creature_id'] = None
		find['stasis_sequence'] = find['stasis_sequence'].translate(to_charset)
		if find['previous_sequence'] is not None:
			find['previous_sequence'] = find['previous_sequence'].translate(to_charset)
		find['found_at'] = find['found_at'][:19].replace('T', ' ')
	return await render_template('discoveries.html', finds=finds, creatures=creatures)


@app.route('/rules')
async def game_rules():
	return await render_template('rules.html')


@app.route('/genetics')
async def info_genetics():
	return await render_template('genetics.html')


@app.route('/bounty')
async def feature_bounty():
	return await render_template('feature_bounty.html')


@app.route('/TODO')
async def info_wip():
	return await render_template('WIP.html')


"""
	VISUALIZATIONS (static/visualizations/*.js, see static/visualizations.js)
"""
import re
VISUALIZATIONS_DIR = path.join(path.dirname(path.abspath(__file__)), 'static', 'visualizations')

@app.route('/api/visualizations')
async def api_visualizations():
	"""built-in visualization scripts ; display name from a first line like '// @name Hilbert curve'"""
	items = []
	for filename in sorted(listdir(VISUALIZATIONS_DIR)):
		if not filename.endswith('.js'):
			continue
		with open(path.join(VISUALIZATIONS_DIR, filename), encoding='utf-8') as f:
			m = re.match(r'//\s*@name\s+(.+)', f.readline())
		items.append({
			'id': f"builtin:{filename[:-3]}",
			'name': m.group(1).strip() if m else filename[:-3],
			'url': url_for('static', filename=f'visualizations/{filename}'),
		})
	return jsonify(items)


"""
	ADMIN
"""
def require_admin():
	account = current_account()
	if not account:
		return redirect(url_for('login_pre'))
	if not account['is_admin']:
		abort(403)
	return None


@app.route('/admin', methods=['GET'])
async def admin_page():
	if (denied := require_admin()) is not None:
		return denied

	# accounts (with their score) ; every creature is in the Bestiary
	return await render_template(
		'admin.html',
		users=db.list_users(),
		max_creatures_limit=MAX_CREATURES_LIMIT,
		genome_len_min=GENOME_LEN_MIN,
		genome_len_max=GENOME_LEN_MAX,
		default_genome_len=min(GENOME_LEN_MIN, GENOME_LEN_MAX),
		max_name_len=MAX_NAME_LEN,
		max_place_len=MAX_PLACE_LEN,
	)


@app.route('/admin/users/new', methods=['GET'])
async def admin_new_user_page():
	"""the account creation form (posted to admin_create_user)"""
	if (denied := require_admin()) is not None:
		return denied

	return await render_template(
		'admin_new_user.html',
		max_creatures_limit=MAX_CREATURES_LIMIT,
		default_charset=db.DEFAULT_CHARSET,
	)


@app.route('/bestiary')
async def bestiary():
	"""
		every creature of every player, for any logged-in player ; their current sequence (and the one bases are styled
		against) only for admins, as on the Discoveries page
	"""
	account = current_account()
	if not account:
		return redirect(url_for('login_pre'))

	creatures = [bestiary_row(row, account['is_admin']) for row in db.list_all_creatures()]
	return await render_template('bestiary.html', creatures=creatures, geo_attribution=geo.attribution(),
		record_paths=bool(account['record_paths']))


@app.route('/api/bestiary')
async def api_bestiary():
	"""every creature, as on the Bestiary page: for an open page to catch up (see static/bestiary.js)"""
	account = current_account()
	if not account:
		return jsonify({"error": "not authenticated"}), 403
	return jsonify([bestiary_row(row, account['is_admin']) for row in db.list_all_creatures()])


def bestiary_row(row, is_admin):
	"""a creature (db row) as the Bestiary shows it: without its current sequence (and reference) but for admins"""
	creature = creature_dic(**row)
	if not is_admin:
		del creature['current_sequence'], creature['reference_sequence']
	return creature


@app.route('/api/places')
async def api_places():
	"""
		?q=TEXT: places whose name starts with TEXT, for the birthplace field (logged-in players) ; only with the
		bundled list (see geo.py): Nominatim's usage policy forbids suggesting as one types
	"""
	if not current_account():
		return jsonify({"error": "not authenticated"}), 403
	if geo.GEOCODER != 'cities':
		return jsonify([])
	return jsonify(geo.search(request.args.get('q', '')[:MAX_PLACE_LEN]))


@app.route('/admin/users', methods=['POST'])
async def admin_create_user():
	if (denied := require_admin()) is not None:
		return denied

	form = await request.form
	username = (form.get('username') or '').strip()
	password = form.get('password') or ''
	is_admin = form.get('is_admin') == 'on'
	can_destroy = form.get('can_destroy') == 'on'
	can_slaughter = form.get('can_slaughter') == 'on'
	is_god = form.get('is_god') == 'on'
	charset = (form.get('charset') or '').strip() or None	# blank: random bases
	first_name = (form.get('first_name') or '').strip() or None
	last_name = (form.get('last_name') or '').strip() or None
	email = (form.get('email') or '').strip() or None
	try:
		max_creatures = int(form.get('max_creatures', ''))
	except ValueError:
		max_creatures = -1

	if not 1 <= len(username) <= 64:
		await flash("Username must be 1 to 64 characters long.", 'error')
	elif len(password) < 8:
		await flash("Password must be at least 8 characters long.", 'error')
	elif not 0 <= max_creatures <= MAX_CREATURES_LIMIT:
		await flash(f"Creature limit must be between 0 and {MAX_CREATURES_LIMIT}.", 'error')
	elif charset is not None and (error := db.charset_error(charset)):
		await flash(f"Invalid bases {charset!r}: {error}.", 'error')
	elif any(len(name) > MAX_PERSON_NAME_LEN for name in (first_name, last_name) if name):
		await flash(f"First and last names must be at most {MAX_PERSON_NAME_LEN} characters long.", 'error')
	elif email is not None and (len(email) > EMAIL_MAX_LEN or not EMAIL_PATTERN.fullmatch(email)):
		await flash(f"Invalid e-mail address {email!r}.", 'error')
	else:
		is_god = is_god and bool(current_account()['is_god'])	# secret: only an account in god mode can grant it
		try:
			db.create_user(username, password, max_creatures, is_admin, can_destroy, can_slaughter, charset, is_god,
				first_name=first_name, last_name=last_name, email=email)
		except IntegrityError:
			await flash(f"Username {username!r} is already taken.", 'error')
		else:
			cprint(f"account {username!r} created by {current_account()['username']!r}", 'green')
			await flash(f"Account {username!r} created.", 'ok')
			return redirect(url_for('admin_page'))

	return redirect(url_for('admin_new_user_page'))	# the form again, with what went wrong


MAX_PERSON_NAME_LEN = 64
EMAIL_PATTERN = re.compile(r"[^@\s]+@[^@\s]+\.[^@\s]+")	# a sanity check, not a proof the address works


"""
	PROFILE: what players set for themselves
"""
@app.route('/profile', methods=['GET'])
async def profile_page():
	account = current_account()
	if not account:
		return redirect(url_for('login_pre'))
	return await render_template('profile.html', max_person_name_len=MAX_PERSON_NAME_LEN,
		textures={key: description for key, (_, _, description) in GLOBE_TEXTURES.items()})


@app.route('/profile', methods=['POST'])
async def profile_save():
	"""
		first and last name, whether the play page records the creatures' paths (in the browser, see script.js), and
		the globe's image
	"""
	account = current_account()
	if not account:
		return redirect(url_for('login_pre'))
	form = await request.form
	first_name = (form.get('first_name') or '').strip() or None
	last_name = (form.get('last_name') or '').strip() or None
	record_paths = form.get('record_paths') == 'on'
	globe_texture = form.get('globe_texture') or 'standard'
	if globe_texture not in GLOBE_TEXTURES:
		await flash("Unknown globe image.", 'error')
	elif any(len(name) > MAX_PERSON_NAME_LEN for name in (first_name, last_name) if name):
		await flash(f"First and last names must be at most {MAX_PERSON_NAME_LEN} characters long.", 'error')
	else:
		db.set_profile(account['id'], first_name, last_name, record_paths, globe_texture)
		await flash("Profile saved.", 'ok')
	return redirect(url_for('profile_page'))

EMAIL_MAX_LEN = 254


async def god_number_field(user_id, field, low, high):
	"""
		god mode, admin page: the posted 'value' of field for an account, an integer from low to high (None: no bound) ;
		returns (user, value), or None once the reason was flashed. To anyone else, as if the route did not exist
	"""
	if (denied := require_admin()) is not None:
		return denied
	if not current_account()['is_god']:
		abort(404)
	user = db.get_user(user_id)
	if not user:
		abort(404)
	form = await request.form
	try:
		value = int(form.get('value', ''))
	except ValueError:
		value = None
	if value is None or value < low or (high is not None and value > high):
		await flash(f"{field} of {user['username']!r} must be a whole number " +
			(f"from {low} to {high}." if high is not None else f"of at least {low}."), 'error')
		return None
	return user, value


@app.route('/admin/users/<int:user_id>/score', methods=['POST'])
async def admin_set_score(user_id):
	"""god mode: set an account's score"""
	result = await god_number_field(user_id, 'Score', 0, None)
	if isinstance(result, tuple):
		user, score = result
		db.set_score(user_id, score)
		cprint(f"{current_account()['username']!r} (god mode) set the score of {user['username']!r}: {user['score']} -> {score}", 'magenta')
		await flash(f"Score of {user['username']!r} is now {score}.", 'ok')
	elif result is not None:
		return result
	return redirect(url_for('admin_page'))


@app.route('/admin/users/<int:user_id>/max_creatures', methods=['POST'])
async def admin_set_max_creatures(user_id):
	"""god mode: set an account's creature limit (living creatures past it stay ; a play page open must be reloaded)"""
	result = await god_number_field(user_id, 'Creature limit', 0, MAX_CREATURES_LIMIT)
	if isinstance(result, tuple):
		user, limit = result
		db.set_max_creatures(user_id, limit)
		cprint(f"{current_account()['username']!r} (god mode) set the creature limit of {user['username']!r}: "
			f"{user['max_creatures']} -> {limit}", 'magenta')
		await flash(f"Creature limit of {user['username']!r} is now {limit} ; a play page they have open must be reloaded.", 'ok')
	elif result is not None:
		return result
	return redirect(url_for('admin_page'))


@app.route('/admin/users/<int:user_id>/permissions', methods=['POST'])
async def admin_set_permission(user_id):
	"""turn one of an account's permissions (db.PERMISSIONS) on or off"""
	if (denied := require_admin()) is not None:
		return denied
	user = db.get_user(user_id)
	if not user:
		abort(404)

	form = await request.form
	permission = form.get('permission')
	value = form.get('value') == 'on'	# an unchecked checkbox is not sent
	# god mode is secret: to an admin not in god mode, it is no permission at all
	if permission not in db.PERMISSIONS or (permission == 'is_god' and not current_account()['is_god']):
		await flash(f"Unknown permission {permission!r}.", 'error')
	else:
		db.set_permission(user_id, permission, value)
		cprint(f"{current_account()['username']!r} set {permission}={value} for {user['username']!r}", 'yellow')
		if permission == 'is_god':
			await flash(f"God mode {'enabled' if value else 'disabled'} for {user['username']!r} ; a play page they have open must be reloaded.", 'ok')
		else:
			what = permission.removeprefix('can_')
			await flash(f"{user['username']!r} {'may now' if value else 'may no longer'} {what} creatures.", 'ok')

	return redirect(url_for('admin_page'))


@app.route('/admin/users/<int:user_id>/charset', methods=['POST'])
async def admin_set_charset(user_id):
	"""override an account's bases ; its creatures are translated (same genomes, new symbols)"""
	if (denied := require_admin()) is not None:
		return denied
	user = db.get_user(user_id)
	if not user:
		abort(404)

	form = await request.form
	charset = (form.get('charset') or '').strip()
	if (error := db.charset_error(charset)):
		await flash(f"Invalid bases {charset!r} for {user['username']!r}: {error}.", 'error')
	elif charset != user['charset']:
		# stored genomes don't depend on the charset, but live creatures hold it: rebuild them from the DB on next use
		for row in db.list_creatures(user_id):
			if (creature := live_creatures.pop(row['id'], None)) is not None:
				creature.save()
		db.set_charset(user_id, charset)
		cprint(f"bases of {user['username']!r} changed from {user['charset']!r} to {charset!r} by {current_account()['username']!r}", 'yellow')
		await flash(f"Bases of {user['username']!r} are now {charset!r} ; a play page they have open must be reloaded.", 'ok')

	return redirect(url_for('admin_page'))


"""
	API ROUTES
"""
@app.route("/api/user")
async def api_user_stats():
	"""show statistics about a user"""
	# TODO show user stats

BUCKET_FILL_KINDS = ('one', 'mix', 'all')	# see Environment.bucket_fill
BUCKET_FILL_MAX = 1000	# elements per request: bucket_fill loops count times, on the event loop

@app.route("/api/bucket", methods=["POST"])
async def api_bucket_fill():
	user = current_user()

	if not user:
		return jsonify({"error": "not authenticated"}), 403
	# TODO ensure transaction for user is processed!
	# TODO log total count in a safe place (in case of crash)

	# validated here, Environment.bucket_fill trusts its arguments (a count <= 0 loops forever)
	data = await request.get_json(silent=True)
	what = data.get('what') if isinstance(data, dict) else None
	count = data.get('count') if isinstance(data, dict) else None
	if what not in BUCKET_FILL_KINDS:
		return jsonify({"error": f"'what' must be one of {', '.join(BUCKET_FILL_KINDS)}"}), 400
	if type(count) is not int or not 1 <= count <= BUCKET_FILL_MAX:	# not bool, not float
		return jsonify({"error": f"'count' must be an integer between 1 and {BUCKET_FILL_MAX}"}), 400
	if not local_environment.resources_list:
		return jsonify({"error": "this environment has no resources"}), 503

	local_environment.bucket_fill(user, what, count)
	return jsonify({"status": "ok"})
	

def god_account():
	"""the session's account if god mode is enabled for it, else None (admin or not: the two are independent)"""
	account = current_account()
	return account if account and account['is_god'] else None


GOD_DIR = path.join(path.dirname(path.abspath(__file__)), "god")	# god mode's scripts and styles: not in static/

@app.route("/god/<path:filename>")
async def god_file(filename):
	"""a file of GOD_DIR, to god mode accounts only ; to anyone else, as if it did not exist"""
	if not god_account():
		abort(404)
	response = await send_from_directory(GOD_DIR, filename)
	response.headers['Cache-Control'] = 'private, no-store'	# never kept by a shared cache, nor after god mode is gone
	return response


@app.route("/api/god/creatures/sequence", methods=["POST"])
async def api_god_set_sequence():
	"""
		god mode, to help diagnose the engine: replace the current sequence of one of the account's living creatures,
		{"name": ..., "sequence": in the owner's bases} ; no step, no mutation counted. The creature's live object is
		dropped and rebuilt from the stored sequence (as after a server restart), so the engine starts from it
	"""
	account = god_account()
	if not account:
		abort(404)	# god mode is secret: as if the route did not exist
	data = await request.get_json(silent=True)
	if not isinstance(data, dict):
		return jsonify({"error": "expected {name, sequence}"}), 400
	name, sequence = str(data.get("name") or ""), data.get("sequence")
	row = db.get_creature(account['id'], name)
	if row is None or row['died_at'] is not None:
		return jsonify({"error": f"no living creature named {name!r}"}), 404
	if not isinstance(sequence, str) or not GENOME_LEN_MIN <= len(sequence) <= GENOME_LEN_MAX:
		return jsonify({"error": f"the sequence must have {GENOME_LEN_MIN} to {GENOME_LEN_MAX} bases"}), 400
	if not set(sequence) <= set(row['charset']):
		return jsonify({"error": f"only the bases {row['charset']} may be used"}), 400
	before = row['current_sequence'].translate(str.maketrans(MITOSIS_BASES, row['charset']))
	creature = live_creatures.pop(row['id'], None)
	if creature is not None:	# keep the counters of the live object (saved after every step anyway)
		creature.save(True)
	db.set_creature_sequence(row['id'], sequence.translate(str.maketrans(row['charset'], MITOSIS_BASES)))
	creature = live_creature(db.get_creature(account['id'], name))	# rebuilt by the engine from the new sequence
	cprint(f"{account['username']!r} (god mode) set the sequence of {name!r}: {before} -> {sequence}"
		f" ; engine now at {creature.from_bases(creature.active_sequence)}", 'magenta')
	return jsonify({"status": "ok", "creature": creature.dic})


@app.route("/api/god/creatures/combinations", methods=["POST"])
async def api_god_combinations():
	"""
		god mode: {"name": ..., "sequence": in the owner's bases} -> {"count": combination count of the sequence,
		as a string (it can exceed JavaScript's integer precision)} ; the account's living creatures only
	"""
	account = god_account()
	if not account:
		abort(404)	# god mode is secret: as if the route did not exist
	data = await request.get_json(silent=True)
	if not isinstance(data, dict):
		return jsonify({"error": "expected {name, sequence}"}), 400
	creature = user_creature(account['id'], str(data.get("name") or ""))
	if not creature:	# None: not theirs ; False: deceased
		return jsonify({"error": "no such living creature"}), 404
	sequence = data.get("sequence")
	if not isinstance(sequence, str) or not GENOME_LEN_MIN <= len(sequence) <= GENOME_LEN_MAX:
		return jsonify({"error": f"the sequence must have {GENOME_LEN_MIN} to {GENOME_LEN_MAX} bases"}), 400
	try:
		count = creature.combination_count(sequence)
	except ValueError as e:	# bases outside the owner's charset
		return jsonify({"error": str(e)}), 400
	return jsonify({"count": str(count)})


@app.route("/api/environment/history")
async def api_environment_history():
	"""
		min, max, mean and stdev of the resource counts over time (any player ; the counts of each resource are god mode only)
		?since=TIMESTAMP gives only the newer samples ; {"history": [[timestamp, min, max, mean, stdev], ...]}
	"""
	if not current_account():
		return jsonify({"error": "not authenticated"}), 403

	since = request.args.get('since')
	try:
		since = float(since) if since is not None else None
	except ValueError:
		return jsonify({"error": "'since' must be a timestamp"}), 400

	return jsonify({"history": [[ts, *stats] for ts, counts in resource_history.since(since) if (stats := sample_stats(counts))]})


@app.route("/api/god/resources", methods=["GET"])
async def api_god_resources():
	"""
		history of every resource's count (god mode only) ; ?since=TIMESTAMP gives only the newer samples
		{"resources": [names], "now": [current counts], "history": [[timestamp, [counts]], ...]}
	"""
	if not god_account():
		abort(404)	# god mode is secret: as if the route did not exist

	since = request.args.get('since')
	try:
		since = float(since) if since is not None else None
	except ValueError:
		return jsonify({"error": "'since' must be a timestamp"}), 400

	env = local_environment
	return jsonify({
		"resources": [resource_label(i) for i in range(len(env.resources_list))],
		"now": [env.resource_count.get(res, 0) for res in env.resources_list],
		"history": resource_history.since(since),
	})


@app.route("/api/god/resources", methods=["POST"])
async def api_god_adjust_resources():
	"""add or remove resources of one type, free of charge (god mode only) ; {"resource": index, "delta": +/-n}"""
	god = god_account()
	if not god:
		abort(404)	# god mode is secret: as if the route did not exist

	data = await request.get_json(silent=True)
	index = data.get('resource') if isinstance(data, dict) else None
	delta = data.get('delta') if isinstance(data, dict) else None
	if type(index) is not int or not 0 <= index < len(local_environment.resources_list):	# not bool
		return jsonify({"error": "'resource' must be the index of one of the environment's resources"}), 400
	if type(delta) is not int or delta == 0 or abs(delta) > GOD_ADJUST_MAX:
		return jsonify({"error": f"'delta' must be a non-zero integer between -{GOD_ADJUST_MAX} and {GOD_ADJUST_MAX}"}), 400

	applied = god_adjust(index, delta)
	res = local_environment.resources_list[index]
	cprint(f"{god['username']!r} (god mode) {'added' if delta > 0 else 'removed'} {abs(applied)} x {res} (asked {delta:+d})", 'magenta')
	return jsonify({"status": "ok", "applied": applied, "count": local_environment.resource_count[res]})


@app.route("/api/creatures")
async def api_creatures():
	user = current_user()

	if not user:
		return jsonify({"error": "not authenticated"}), 403

	return jsonify( user.get("creatures", []) )


@app.route("/api/creatures/sematary")
async def api_creatures_sematary():
	"""the user's deceased creatures (read-only, for analysis), most recent death first"""
	account = current_account()

	if not account:
		return jsonify({"error": "not authenticated"}), 403

	return jsonify([creature_dic(**row) for row in db.list_deceased(account['id'])])


@app.route("/api/player/stats")
async def api_player_stats():
	"""the session player's statistics (see db.player_stats), with their name and creature limit"""
	account = current_account()

	if not account:
		return jsonify({"error": "not authenticated"}), 403

	return jsonify({"username": account['username'], "max_creatures": account['max_creatures'], **db.player_stats(account['id'])})


async def requested_creature_name():
	data = await request.get_json(silent=True)
	return str(data.get("name") or "") if isinstance(data, dict) else ""


@app.route("/api/creatures/destroy", methods=["POST"])
async def api_creatures_destroy():
	"""delete a deceased creature for good ; only for accounts allowed to"""
	account = current_account()

	if not account:
		return jsonify({"error": "not authenticated"}), 403
	if not account['can_destroy']:
		return jsonify({"error": "this account may not destroy creatures"}), 403

	name = await requested_creature_name()
	if db.destroy_creature(account['id'], name) is None:
		return jsonify({"error": f"no deceased creature named {name!r}"}), 404

	cprint(f"{account['username']!r} destroyed the corpse of {name!r}", 'white')
	return jsonify({"status": "ok"})


@app.route("/api/creatures/slaughter", methods=["POST"])
async def api_creatures_slaughter():
	"""kill one of the account's living creatures (it goes to the Sematary) ; only for accounts allowed to"""
	account = current_account()

	if not account:
		return jsonify({"error": "not authenticated"}), 403
	if not account['can_slaughter']:
		return jsonify({"error": "this account may not slaughter creatures"}), 403

	name = await requested_creature_name()
	if not slaughter(account['id'], name, 'slaughtered'):
		return jsonify({"error": f"no living creature named {name!r}"}), 404

	cprint(f"{account['username']!r} slaughtered {name!r}", 'red')
	return jsonify({"status": "ok", "creature": creature_dic(**db.get_creature(account['id'], name))})


@app.route("/api/creatures/create", methods=["POST"])
async def api_creatures_create():
	account = current_account()

	if not account:
		return jsonify({"error": "not authenticated"}), 403

	return await create_creature_from_request(account, account['max_creatures'])


async def create_creature_from_request(owner, max_creatures, created_by=None):
	"""
		validate the JSON body and create a creature for owner (a user row) ;
		max_creatures=None ignores the owner's quota (admins)
	"""
	data = await request.get_json(silent=True)
	if not isinstance(data, dict):
		return jsonify({"error": "invalid request"}), 400

	name = str(data.get("name") or "").strip()
	birthdate = date.today().isoformat()	# born on creation day (server date) ; not up to the client
	birthplace = str(data.get("birthplace") or "").strip()
	try:
		genome_len = int(data.get("genome_len"))
	except (TypeError, ValueError):
		genome_len = None

	if not 1 <= len(name) <= MAX_NAME_LEN:
		# TODO random name?.. same for birthdate, birthplace... definitely random for the guest mode!
		return jsonify({"error": f"name must be 1 to {MAX_NAME_LEN} characters long"}), 400
	if not 1 <= len(birthplace) <= MAX_PLACE_LEN:
		return jsonify({"error": f"birthplace must be 1 to {MAX_PLACE_LEN} characters long"}), 400
	if genome_len is None or not GENOME_LEN_MIN <= genome_len <= GENOME_LEN_MAX:
		return jsonify({"error": f"genome length must be between {GENOME_LEN_MIN} and {GENOME_LEN_MAX}"}), 400

	# a place on Earth (the Bestiary maps birthplaces), see geo.py ; when the name cannot be resolved, the player
	# picks the spot on a globe: the request then carries its coordinates, and the name stays as typed
	picked = data.get("birth_lat"), data.get("birth_lon")
	if picked != (None, None):
		try:
			lat, lon = (float(v) for v in picked)
		except (TypeError, ValueError):
			lat = lon = float('nan')
		if not (-90 <= lat <= 90 and -180 <= lon <= 180):	# NaN fails too
			return jsonify({"error": "invalid birthplace coordinates"}), 400
		place = {"name": birthplace, "lat": lat, "lon": lon}
	else:
		try:
			place = await geo.locate(birthplace)
		except geo.GeocoderUnavailable as e:
			cprint(f"geocoder ({geo.GEOCODER}) unavailable: {e}", 'red')
			return jsonify({"error": "birthplaces cannot be looked up right now: pick it on the globe",
				"pick_on_globe": True}), 503
		if place is None:
			return jsonify({"error": f"no place called {birthplace!r} is known: pick it on the globe"
				+ (" (or one of the suggestions)" if geo.GEOCODER == 'cities' else ""), "pick_on_globe": True}), 400
		if geo.GEOCODER == 'cities':	# the list's own name, unambiguous ; Nominatim's full names are too long to show
			birthplace = place['name']

	birth_sequence = ''.join([choice(MITOSIS_BASES) for _ in range(genome_len)])	# stored in ACGT, see db.py
	try:
		row = db.create_creature(owner['id'], max_creatures, name, birthdate, birthplace, birth_sequence, place['lat'], place['lon'])
	except IntegrityError:
		return jsonify({"error": f"{owner['username']!r} already has a creature named {name!r}"}), 409
	if row is None:
		return jsonify({"error": f"creature limit reached ({max_creatures})"}), 403

	by = f" by {created_by['username']!r}" if created_by else ''
	cprint(f"creature {name!r} ({genome_len} pairs) born in {place['name']} ({place['lat']:.2f}, {place['lon']:.2f}) "
		f"for {owner['username']!r}{by}", 'green')
	return jsonify({
		"status": "ok",
		"creature": live_creature(row).dic,
	})


def admin_account():
	"""the session's account if it is an admin, else None"""
	account = current_account()
	return account if account and account['is_admin'] else None


@app.route("/api/admin/users/<int:user_id>/creatures", methods=["GET"])
async def api_admin_user_creatures(user_id):
	"""read-only view of an account's creatures (does not load them into the game)"""
	if not admin_account():
		return jsonify({"error": "forbidden"}), 403
	user = db.get_user(user_id)
	if not user:
		return jsonify({"error": "no such account"}), 404

	return jsonify({
		"username": user['username'],
		"max_creatures": user['max_creatures'],
		"creature_count": db.count_creatures(user_id),	# the deceased don't count towards max_creatures
		"creatures": [creature_dic(**row) for row in db.list_creatures(user_id, include_deceased=True)],
	})


@app.route("/api/admin/users/<int:user_id>/creatures", methods=["POST"])
async def api_admin_create_creature(user_id):
	"""create a creature for an account, regardless of its quota"""
	admin = admin_account()
	if not admin:
		return jsonify({"error": "forbidden"}), 403
	user = db.get_user(user_id)
	if not user:
		return jsonify({"error": "no such account"}), 404

	return await create_creature_from_request(user, None, created_by=admin)


@app.route("/api/admin/users/<int:user_id>/creatures/slaughter", methods=["POST"])
async def api_admin_slaughter_creature(user_id):
	"""kill a living creature of any account ; admins always may, whatever their own can_slaughter"""
	admin = admin_account()
	if not admin:
		return jsonify({"error": "forbidden"}), 403
	user = db.get_user(user_id)
	if not user:
		return jsonify({"error": "no such account"}), 404

	name = await requested_creature_name()
	if not slaughter(user_id, name, 'slaughtered by an administrator'):
		return jsonify({"error": f"{user['username']!r} has no living creature named {name!r}"}), 404

	cprint(f"{admin['username']!r} slaughtered {user['username']!r}'s creature {name!r}", 'red')
	return jsonify({"status": "ok"})


@app.route("/api/admin/users/<int:user_id>/creatures/destroy", methods=["POST"])
async def api_admin_destroy_creature(user_id):
	"""delete a deceased creature of any account for good ; admins always may, whatever their own can_destroy"""
	admin = admin_account()
	if not admin:
		return jsonify({"error": "forbidden"}), 403
	user = db.get_user(user_id)
	if not user:
		return jsonify({"error": "no such account"}), 404

	name = await requested_creature_name()
	if db.destroy_creature(user_id, name) is None:
		return jsonify({"error": f"{user['username']!r} has no deceased creature named {name!r}"}), 404

	cprint(f"{admin['username']!r} destroyed {user['username']!r}'s corpse of {name!r}", 'white')
	return jsonify({"status": "ok"})


@app.route("/api/creatures/activate", methods=["POST"])
async def api_creatures_activate():
	user = current_user()

	if not user:
		return jsonify({"error": "not authenticated"}), 403

	data = await request.get_json()
	try:
		creature = {
			"name": data.get("name", "").strip(),
			"birthdate": data.get("birthdate", ""),
			"birthplace": data.get("birthplace", ""),
			"steps": 0,
			"creature_proj": [],
		}
	except AttributeError as e:
		data = data.get('name')	# NOTE JS cleanup required, because the nesting is not required (and wrong). ref:KKQ82G10
		creature = {
			"name": data.get("name", "").strip(),
			"birthdate": data.get("birthdate", ""),
			"birthplace": data.get("birthplace", ""),
			"steps": 0,
			"creature_proj": [],
		}
		print("OOPS:", e)

	# TODO ensure data matches one of user's creatures? or not save them at all on the server?

	return jsonify({
		"status": "ok",
		"creature": creature,	# NOTE we might want to remove that (redundant)
	})


from custom_exceptions import MutationImpossible, StasisAchieved, ForcedMutation

async def step_creature(account, creature, sequence):
	"""
		one step requested over the websocket ; replies on it. A step costs as many points of the player's score as the
		creature has bases (stasis and death included: the engine ran) ; refused when the score is short of it,
		given back when the step fails on the server
	"""
	cost = len(creature.last_sequence)
	score = db.spend_score(account['id'], cost)
	if score is None:
		await websocket.send(json_dumps({'type': 'insufficient_score', 'name': creature.name, 'cost': cost,
			'score': db.get_score(account['id'])}))
		return
	try:
		await run_step(account, creature, sequence, score)
	except Exception:
		db.refund_score(account['id'], cost)
		raise

async def run_step(account, creature, sequence, score):
	"""step_creature, once paid: score is the player's score after it"""
	start = creature.last_sequence	# ACGT: what the effective step starts from (the edited sequence after a forced edit)
	forced = False
	try:
		try:
			creature.step(sequence)

		except ForcedMutation as e:
			forced = True
			creature.forced_mutations += e.count
			cprint(f"User {account['username']!r} requested and got {e.count} custom mutations!", 'magenta')	# TODO update game credits count
			# the engine only applied the edit: the step the player asked for is taken from it, in the same request
			# (its stasis or death is handled below, like any step)
			start = creature.last_sequence
			creature.step(None)

	except MutationImpossible as e:
		# the details (position, missing, weights) stay server-side: console and q log only
		if q is not None:
			try:	# debugging must never break the game (the death below must still be recorded)
				q.q(e, vars(e), creature.name, creature.last_sequence)
			except Exception as qe:
				cprint(f"q failed: {qe!r}", 'yellow')
		kill(creature, 'lack of resources')
		cprint(f"{account['username']!r}'s creature {creature.name!r} died (lack of resources) "
			f"at link {e.position}, missing {e.missing}, weights {e.weights}", 'red')
		await websocket.send(json_dumps({
			'type': 'creature_died',
			'message': e.human_readable(),	# player-facing text: the creature's name only
			'score': score,
			**creature_dic(**db.get_creature(account['id'], creature.name)),
		}))
		# a creature starved: the others slow down, whoever plays them (see broadcast_halt)
		await broadcast_halt(f"{account['username']}'s {creature.name} died for lack of resources: "
			"walking creatures stop, running ones slow to a walk.")
	except StasisAchieved as e:
		cprint(f"{account['username']!r}'s creature {creature.name!r} reached stasis ({e.seq}) ; previous sequence was "
			f"{'a forced one' if forced else creature.previous_sequence}", 'green')
		# ACGT: where the last effective step started from (see the else branch below), read before save() replaces it
		previous = creature.previous_sequence
		creature.save(start)	# the sequence the engine settled on (and a forced edit's count, if any)
		first_time = creature.id is not None and db.record_creature_stasis(creature.id, creature.last_sequence)
		# it must grow (see grow_creature), unless its genome is as long as allowed: an admin has to step in
		can_grow = len(creature.last_sequence) < GENOME_LEN_MAX
		if not can_grow and first_time:
			admin_log(f"creature {creature.id} {creature.name!r} of {account['username']!r} reached stasis with the longest "
				f"genome allowed ({GENOME_LEN_MAX} bases), it cannot grow: {creature.last_sequence}")
		reply = {'type': 'stasis', 'name': creature.name, 'message': e.human_readable(),
			'creature': creature.dic, 'can_grow': can_grow, 'admin_required': not can_grow,
			'score': score}	# after the step ; with the discovery's bonus, if any (see db.record_stasis)
		# kept in ACGT, whatever the owner's bases ; first finders only get the bonuses (see db.record_stasis):
		# right after a forced edit, only a stasis sequence never found counts (special bonus, no path)
		reply['forced'] = forced
		try:
			length = len(str(e.seq))
			found = db.record_stasis(str(e.seq), previous, account['id'], creature.id,
				stasis_reward(STASIS_NEW_BONUS, length), stasis_reward(STASIS_PATH_BONUS, length),
				forced=forced, forced_bonus=stasis_reward(STASIS_FORCED_BONUS, length))
		except ValueError as ve:	# not a sequence of bases: not recorded, no bonus
			cprint(f"stasis of {creature.name!r} not recorded: {ve}", 'yellow')
		else:
			reply.update(found)
			if found['bonus']:
				cprint(f"{account['username']!r} earned {found['bonus']} credits (new stasis: {found['new_stasis']}, "
					f"new path: {found['new_path']}, forced: {forced}), balance {found['credits']}", 'green')
		await websocket.send(json_dumps(reply))
	else:
		creature.save(start)	# ACGT, whatever the owner's bases (the client sends them in its own)
		await websocket.send(json_dumps({'type': 'creature_stats', **creature.dic, 'score': score}))



def stasis_reward(bonus, length):
	"""
		credits (an integer) for a discovery in a genome of length bases: bonus for the shortest genome (GENOME_LEN_MIN),
		growing with the log of the length (x1.39 at 12 bases, x3.09 at 256, with GENOME_LEN_MIN = 6)
	"""
	#return round(bonus * log(max(length, 2)) / log(max(GENOME_LEN_MIN, 2)))
	""" linear reward ; it is expected that less and less stasis sequences exist as the sequence grows so overall same effect """
	return bonus*(length-GENOME_LEN_MIN+1)

def admin_log(text):
	"""something an admin has to take care of: console, and a line in ADMIN_LOG"""
	cprint(f"admin: {text}", 'red')
	try:
		with open(ADMIN_LOG, 'a') as f:
			f.write(f"{datetime.now().isoformat(timespec='seconds')} {text}\n")
	except OSError as e:
		cprint(f"could not write to {ADMIN_LOG}: {e}", 'red')

async def broadcast_event(text):
	"""a line in every connected player's Mythic events"""
	message = json_dumps({'type': 'mythic_event', 'text': text})
	for client in list(connected_clients):
		try:
			await client.send(message)
		except Exception as e:
			print(f"Failed to send message to a client: {e}")
			connected_clients.discard(client)

async def broadcast_halt(text):
	"""
		every connected play page slows its creature down (see 'halt' in static/script.js): walking stops, running
		becomes walking ; steps one at a time go on
	"""
	message = json_dumps({'type': 'halt', 'text': text})
	for client in list(connected_clients):
		try:
			await client.send(message)
		except Exception as e:
			print(f"Failed to send message to a client: {e}")
			connected_clients.discard(client)

GROW_SIDES = ('left', 'right')

async def grow_creature(account, creature, side):
	"""
		{"name": ..., "grow": "left" | "right"} over the websocket: one random base added, only while the creature's
		current sequence is one of its stasis sequences (recorded by step_creature) ; replies on it. Growth cannot be undone:
		the websocket refuses forced sequences of another length
	"""
	if side not in GROW_SIDES:
		cprint(f"malformed grow request: {side!r}", 'red')
		return
	if creature.id is None or not db.creature_reached_stasis(creature.id, creature.last_sequence):
		reason = 'it is not in stasis'
	elif len(creature.last_sequence) >= GENOME_LEN_MAX:
		reason = f'its genome is already {GENOME_LEN_MAX} bases long'
	else:
		reason = None
	if reason:
		await websocket.send(json_dumps({'type': 'grow_refused', 'name': creature.name, 'reason': reason}))
		return
	base = creature.grow(side)
	creature.save()
	if creature.id is not None:
		db.save_creature_growth(creature.id, creature.growth_sequence)
	cprint(f"{account['username']!r}'s creature {creature.name!r} grew: {base} added on the {side} "
		f"({len(creature.last_sequence)} bases)", 'green')
	await websocket.send(json_dumps({'type': 'creature_stats', **creature.dic, 'just_grown': side}))	# 'left' or 'right'
	await broadcast_event(f"{account['username']}'s {creature.name} grew to {len(creature.last_sequence)} bases.")


"""
	THE BESTIARY, LIVE: every creature written to (see db.creature_listeners) is sent to every open Bestiary page,
	gathered over BESTIARY_BATCH seconds: {type: 'creatures', creatures: [rows as on the page], removed: [ids]}
"""
BESTIARY_BATCH = .5
bestiary_watchers = {}	# websocket -> is_admin (when it connected)
bestiary_changes = {}	# creature id -> removed, waiting for the next batch
bestiary_flush_task = None


def on_creature_change(creature_id, removed):
	global bestiary_flush_task
	if not bestiary_watchers:
		return
	bestiary_changes[creature_id] = removed
	try:
		running = get_running_loop()
	except RuntimeError:	# outside the server (e.g. the command line)
		return
	if bestiary_flush_task is None or bestiary_flush_task.done():
		bestiary_flush_task = running.create_task(flush_bestiary())

db.creature_listeners.append(on_creature_change)


async def flush_bestiary():
	await asleep(BESTIARY_BATCH)
	changes = dict(bestiary_changes)
	bestiary_changes.clear()
	rows = db.get_creatures_by_id([i for i, removed in changes.items() if not removed])
	removed = [i for i, gone in changes.items() if gone or i not in rows]	# gone meanwhile too
	views = {}	# is_admin -> message
	for client, is_admin in list(bestiary_watchers.items()):
		if is_admin not in views:
			views[is_admin] = json_dumps({'type': 'creatures', 'removed': removed,
				'creatures': [bestiary_row(row, is_admin) for row in rows.values()]})
		try:
			await client.send(views[is_admin])
		except Exception:
			bestiary_watchers.pop(client, None)


@app.websocket('/ws/bestiary')
async def ws_bestiary():
	"""an open Bestiary page: receives creature updates (see flush_bestiary) ; sends nothing"""
	account = current_account(websocket.cookies)
	if not account:
		return
	origin = websocket.headers.get('Origin')	# see ws_play
	if origin and urlparse(origin).netloc != websocket.host:
		cprint(f"websocket refused: foreign origin {origin!r}", 'red')
		return
	client = websocket._get_current_object()
	bestiary_watchers[client] = bool(account['is_admin'])
	try:
		while True:
			await websocket.receive()	# until it closes (the server then cancels this)
	finally:
		bestiary_watchers.pop(client, None)


@app.websocket('/ws')
async def ws_play():
	# only logged-in users may connect (the websocket is refused otherwise)
	if not current_account(websocket.cookies):
		cprint(f"websocket refused: not logged in", 'red')
		return
	# browsers send the session cookie along with websockets opened by other sites' pages (cross-site websocket
	# hijacking): only accept our own pages ; clients that send no Origin are not browsers, they have no cookie to abuse
	origin = websocket.headers.get('Origin')
	if origin and urlparse(origin).netloc != websocket.host:
		cprint(f"websocket refused: foreign origin {origin!r}", 'red')
		return

	connected_clients.add(websocket._get_current_object())

	try:
		while True:
			data = await websocket.receive()

			# the session is checked on every message, so logging out elsewhere stops this connection's steps
			account = current_account(websocket.cookies)
			if not account:
				await websocket.send(json_dumps({'type': 'not_authenticated'}))
				continue

			# client sends {"name": ..., "sequence": ...} ; only the session user's own creatures can be stepped
			try:
				msg = json_loads(data)
			except ValueError:
				msg = None
			if not isinstance(msg, dict):
				cprint(f"malformed step request", 'red')
				continue
			creature = user_creature(account['id'], msg.get('name'))
			data = msg.get('sequence')
			if data is not None and not isinstance(data, str):
				cprint(f"malformed step request: sequence is a {type(data).__name__}", 'red')
				continue
			if creature is None:
				cprint(f"step refused: {account['username']!r} does not own creature {msg.get('name')!r}", 'red')
				await websocket.send(json_dumps({'type': 'not_owned', 'name': msg.get('name')}))
				continue
			if creature is False:
				await websocket.send(json_dumps({'type': 'dead', 'name': msg.get('name')}))
				continue

			# after a stasis: lengthen the genome (see grow_creature) ; not a step, not rate limited
			if (side := msg.get('grow')) is not None:
				try:
					await grow_creature(account, creature, side)
				except Exception as e:
					ref = debug_exception(e, where='grow', user=account['username'], creature=creature.name,
						creature_state=vars(creature), side=side)
					live_creatures.pop(creature.id, None)
					await websocket.send(json_dumps({'type': 'step_error', 'name': creature.name, 'ref': ref}))
				continue

			if not creature.allow_step():
				await websocket.send(json_dumps({'type': 'rate_limited', 'name': creature.name}))
				continue

			# a forced sequence has the creature's length: only growth (see grow_creature) changes it, and cannot be undone
			if data is not None and len(data) != len(creature.last_sequence):
				cprint(f"step refused: {account['username']!r} sent {len(data)} pairs for {creature.name!r}", 'red')
				await websocket.send(json_dumps({'type': 'wrong_length', 'name': creature.name, 'length': len(creature.last_sequence)}))
				continue

			# a failing step must not take the connection (and the player's other creatures) down with it
			try:
				await step_creature(account, creature, data)
			except Exception as e:
				ref = debug_exception(e, where='step', user=account['username'], creature=creature.name,
					creature_state=vars(creature), requested_sequence=data)
				# the live object may be half-stepped: reload it from its last saved state next time
				live_creatures.pop(creature.id, None)
				# no exception details client-side: only a reference to the server log
				await websocket.send(json_dumps({'type': 'step_error', 'name': creature.name, 'ref': ref}))

	except Exception as e:
		debug_exception(e, where='websocket')
	finally:
		connected_clients.discard(websocket._get_current_object())


def cli_create_admin(username):
	"""
		python serve.py create-admin USERNAME : bootstrap an admin account (password asked on the terminal) ;
		the first one gets every privilege (god mode included: only god mode accounts can grant it) and the default bases
	"""
	from getpass import getpass
	password = getpass(f"Password for {username}: ")
	if len(password) < 8 or password != getpass("Repeat password: "):
		raise SystemExit("passwords differ or are shorter than 8 characters")
	first = not db.admin_exists()
	try:
		db.create_user(username, password, max_creatures=MAX_CREATURES_LIMIT, is_admin=True, can_destroy=True, can_slaughter=True,
			is_god=first, charset=db.DEFAULT_CHARSET if first else None)
	except IntegrityError:
		raise SystemExit(f"username {username!r} is already taken")
	print(f"admin account {username!r} created in {db.DB_PATH}" + (f" (first admin: god mode, bases {db.DEFAULT_CHARSET})" if first else ""))


def port_number(value):
	"""argparse type: a TCP port"""
	try:
		port = int(value)
	except ValueError:
		port = 0
	if not 1 <= port <= 65535:
		raise argparse.ArgumentTypeError(f"{value!r} is not a port number (1-65535)")
	return port


def steps_rate(value):
	"""argparse type: steps per second, more than 0"""
	try:
		rate = float(value)
	except ValueError:
		raise argparse.ArgumentTypeError(f"not a number: {value!r}")
	if not 0 < rate <= 1000:
		raise argparse.ArgumentTypeError(f"must be more than 0 and at most 1000: {value!r}")
	return rate


def parse_args():
	parser = argparse.ArgumentParser(description="Mythosis game server",
		usage="%(prog)s [-h] [--host HOST] [-p PORT] [--steps-per-second N] [create-admin USERNAME]")
	parser.add_argument('--host', default='0.0.0.0', help="address to listen on (default: %(default)s, all interfaces)")
	parser.add_argument('-p', '--port', type=port_number, default=5000, help="port to listen on (default: %(default)s)")
	parser.add_argument('--steps-per-second', type=steps_rate, default=MAX_STEPS_PER_SECOND, metavar='N',
		help="steps a creature may take per second, server-side rate limit (default: %(default)s) ; "
			"god mode's brute force goes as fast as this allows, walk and run keep their pace")
	commands = parser.add_subparsers(dest='command', metavar='COMMAND', help="without one: run the server")
	create_admin = commands.add_parser('create-admin', help="bootstrap an admin account (password asked on the terminal)",
		description="Create an admin account ; the password is asked on the terminal.")
	create_admin.add_argument('username', metavar='USERNAME')
	return parser.parse_args()


if __name__ == '__main__':
	import argparse
	args = parse_args()
	if args.command == 'create-admin':
		cli_create_admin(args.username)
	else:
		if not SECURE_COOKIES:
			cprint("Warning: MYTHOSIS_INSECURE_COOKIES is set: session cookies are sent over plain HTTP", 'yellow')
		if not db.admin_exists():
			from sys import argv
			cprint(f"Info: no admin account yet ; create one with: python {argv[0]} create-admin USERNAME", 'yellow')
		if args.steps_per_second != MAX_STEPS_PER_SECOND:
			cprint(f"Warning: step rate limit raised from {MAX_STEPS_PER_SECOND} to {args.steps_per_second:g} per second", 'yellow')
			MAX_STEPS_PER_SECOND = args.steps_per_second	# read by Creature.allow_step() and the play page
		app.run(host=args.host, port=args.port)
