#!/usr/bin/env python
# vim: noet ts=4 number
from quart import Quart, render_template, websocket
from random import choice

STR_LEN = 42
CHAR_SET = ['A', 'B', 'C', 'D']

app = Quart(__name__)

def update_string(previous_string):
    print(f"<<< {previous_string}")
    next_string = ''.join([choice(CHAR_SET) for _ in range(STR_LEN)])
    print(f">>> {next_string}")
    return next_string

@app.route('/')
async def index():
    return await render_template('index.html')

@app.websocket('/ws')
async def ws_play():
    while True:
        data = await websocket.receive()
        new_string = update_string(data)
        await websocket.send(new_string)

if __name__ == '__main__':
    app.run(host='0.0.0.0', port=5000)
