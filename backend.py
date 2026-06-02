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
import hashlib
from copy import copy

from termcolor import cprint, colored
from prettyprinter import pprint

STR_LEN = 42
CHAR_SET = 'ACGT'	# TODO per-creature charset!

app = Quart(__name__)
from os import environ
app.secret_key = environ.get("MITOSIS_GAME_SECRET_KEY", ''.join([choice(CHAR_SET) for _ in range(STR_LEN)]))

try:
	from mitosis import resources_list
except ImportError:
	cprint("Info: using dummy resource list", 'yellow')
	resources_list = []
finally:
	try:
		from game_params import resource_count
	except ImportError:
		cprint("Info: using dummy resource count", 'yellow')
		resource_count = {k: 3 for k in resources_list}	# integer value is arbitrary


class Environment:
	"""shared environment of finite resources where all creatures reside"""
	def __init__(self, resources_list, resource_count):
		self.resources_list = resources_list
		self.resource_count = resource_count
		#self._locked = False

	def get_res_weights(self):
		"""get relative weights of available resources"""
		#if self._locked:
		#	return None
		#self._locked = True
		values = [v for  _, v in self.resource_count.items()]
		print(min(values), max(values), 'avg:', sum(values)/len(values))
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

local_environment = Environment(resources_list, resource_count)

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
			self.active_sequence = ''.join([choice(self.symbols) for _ in range(len(self.birth_sequence))])
	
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
					"steps": 10,
				}
			except ValueError:
				pass # TODO exception handling can be removed once FHR83KXZ is cleared


ALPHA = Creature( name = 'Alpha',			birthdate = "2026-05-18", birthplace = "Lozâne"	)

def current_user():
	username = session.get("email")

	USERS = {
		"x": {
			"username": "x",
			"password_hash": "...",
			"creatures": [
				ALPHA.dic,
			],
			"user_proj": [],
		}
	}

	if not username:
		cprint(f"no user data for {username}!",'red')
		return None
	cprint(f"got user data for {username}!",'green')
	session['activeCreature'] = USERS[username]['creatures'][0]
	#session['activeCreature'] = USERS[username]['creatures'][list(USERS[username]['creatures'].keys())[0]]
	print(f"current_user() {session['activeCreature']=}")
	return USERS.get(username)

# obvious ChatGPT NOTE current session storage is in-memory only ; restarting the server logs everyone out ; sessions won't work across multiple workers/processes
valid_sessions = set()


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
			"extra_data",
			"hello",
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

	user = current_user()

	return await render_template(
		'play.html',
		has_creatures=bool(user.get("creatures")),
	)

@app.route("/api/creatures")
async def api_creatures():
	user = current_user()

	if not user:
		return jsonify({"error": "not authenticated"}), 401

	return jsonify( user.get("creatures", []) )


@app.route("/api/creatures/create", methods=["POST"])
async def api_creatures_create():
	user = current_user()

	if not user:
		return jsonify({"error": "not authenticated"}), 401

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
		return jsonify({"error": "not authenticated"}), 401

	data = (await request.get_json()).get('name')	# NOTE cleanup JS probably required, because the nesting is not required
	creature = {
		"name": data.get("name", "").strip(),
		"birthdate": data.get("birthdate", ""),
		"birthplace": data.get("birthplace", ""),
		"steps": 0,
		"creature_proj": [],
	}
	# TODO ensure data matches one of user's creatures? or not save them at all on the server?

	return jsonify({
		"status": "ok",
		"creature": creature,	# NOTE we might want to remove that (redundant)
	})


from custom_exceptions import MutationImpossible

@app.websocket('/ws')
async def ws_play():
	while True:
		data = await websocket.receive()
		try:
			ALPHA.step(data)
		except MutationImpossible as e:
			await websocket.send(str(e))
			# TODO actually kill creature (and release resources?) ref: FHR83KXZ
		except ValueError:
			pass # TODO exception handling can be removed once FHR83KXZ is cleared
		else:
			new_string = ALPHA.active_sequence
			await websocket.send(new_string)


if __name__ == '__main__':
	app.run(host='0.0.0.0', port=5000)
