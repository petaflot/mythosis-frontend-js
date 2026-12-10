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
	url_for
)

from random import choice
from time import monotonic
import hashlib
from copy import copy

from termcolor import cprint, colored
from prettyprinter import pprint

DEFAULT_RESOURCE_COUNT = 7
MAX_STEPS_PER_SECOND = 4	# server-side cap ; matches the client's "Run" speed (250ms)
STEP_BURST = 2			# steps allowed back-to-back, absorbs network jitter
STR_LEN = 42
CHAR_SET = 'ACGT'	# TODO per-creature charset!

app = Quart(__name__)
from os import environ
app.secret_key = environ.get("MYTHOSIS_GAME_SECRET_KEY", ''.join([choice(CHAR_SET) for _ in range(STR_LEN)]))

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

try:
	from mitosis import Sequence
except ImportError:
	cprint("Info: using dummy Sequence", 'yellow')
	class Sequence:
		def __init__(self, birth_sequence, sleep_sequence=None, symbols=CHAR_SET, environment=local_environment):
			self.birth_sequence = birth_sequence
			self.symbols = symbols
			self.active_sequence = self.step() if sleep_sequence is None else sleep_sequence
			self.environment = local_environment

		def step(self, force=None):
			# like mitosis.Sequence: a player-edited sequence raises ForcedMutation instead of stepping
			if force is not None and force != self.active_sequence:
				force_count = sum(a != b for a, b in zip(self.active_sequence, force)) + abs(len(force) - len(self.active_sequence))
				if force_count:
					raise ForcedMutation(force_count)
			self.active_sequence =''.join([choice(self.symbols) for _ in range(len(self.birth_sequence))])
			return self.active_sequence

finally:
	class Creature(Sequence):
		def __init__(self, name, birthdate, birthplace, genome_len=STR_LEN, symbols=CHAR_SET, environment=local_environment):
			self.name = name
			self.birthdate = birthdate
			self.birthplace = birthplace
			#self.symbols = symbols

			super().__init__(
					birth_sequence = ''.join([choice(symbols) for _ in range(genome_len)]),
					symbols=symbols, environment=local_environment,
				)
			# counters start after birth (the dummy Sequence calls step() from its __init__)
			self.steps = 0		# actual steps taken since birth
			self.mutations = 0	# pairs changed by those steps
			self.forced_mutations = 0	# pairs changed on the player's request
			self._step_tokens = STEP_BURST	# rate limiting (token bucket)
			self._step_refill = monotonic()

		def allow_step(self):
			"""rate limit, independent of what the client claims its walk/run speed is"""
			now = monotonic()
			self._step_tokens = min(STEP_BURST, self._step_tokens + (now - self._step_refill) * MAX_STEPS_PER_SECOND)
			self._step_refill = now
			if self._step_tokens < 1:
				return False
			self._step_tokens -= 1
			return True

		def step(self, *args, **kwargs):
			before = getattr(self, 'active_sequence', '')	# dummy Sequence steps before it is set
			res = super().step(*args, **kwargs)	# raises (and is not counted) when no step took place
			after = self.active_sequence
			self.steps = getattr(self, 'steps', 0) + 1
			self.mutations = getattr(self, 'mutations', 0) + sum(a != b for a, b in zip(before, after)) + abs(len(after) - len(before))
			return res

		def __str__(self):
			return self.name

		def __repr__(self):
			return f"<Creature:{self.name} ({self.birth_sequence})>"

		@property
		def dic(self):
			try:
				return {
					"name": self.name,
					"birthdate": self.birthdate,
					"birthplace": self.birthplace,
					"birth_sequence": self.birth_sequence,
					"current_sequence": self.active_sequence,
					"creature_proj": [],
					"chromosomes": 1,	# TODO multi-chromosomal entities
					"steps": self.steps,
					"mutations": self.mutations,
					"forced_mutations": self.forced_mutations,
				}
			except ValueError:
				pass # TODO exception handling can be removed once FHR83KXZ is cleared


# TODO it should not be possible for two creatures to have both the same name and birth params
ALPHA = Creature( name = 'Alpha',			birthdate = "2026-05-18", genome_len = 42, birthplace = "Lozâne"	)
BETA = Creature( name = 'Beta',				birthdate = "2026-12-10", genome_len = 12, birthplace = "Aigle VD"	)
GAMMA = Creature( name = 'Gamma',			birthdate = "2026-12-10", genome_len = 15, birthplace = "Zurich"	)
DELTA = Creature( name = 'Delta',			birthdate = "2026-12-10", genome_len = 24, birthplace = "La Chaux-de-Fonds"	)
# user store ; "creatures" holds the live Creature objects (current_user() hands out their .dic)
USERS = {
	"bob": {
		"username": "bob",
		"password_hash": "...",
		"creatures": [ALPHA, BETA, GAMMA, DELTA],
		"user_proj": [],
	}
}

def user_record():
	"""raw user entry (with Creature objects) for the session's user, or None"""
	return USERS.get(session.get("email"))

def user_creature(name):
	"""one of the session user's own creatures, by name ; None if the user doesn't own it"""
	user = user_record()
	if not user:
		return None
	return next((c for c in user['creatures'] if c.name == name), None)

def current_user(start=False):
	username = session.get("email")
	user = user_record()

	if not user:
		cprint(f"no user data for {username}!",'red')
		return None

	if start is True:
		cprint(f"{username} joined the game!",'green')

	user = {**user, 'creatures': [c.dic for c in user['creatures']]}
	if user['creatures']:
		session['activeCreature'] = user['creatures'][0]
		print(f"current_user({username}) {session['activeCreature']=}")
	return user

# obvious ChatGPT NOTE current session storage is in-memory only ; restarting the server logs everyone out ; sessions won't work across multiple workers/processes
valid_sessions = set()
# for broadcast messages
connected_clients = set()


try:
	from meta_login import login_validator
except ImportError:
	def login_validator(login, password):
		from uuid import uuid4
		return uuid4()

		if login == 'bob' and password == 'sponge':
			print(f"login successful for {login=}")
			return uuid4()
		else:
			print(f"login failed with {login=} {password=}")
			return None


def is_logged_in():
	session_token = request.cookies.get("session_token")
	return session_token in valid_sessions


"""
	BROADCAST-RELATED FUNCTIONS AND ROUTES
"""
from asyncio import sleep as asleep, create_task, CancelledError
from json import dumps as json_dumps, loads as json_loads
async def broadcast():
	dead = set()

	while True:
		message = json_dumps( local_environment.stats() )

		for client in connected_clients:
			try:
				await client.send(message)
			except Exception as e:
				print(f"Failed to send message to a client: {e}")
				deat.add(client)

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
@app.route('/')
async def index():
	if is_logged_in():
		return redirect(url_for('play_autogol'))

	return await render_template('index.html')


@app.route('/login', methods=['GET'])
async def login_pre():
	print("login_pre()")

	if is_logged_in():
		return redirect(url_for('play_autogol'))

	return await render_template('login.html')


@app.route('/login', methods=['POST'])
async def login_post():
	print("login_post()")

	form = await request.form

	email = form.get('email')
	password = form.get('password')
	remember = form.get('remember') == 'on'

	session_uuid = login_validator(email, password)

	if session_uuid:
		session["email"] = email
		# Create session token
		session_token = hashlib.sha256(
			str(session_uuid).encode()
		).hexdigest()
		
		# Save valid session
		valid_sessions.add(session_token)

		response = await make_response(
			jsonify({"success": True})
		)

		response.set_cookie(
			"session_token",
			session_token,
			httponly=True,
			max_age=30 * 24 * 60 * 60 if remember else None
		)

		# TODO cleanup this crap
		response.set_cookie(
			"extra_data", "hello",	# this is one key-value pair
			max_age=30 * 24 * 60 * 60 if remember else None
		)

		return response

	return jsonify({
		"success": False,
		"error": "Invalid email or password"
	}), 401


@app.route('/logout')
async def logout():
	session_token = request.cookies.get("session_token")

	if session_token in valid_sessions:
		valid_sessions.remove(session_token)

	# TODO render template instead of make_response (or wait a second or two and get make_response redirect to home)
	# response = await render_template('logout.html')

	response = await make_response("""<p>You have been logged out ; cookies have been deleted</p>

<a href="/">Home</a> <a href="/play">Play</a>""")

	response.delete_cookie("session_token")
	response.delete_cookie("extra_data")

	return response


@app.route('/play')
async def play_autogol():
	if not is_logged_in():
		return redirect(url_for('login_pre'))

	user = current_user(True)

	return await render_template(
		'play.html',
		has_creatures=bool(user.get("creatures")),
	)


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
	API ROUTES
"""
@app.route("/api/user")
async def api_user_stats():
	"""show statistics about a user"""
	# TODO show user stats

@app.route("/api/bucket")
async def api_bucket_fill():
	user = current_user()

	if not user:
		return jsonify({"error": "not authenticated"}), 403
	# TODO ensure transaction for user is processed!
	# TODO log total count in a safe place (in case of crash)

	data = await request.get_json()
	try:
		local_environment.bucket_fill( user, data['what'], data['count'] )
	except KeyError:
		return jsonify({"error": "invalid request"}), 401
	

@app.route("/api/creatures")
async def api_creatures():
	user = current_user()

	if not user:
		return jsonify({"error": "not authenticated"}), 403

	return jsonify( user.get("creatures", []) )


@app.route("/api/creatures/create", methods=["POST"])
async def api_creatures_create():
	user = current_user()

	if not user:
		return jsonify({"error": "not authenticated"}), 403

	data = await request.get_json()

	raise NotImplementedError
	creature = {
		"name": data.get("name", "").strip(),
		"birthdate": data.get("birthdate", ""),
		"birthplace": data.get("birthplace", ""),
		"steps": 0,
		"creature_proj": [],
	}

	if not creature["name"]:
		# TODO random name?.. same for birthdate, birthplace... definitely random for the guest mode!
		return jsonify({"error": "missing name"}), 400

	#creature["birth_sequence"] = ''.join([choice(CHAR_SET) for _ in range(STR_LEN)])
	creature["birth_sequence"] = STR_LEN*CHAR_SET[0]
	creature["current_sequence"] = copy(creature["birth_sequence"])

	user.setdefault("creatures", []).append(creature)

	#print(user["creatures"])

	# save users here

	return jsonify({
		"status": "ok",
		"creature": creature,
	})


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

@app.websocket('/ws')
async def ws_play():
	# only logged-in users with a user record may connect (the websocket is refused otherwise)
	if websocket.cookies.get("session_token") not in valid_sessions or not user_record():
		cprint(f"websocket refused: not logged in", 'red')
		return

	connected_clients.add(websocket._get_current_object())

	try:
		while True:
			data = await websocket.receive()

			# client sends {"name": ..., "sequence": ...} ; only the session user's own creatures can be stepped
			try:
				msg = json_loads(data)
			except ValueError:
				msg = None
			if not isinstance(msg, dict):
				cprint(f"malformed step request", 'red')
				continue
			creature = user_creature(msg.get('name'))
			data = msg.get('sequence')
			if creature is None:
				cprint(f"step refused: {session.get('email')!r} does not own creature {msg.get('name')!r}", 'red')
				await websocket.send(json_dumps({'type': 'not_owned', 'name': msg.get('name')}))
				continue

			if not creature.allow_step():
				await websocket.send(json_dumps({'type': 'rate_limited', 'name': creature.name}))
				continue

			try:
				try:
					creature.step(data)

				except ForcedMutation as e:
					creature.forced_mutations += e.count
					session_token = websocket.cookies.get('session_token')	# already checked against valid_sessions on connect
					cprint(f"User with {session_token=} requested and got {e.count} custom mutations!", 'magenta')	# TODO

			except MutationImpossible as e:
				await websocket.send(e.human_readable())
				# TODO actually kill creature (and release resources?) ref: FHR83KXZ
			except ValueError:
				pass # TODO exception handling can be removed once FHR83KXZ is cleared
			except StasisAchieved as e:
				# TODO add support for this condition in JS!
				await websocket.send(e.human_readable())
			else:
				await websocket.send(json_dumps({'type': 'creature_stats', **creature.dic}))

	except Exception as e:
		print(f"Connection closed: {e}")
	finally:
		connected_clients.remove(websocket._get_current_object())


if __name__ == '__main__':
	app.run(host='0.0.0.0', port=5000)
