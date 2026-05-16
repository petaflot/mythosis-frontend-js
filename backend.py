#!/usr/bin/env python
# vim: noet ts=4 number
from quart import Quart, render_template, websocket, request, jsonify, make_response, redirect, url_for
from random import choice

STR_LEN = 42
CHAR_SET = ['A', 'B', 'C', 'D']

app = Quart(__name__)

try:
	from textual_base import increment_custom_base as update_string
except ImportError:
	def update_string(previous_string):
		print(f"<<< {previous_string}")
		next_string = ''.join([choice(CHAR_SET) for _ in range(STR_LEN)])
		print(f">>> {next_string}")
		return next_string

def login_validator(login, password):
	from uuid import uuid4
	if login == 'bob' and password == 'sponge':
		print(f"login successful for {login=}")
		return uuid4()
	else:
		print(f"login failed with {login=} {password=}")
		return None


@app.route('/', methods=['GET'])
async def login():
	return await render_template('login.html')

@app.route('/login', methods=['GET'])
async def login_pre():
	print("login_pre()")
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
		# Create a simple hash (server-side "encrypted" session token)
		session_token = hashlib.sha256(str(session_uuid).encode()).hexdigest()
		response = make_response(jsonify({"success": True}))

		# Store session hash in cookie
		response.set_cookie("session_token", session_token, httponly=True, max_age=30*24*60*60 if remember else None)
		# Store extra data
		response.set_cookie("extra_data", "hello", max_age=30*24*60*60 if remember else None)
		return response
	else:
		return jsonify({"success": False, "error": "Invalid email or password"}), 401

@app.route('/logout')
async def logout():
	response = make_response("Logged out")
	response.delete_cookie("session_token")
	response.delete_cookie("extra_data")
	return response


@app.websocket('/ws')
async def ws_play():
	while True:
		data = await websocket.receive()
		new_string = update_string(data)
		await websocket.send(new_string)

if __name__ == '__main__':
	app.run(host='0.0.0.0', port=5000)
