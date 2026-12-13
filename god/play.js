// vim: noet ts=4 number
/*
 * god mode, play page: brute force, combination count of the editable line, sequence editor in "My Creatures".
 * Served to god mode accounts only (see god_file in serve.py), like the API it uses ; plugs into script.js as an
 * extension (see "extensions" there): loaded after it, it registers before the page is ready.
 */
(window.mythosisExtensions = window.mythosisExtensions || []).push(api => {
	const {ws, charset: CHAR_SET, logEvent} = api;

	/*
	 * combination count of the editable line (as in mitosis' chain_summary ; 1 is stasis), in the infobox.
	 * Asked once the line has stayed the same a moment (not at every step while running), and cached
	 */
	const COMBINATIONS_DELAY_MS = 300;
	const combinationsCache = new Map();	// "name|sequence" -> count (string), or an error message
	let combinationsTimer = null;
	let combinationsShown = null;	// [name, sequence] of the editable line

	function addCombinationsRow(){
		const table = api.infoTable();
		if(!table){
			return;
		}
		const row = table.insertRow();
		row.className = 'god-combinations';
		row.insertCell().innerHTML = 'Combinations <small>(editable line)</small>';
		row.insertCell().id = 'godCombinations';
		showCombinations();
	}

	function showCombinations(){
		const cell = document.getElementById('godCombinations');
		if(!cell || !combinationsShown){
			return;
		}
		const [name, sequence] = combinationsShown;
		const count = api.activeCreature()?.name === name ? combinationsCache.get(`${name}|${sequence}`) : undefined;
		cell.textContent = count ?? '…';
		cell.classList.toggle('stasis', count === '1');
		cell.title = count === '1' ? 'stasis: a single possible chain' : '';
	}

	function requestCombinations(name, sequence){
		combinationsShown = [name, sequence];
		showCombinations();
		clearTimeout(combinationsTimer);
		if(combinationsCache.has(`${name}|${sequence}`)){
			return;
		}
		combinationsTimer = setTimeout(async () => {
			let count;
			try {
				const resp = await fetch('/api/god/creatures/combinations', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ name, sequence }),
				});
				const result = await resp.json().catch(() => ({}));
				count = resp.ok ? result.count : `n/a (${result.error || resp.status})`;
			} catch {
				return;	// offline: asked again next time the line changes
			}
			combinationsCache.set(`${name}|${sequence}`, count);
			showCombinations();
		}, COMBINATIONS_DELAY_MS);
	}

	// the editable line changed (see emitSequence in script.js) ; the living only (see api_god_combinations)
	document.addEventListener('mythosis:sequence', e => {
		if(!e.detail.dead){
			requestCombinations(e.detail.name, e.detail.sequence);
		}
	});

	/*
	 * brute force: look for the stasis by trying every sequence in turn.
	 * Each try sends the next sequence: the server applies it (a forced mutation), then takes a step from it,
	 * in the same request ; the sequence the step results in is ignored: the next try increments the forced one, not the result.
	 * The sequence counts as a number in base 4 (bases in role order A < C < G < T), last base the least
	 * significant, starting from the editable line. Stops on stasis, death, error, or once every sequence was tried.
	 * The server answers each message before the next is sent, paced to stay under its rate limit.
	 */
	const bruteBtn = document.getElementById('bruteBtn');	// see play.html
	const BRUTE_PACE_MS = 1000 / api.stepsPerSecond * 1.05;	// just under the server's rate limit
	const BRUTE_TITLE = bruteBtn?.title;
	let brute = null;	// in progress

	function setBruteTitle(title){	// the title comes back from dataset.title after every step (see infoRendered)
		bruteBtn.title = bruteBtn.dataset.title = title;
	}
	if(bruteBtn){
		setBruteTitle(BRUTE_TITLE);
		bruteBtn.onclick = () => brute ? stopBrute() : startBrute();
	}

	// next sequence in base-4 order ; null after the last one (all T's)
	function incrementSequence(seq){
		const roles = Array.from(seq, c => CHAR_SET.indexOf(c));
		let i = roles.length - 1;
		while(i >= 0 && roles[i] === CHAR_SET.length - 1){
			roles[i--] = 0;
		}
		if(i < 0){
			return null;
		}
		roles[i]++;
		return roles.map(r => CHAR_SET[r]).join('');
	}

	function startBrute(){
		const start = api.editableSequence();
		const creature = api.activeCreature();
		if(!start || !creature || creature.dead || ws.readyState !== WebSocket.OPEN){
			return;
		}
		if(Array.from(start).some(c => !CHAR_SET.includes(c))){
			logEvent(`Brute force: the sequence has bases outside ${CHAR_SET.join('')}.`, 'death');
			return;
		}
		api.stopWalkRun();
		const first = incrementSequence(start);
		if(first === null){
			logEvent('Brute force: nothing after this sequence (it is the last one).');
			return;
		}
		brute = {name: creature.name, start, candidate: first, tries: 0, lastSend: 0, timer: null};
		bruteBtn.classList.add('active');
		logEvent(`Brute force of ${brute.name} started after ${start}.`);
		bruteSend();
	}

	// returns whether it was running
	function stopBrute(reason=null){
		if(!brute){
			return false;
		}
		clearTimeout(brute.timer);
		if(reason){
			logEvent(`Brute force of ${brute.name}: ${reason} (${brute.tries} tried).`);
		}
		brute = null;
		if(bruteBtn){
			bruteBtn.classList.remove('active');
			bruteBtn.textContent = 'Brute force';
			setBruteTitle(BRUTE_TITLE);
		}
		return true;
	}

	// the candidate, as a forced mutation followed by a step (see step_creature in serve.py)
	function bruteSend(){
		const b = brute;
		clearTimeout(b.timer);
		b.timer = setTimeout(() => {
			if(brute !== b){
				return;
			}
			if(ws.readyState !== WebSocket.OPEN){
				stopBrute('connection lost');
				return;
			}
			b.lastSend = Date.now();
			ws.send(JSON.stringify({name: b.name, sequence: b.candidate}));
		}, Math.max(0, BRUTE_PACE_MS - (Date.now() - b.lastSend)));
	}

	// a reply about the creature being brute-forced ; returns how to show a creature_stats reply in the matrix:
	// the sequence sent in the "edited" colour (sentLine), then the step's result coloured against it
	function bruteReply(data){
		const b = brute;
		if(data.type === 'creature_stats'){
			const display = {sentLine: b.candidate, line: data.current_sequence, reference: b.candidate};
			b.tries++;
			bruteBtn.textContent = `Brute force (${b.tries})`;
			const next = incrementSequence(b.candidate);
			if(next === null){
				stopBrute('every sequence was tried, no stasis');
				return display;
			}
			b.candidate = next;
			setBruteTitle(`Next: ${next} ; click to stop`);
			bruteSend();
			return display;
		} else if(data.type === 'rate_limited'){
			bruteSend();	// the same message again, later
		} else if(data.type === 'stasis'){
			b.tries++;
			stopBrute(`stasis reached with ${b.candidate}`);
		} else if(['creature_died', 'dead', 'step_error', 'not_owned', 'wrong_length', 'insufficient_score'].includes(data.type)){
			stopBrute(`stopped (${data.type.replace('_', ' ')}) at ${b.candidate}`);
		}
		return null;
	}

	/*
	 * "My Creatures": replace a creature's current sequence (no step, no mutation counted), to help diagnose the engine
	 */
	function addSequenceEditor(div, creature){
		const form = document.createElement('div');
		form.className = 'god-sequence';
		form.onclick = e => e.stopPropagation();	// don't load the creature
		const input = document.createElement('input');
		input.type = 'text';
		input.value = creature.current_sequence;
		input.spellcheck = false;
		input.title = `Current sequence, in the bases ${CHAR_SET.join('')}`;
		const btn = document.createElement('button');
		btn.textContent = 'Set sequence';
		btn.title = 'Replace the current sequence (no step, no mutation counted)';
		const error = document.createElement('span');
		error.className = 'form-error';

		btn.onclick = async () => {
			error.textContent = '';
			const resp = await fetch('/api/god/creatures/sequence', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ name: creature.name, sequence: input.value.trim() }),
			});
			const result = await resp.json().catch(() => ({}));
			if(!resp.ok){
				error.textContent = result.error || `failed (${resp.status})`;
				return;
			}
			Object.assign(creature, result.creature);
			input.value = creature.current_sequence;
			logEvent(`${creature.name}: sequence set to ${creature.current_sequence} (god mode).`);
			const active = api.activeCreature();
			if(active && active.name === creature.name){
				api.stopAuto();
				Object.assign(active, result.creature);
				api.addNewLine(result.creature.current_sequence);
				api.renderCreatureInfo();
			}
		};

		form.append(input, ' ', btn, ' ', error);
		div.querySelector('.creature-details').appendChild(form);
	}

	// hooks called by script.js
	return {
		infoRendered(creature){
			const dead = !!creature?.dead;
			if(creature && !dead){
				addCombinationsRow();
			}
			if(bruteBtn){	// like the other step buttons
				bruteBtn.disabled = dead || !creature;
				bruteBtn.title = dead ? `${creature.name} is deceased` : (bruteBtn.dataset.title ?? '');
			}
		},
		interrupt: () => stopBrute(),
		message: data => brute && data.name === brute.name ? bruteReply(data) : null,
		listEntry: addSequenceEditor,
		creatureLoading(creature){
			if(brute && brute.name !== creature.name){
				stopBrute('another creature was loaded');
			}
		},
	};
});
