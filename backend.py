#!/usr/bin/env python
# vim: noet ts=4 number

from quart import (
	Quart,
	render_template,
	websocket,
	request,
	jsonify,
	make_response,
	redirect,
	url_for
)

from random import choice
import hashlib

STR_LEN = 42
CHAR_SET = 'ABCD'

app = Quart(__name__)

try:
	from textual_base import increment_custom_base as update_string
except ImportError:
	def update_string(previous_string):
		print(f"<<< {previous_string}")
		next_string = ''.join([choice(CHAR_SET) for _ in range(STR_LEN)])
		print(f">>> {next_string}")
		return next_string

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

	return await render_template('play.html')


@app.websocket('/ws')
async def ws_play():
	while True:
		data = await websocket.receive()
		new_string = update_string(data)
		await websocket.send(new_string)


if __name__ == '__main__':
	app.run(host='0.0.0.0', port=5000)
