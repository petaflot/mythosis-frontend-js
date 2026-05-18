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
CHAR_SET = ['ｦ','ｧ','ｨ','ｩ']	# TODO per-creature charset!

app = Quart(__name__)
app.secret_key = "something-random-and-long"
#app.secret_key = os.environ["SECRET_KEY"]	# better!

try:
	from textual_base import increment_custom_base as update_string
except ImportError:
	def update_string(previous_string, symbols):
		return ''.join([choice(symbols) for _ in range(STR_LEN)])


def current_user():
	username = session.get("email")

	USERS = {
		"x": {
			"username": "x",
			"password_hash": "...",
			"user_proj": [],
			"creatures": [
				{
					"name": "Alpha",
					"birthdate": "2026-05-18",
					"birthplace": "Lozâne",
					#'birth_sequence': ''.join([choice(CHAR_SET) for _ in range(STR_LEN)]),
					#'current_sequence': ''.join([choice(CHAR_SET) for _ in range(STR_LEN)]),
					"birth_sequence": STR_LEN*CHAR_SET[0],
					"current_sequence": STR_LEN*CHAR_SET[0],
					"creature_proj": [],
					"steps": 10,
				},
			],
		}
	}

	if not username:
		cprint(f"no user data for {username}!",'red')
		return None
	cprint(f"got user data for {username}!",'green')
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

	response = await make_response("""You have been logged out ; cookies have been deleted

<a href="/">Home</a>""")

	response.delete_cookie("session_token")
	response.delete_cookie("extra_data")

	return response


@app.route('/play')
async def play_autogol():
	if not is_logged_in():
		return redirect(url_for('login_pre'))

	user = current_user()
	has_creatures = bool(user.get("creatures"))

	return await render_template(
		'play.html',
		has_creatures=has_creatures,
	)

@app.route("/api/creatures")
async def api_creatures():
	user = current_user()

	if not user:
		return jsonify({"error": "not authenticated"}), 401

	return jsonify(user.get("creatures", []))

@app.route("/api/creatures/create", methods=["POST"])
async def api_creatures_create():
	user = current_user()

	if not user:
		return jsonify({"error": "not authenticated"}), 401

	data = await request.get_json()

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

	pprint(user["creatures"])

	# save users here

	return jsonify({
		"status": "ok",
		"creature": creature,
	})

@app.websocket('/ws')
async def ws_play():
	while True:
		data = await websocket.receive()
		#print(data)
		new_string = update_string(data, symbols=CHAR_SET)
		await websocket.send(new_string)


if __name__ == '__main__':
	app.run(host='0.0.0.0', port=5000)
