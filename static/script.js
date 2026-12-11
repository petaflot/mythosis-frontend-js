// vim: noet ts=4 number

document.addEventListener("DOMContentLoaded", async () => {

	let activeCreature = null;
	let lastRes = "";
	let autoIntervalMs = null;

	const matrixDiv = document.getElementById('matrix');

	const menu = document.getElementById('menu');	// common header menu, see menu.js

	const environmentBody = document.getElementById('envBody');
	const creatureInfoTitle = document.getElementById('creatureInfoTitle');
	const creatureInfoBody = document.getElementById('creatureInfoBody');
	const customViewBox = document.getElementById('sidebar_2');

	const myCreaturesBtn = document.getElementById('myCreaturesBtn');
	const creatureListDialog = document.getElementById('creatureListDialog');
	const creatureList = document.getElementById('creatureList');
	const closeCreatureListBtn = document.getElementById('closeCreatureListBtn');
	const creatureListTitle = document.getElementById('creatureListTitle');
	const creatureDialog = document.getElementById('creatureDialog');
	const createCreatureBtn = document.getElementById('createCreatureBtn');
	const creatureName = document.getElementById('creatureName');
	const creatureNameLabel = document.getElementById('creatureNameLabel');
	const creatureBirthplaceHint = document.getElementById('creatureBirthplaceHint');
	const creatureBirthplace = document.getElementById('creatureBirthplace');
	const creatureText = document.getElementById('creatureText');
	const creatureGenomeLen = document.getElementById('creatureGenomeLen');
	const creatureError = document.getElementById('creatureError');
	const cancelCreatureBtn = document.getElementById('cancelCreatureBtn');
	const newCreatureBtn = document.getElementById('newCreatureBtn');
	const semataryBtn = document.getElementById('semataryBtn');
	const semataryDialog = document.getElementById('semataryDialog');
	const semataryList = document.getElementById('semataryList');
	const semataryTitle = document.getElementById('semataryTitle');
	const closeSemataryBtn = document.getElementById('closeSemataryBtn');
	const eventsBody = document.querySelector('#sidebar_3 .infobox-body');

	let intervalId = null;
	const nextBtn = document.getElementById('nextBtn');
	const toggleWalk = document.getElementById('walkBtn');
	const toggleRun = document.getElementById('runBtn');
	const intervalWalk = 1000;
	const intervalRun = 250;

	const charPopup = document.getElementById('charPopup');

	const CHAR_SET = Array.from(CHARSET);	// the account's bases, in the roles of A, C, G, T (see play.html)

	const minHistorySize = 32;	// lines kept even if not all visible

	/*
	 * number of history lines to keep: at least minHistorySize,
	 * more if the matrix panel is tall enough to show them
	 */
	function historySize(){
		const line = matrixDiv.firstElementChild;
		if(!line || !line.offsetHeight){
			return minHistorySize;
		}
		const visible = Math.ceil( matrixDiv.clientHeight / line.offsetHeight );
		return Math.max( minHistorySize, visible );
	}

	/*
	 * matrix font size: the default (1.28em, see matrix.css), capped so that a whole line fits the matrix width
	 */
	let matrixCharRatio = null;	// width of one monospace character / font size
	function fitMatrixFont(){
		const top = matrixDiv.firstElementChild;
		if(!top){
			return;
		}
		const cs = getComputedStyle(matrixDiv);
		if(matrixCharRatio === null){
			const probe = document.createElement('span');
			probe.style.cssText = `position:absolute; visibility:hidden; white-space:pre; font-weight:700; font-family:${cs.fontFamily}; font-size:100px`;
			probe.textContent = CHAR_SET.join('').repeat(25);
			document.body.appendChild(probe);
			matrixCharRatio = probe.getBoundingClientRect().width / 100 / 100;
			probe.remove();
		}
		const avail = matrixDiv.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
		const cols = top.dataset.sequence.length + 2;	// '> ' prefix
		const preferred = parseFloat(cs.fontSize) * 1.28;
		const fit = Math.floor( avail / (cols * matrixCharRatio) * 10 ) / 10;
		matrixDiv.style.setProperty('--matrix-font-size', Math.min(preferred, fit) + 'px');
	}
	new ResizeObserver(fitMatrixFont).observe(matrixDiv);

	let currentEditableLine = null;

	let editableLineSpanSet = new Set();

	// per-creature matrix history, kept while switching creatures: name -> {nodes, lastRes, editable}
	const matrixBuffers = new Map();

	const ws = new WebSocket(`ws://${location.host}/ws`);

	ws.onopen = () => {
		console.log("Connected to backend");
	};

	ws.onclose = (event) => {
		// TODO show a more obvious info popup
		console.log("Disconnected", event.code, event.reason);
		stopAuto();
		logEvent(`Connection to the server lost (code ${event.code}${event.reason ? ': ' + event.reason : ''}) ; reload the page.`, 'death');
	};

	function renderCreatureInfo(){
		const dead = !!activeCreature?.dead;
		if(activeCreature){
			creatureInfoTitle.innerHTML = creatureNameHtml(activeCreature);
		} else {
			creatureInfoTitle.textContent = 'No creature loaded';
		}
		creatureInfoBody.innerHTML = activeCreature ?
			`<div class="creature-card${dead ? ' dead' : ''}">${creatureIcon(activeCreature)}<div class="creature-details">${creatureInfoTable(activeCreature)}</div></div>` : '';

		// a deceased creature can be looked at (matrix, visualization) but not stepped nor edited
		document.body.classList.toggle('creature-dead', dead);
		creatureNameLabel.textContent = activeCreature ? activeCreature.name : 'No creature loaded';	// deceased: see the health bar
		[nextBtn, toggleWalk, toggleRun].forEach(btn => {
			btn.disabled = dead || !activeCreature;
			btn.title = dead ? `${activeCreature.name} is deceased` : '';
		});
		if(dead){
			stopAuto();
			charPopup.style.display = 'none';
		}
	}

	function stopAuto(){
		autoIntervalMs = null;
		clearInterval(intervalId);
		intervalId = null;
		toggleWalk.classList.remove('active');
		toggleRun.classList.remove('active');
	}

	/*
	 * "Mythic events" infobox: newest first
	 */
	function logEvent(text, cls=''){
		const p = document.createElement('p');
		p.className = `mythic-event ${cls}`;
		const t = new Date();
		p.textContent = `${t.toTimeString().slice(0, 8)} ${text}`;
		eventsBody.prepend(p);
	}

	/*
	 * collapsible infoboxes: click a title bar to fold/unfold its box (remembered per box)
	 */
	document.querySelectorAll('.infobox-title').forEach(title => {
		const box = title.closest('.infobox');
		const key = `infobox-collapsed:${box.id}`;
		box.classList.toggle('collapsed', localStorage.getItem(key) === '1');
		title.onclick = () => {
			const collapsed = box.classList.toggle('collapsed');
			localStorage.setItem(key, collapsed ? '1' : '0');
		};
	});

	setInterval(renderCreatureInfo, 60000);	// keeps the age current between steps

	ws.onmessage = (event) => {
		let data = null;
		try {
			data = JSON.parse(event.data);
		} catch {
			// plain-text exception messages (see custom_exceptions.py) ; not a sequence, so not added to the matrix
			logEvent(event.data);
			return;
		}

		if(data.type === 'creature_died'){
			logEvent(data.message || `${data.name} has died.`, 'death');
			markDead(data);
			return;
		}

		if(data.type === 'step_error'){
			// server-side failure (details in the server's console / q log) ; the creature itself is fine
			console.error("step failed on the server:", data.name, "ref", data.ref);
			stopAuto();
			logEvent(`Step of ${data.name} failed on the server (ref ${data.ref}).`, 'death');
			return;
		}

		if(data.type === 'dead'){
			markDead({name: data.name, dead: true});
			return;
		}

		if(data.type === 'creature_stats'){
			if(activeCreature && data.name === activeCreature.name){
				Object.assign(activeCreature, data);
				addNewLine(data.current_sequence);
				renderCreatureInfo();
			}
			return;
		}

		if(data.type === 'sequence_too_long'){
			console.warn(`step refused by server: sequence longer than ${data.max} pairs`, data.name);
			return;
		}

		if(data.type === 'rate_limited'){
			console.debug("step refused by server (rate limit):", data.name);
			return;
		}

		if(data.type === 'not_authenticated'){
			window.location.href = '/login';	// session expired or logged out elsewhere
			return;
		}

		if(data.type === 'not_owned'){
			console.warn("step refused by server (not your creature):", data.name);
			return;
		}

		{	// environment stats (broadcast has no 'type' field yet)
			//console.log("Environment stats:", data.resources_total, data.resource_min, data.resource_max, data.resources_mean, data.resources_stdev, data.resources_median, data.bucket_value);
			// TODO env_update: counter since last update
			environmentBody.innerHTML =
				"<table class='infobox'>"+
					//"<tr><td>Resources total</td><th>"+data.resources_total+"</th></tr>"+
					"<tr><td>Resources <small>min / max</small></td><th>"+data.resource_min+" / "+data.resource_max+"</th></tr>"+
					"<tr><td>Resources <small>avg (stdev) median</small></td><th>"+data.resources_mean+" ("+data.resources_stdev+") "+data.resources_median+"</th></tr>"+
					"<tr><td>Bucket value</td><th>"+data.bucket_value+" ₿</th></tr>"+
				"</table>"
		}

		/*
    	switch(data.type) {
    	    case "env_stats":
    	        break;
    	    //case "creature_stats":
    	    //    console.warn("Creature stats:", data.level, data.message);
    	    //    break;
    	    default:
    	        console.log("Unknown message type", data);
    	}*/
	};

	/*
	 * creature creation
	 */

	/*
	 * birthplace preset: the player's physical location, if the browser shares it ;
	 * coordinates are turned into a place name by OpenStreetMap's Nominatim
	 * (set REVERSE_GEOCODE_URL to null to keep raw coordinates and contact no third party)
	 */
	const REVERSE_GEOCODE_URL = 'https://nominatim.openstreetmap.org/reverse';
	let birthplaceLocated = false;	// ask the browser once per page

	function presetBirthplace(){
		if(birthplaceLocated || creatureBirthplace.value || !navigator.geolocation){
			return;
		}
		birthplaceLocated = true;
		creatureBirthplaceHint.textContent = '(locating…)';

		navigator.geolocation.getCurrentPosition(async (pos) => {
			const { latitude, longitude } = pos.coords;
			let place = `${latitude.toFixed(3)}, ${longitude.toFixed(3)}`;

			if(REVERSE_GEOCODE_URL){
				try {
					const params = new URLSearchParams({
						format: 'jsonv2', zoom: 10, lat: latitude, lon: longitude,
						'accept-language': navigator.language || 'en',
					});
					const resp = await fetch(`${REVERSE_GEOCODE_URL}?${params}`);
					if(resp.ok){
						const address = (await resp.json()).address || {};
						const locality = address.city || address.town || address.village || address.municipality || address.county;
						if(locality){
							place = [locality, address.country].filter(Boolean).join(', ');
						}
					}
				} catch(err) {
					console.warn("reverse geocoding failed, keeping coordinates:", err);
				}
			}

			if(!creatureBirthplace.value){	// the player may have typed something meanwhile
				creatureBirthplace.value = place.slice(0, creatureBirthplace.maxLength > 0 ? creatureBirthplace.maxLength : undefined);
			}
			creatureBirthplaceHint.textContent = '(from your location)';
		}, (err) => {
			console.info("location unavailable:", err.message);
			creatureBirthplaceHint.textContent = '';
		}, { timeout: 15000, maximumAge: 10 * 60 * 1000 });
	}

	function openCreateDialog(){
		creatureError.textContent = '';
		presetBirthplace();
		creatureListDialog.classList.add('hidden');
		creatureDialog.classList.remove('hidden');
		menu.classList.remove('open');
		creatureName.focus();
	}

	async function createCreature(){
		creatureError.textContent = '';

		const payload = {
			name: creatureName.value,
			birthplace: creatureBirthplace.value,
			genome_len: Number(creatureGenomeLen.value),
			text: creatureText.value
		};

		const resp = await fetch(
			'/api/creatures/create',
			{
				method: 'POST',
				headers: {
					'Content-Type': 'application/json'
				},
				body: JSON.stringify(payload)
			}
		);

		const result = await resp.json().catch(() => ({}));

		if(!resp.ok){
			creatureError.textContent = result.error || `creation failed (${resp.status})`;
			return;
		}

		creatureDialog.classList.add('hidden');
		creatureName.value = creatureBirthplace.value = creatureText.value = '';

		if(result.creature){
			loadCreature(result.creature);
		}
	}

	createCreatureBtn.onclick = createCreature;

	cancelCreatureBtn.onclick = () => {
		creatureDialog.classList.add('hidden');
	};

	newCreatureBtn.onclick = openCreateDialog;

	/*
	 * formatting
	 */

	// hover text of a base, as in the custom visualizations: index, and birth base if it changed
	function baseTitle(c, birth, i){
		return `#${i}` + (c === birth[i] ? '' : ` (birth: ${birth[i] ?? '-'})`);
	}

	function createMatrixLine(
		line,
		editable=false,
		birth_sequence='',
		lastRes=''
	){

		const lineDiv = document.createElement('div');

		lineDiv.className = 'matrix-line';

		/*
		 * authoritative raw backend-safe sequence
		 */
		lineDiv.dataset.sequence = line;

		if(editable){
			lineDiv.classList.add('editable-line');
		}

		const prefix = editable ? '> ' : '  ';

		/*
		 * prefix
		 */
		for(const c of prefix){
			const span = document.createElement('span');
			span.className = 'matrix-char';
			span.textContent = c;
			lineDiv.appendChild(span);
		}

		/*
		 * sequence
		 */
		for(let col = 0; col < line.length; col++){
			const c = line[col];
			const charSpan = document.createElement('span');
			charSpan.classList.add('matrix-char');

			if ( c === birth_sequence[col] && c === lastRes[col] ) {
				charSpan.classList.add('black-bold');
			} else if (c === birth_sequence[col]) {
				charSpan.classList.add('white-bold');
			} else {
				if(c === CHAR_SET[0] || c === CHAR_SET[2]){
					charSpan.classList.add('green');
				} else if(c === CHAR_SET[1] || c === CHAR_SET[3]){
					charSpan.classList.add('cyan');
				}

				if(c === CHAR_SET[0] || c === CHAR_SET[1]){
					charSpan.classList.add('bold');
				}
			}

			charSpan.textContent = c;
			charSpan.title = baseTitle(c, birth_sequence, col);

			charSpan.onclick = (e) => {
				onCharClick( e, lineDiv, col + 2 );
			};

			lineDiv.appendChild(charSpan);
		}

		return lineDiv;
	}

	/*
	 * editable rows
	 */

	function onCharClick(event, lineDiv, col){
		const rowIndex = Array.from(matrixDiv.children).indexOf(lineDiv);

		if(currentEditableLine === rowIndex){

			if(col >= 2 && !activeCreature?.dead){	// corpses cannot be edited
		    	// stop running/walking
		    	autoIntervalMs = null;
		    	clearInterval(intervalId);
				toggleWalk.classList.remove('active')
				toggleRun.classList.remove('active')

				showCharPopup( event, lineDiv.children[col] );
			}
		}
		else {
		    // stop running/walking
		    autoIntervalMs = null;
		    clearInterval(intervalId);
			toggleWalk.classList.remove('active')
			toggleRun.classList.remove('active')

			setEditableRow(rowIndex);
		}

		console.log(
			`row: ${rowIndex}, col: ${col}`
		);
	}

	function setEditableRow(rowIndex){
		const allLines = Array.from(matrixDiv.children);

		allLines.forEach((lineDiv, idx) => {
			const isEditable = idx === rowIndex;
			lineDiv.classList.toggle( 'editable-line', isEditable );
			const prefix = isEditable ? '> ' : '  ';

			lineDiv.childNodes[0].textContent = prefix[0];
			lineDiv.childNodes[1].textContent = prefix[1];

			if(isEditable){
				currentEditableLine = idx;
				editableLineSpanSet = new Set( Array.from( lineDiv.childNodes ).slice(2) );
			}
		});
		emitSequence();
	}

	/*
	 * tell listeners (custom visualization, see visualizations.js) about the editable sequence
	 */
	function emitSequence(){
		const lineDiv = currentEditableLine === null ? null : matrixDiv.children[currentEditableLine];
		if(!lineDiv || !activeCreature){
			return;
		}
		document.dispatchEvent(new CustomEvent('mythosis:sequence', { detail: {
			sequence: lineDiv.dataset.sequence,
			birth_sequence: activeCreature.birth_sequence,
			name: activeCreature.name,
			symbols: CHAR_SET.join(''),
			// matrix colour classes of each base (black-bold, white-bold, green, cyan, bold, edited), skipping the '> ' prefix
			classes: Array.from(lineDiv.children).slice(2).map(span =>
				Array.from(span.classList).filter(c => c !== 'matrix-char').join(' ')),
		}}));
	}

	/*
	 * popup editor
	 */

	function showCharPopup(event, charSpan){
		event.stopPropagation();
		charPopup.innerHTML = '';
		charPopup.style.display = 'flex';
		charPopup.style.flexDirection = 'row';
		charPopup.style.gap = '2px';
		const currentChar = charSpan.textContent;
		[...CHAR_SET].sort().forEach(c => {	// alphabetical: the role order (see db.py) is not meant to be read
			const option = document.createElement('div');
			option.className = 'char-option';
			option.textContent = c;

			if(c === currentChar){
				option.classList.add('current-char');
			}

			option.onclick = (e) => {
				e.stopPropagation();
				charSpan.textContent = c;
				charSpan.title = baseTitle(c, activeCreature?.birth_sequence || '', Array.from(charSpan.parentNode.children).indexOf(charSpan) - 2);	// skip the '> ' prefix
				charSpan.classList.add('edited');
				charPopup.style.display = 'none';
				updateEditableLineFromSpans();
			};

			charPopup.appendChild(option);
		});

		const rect = charSpan.getBoundingClientRect();

		charPopup.style.top = `${rect.bottom + window.scrollY}px`;

		charPopup.style.left = `${rect.left + window.scrollX}px`;
	}

	document.addEventListener('click', (e) => {
		if(!charPopup.contains(e.target)){
			charPopup.style.display = 'none';
		}
	});

	function updateEditableLineFromSpans(){

		if(currentEditableLine === null){
			return;
		}

		const lineDiv =
			Array.from(matrixDiv.children)
			[currentEditableLine];

		if(!lineDiv){
			return;
		}

		const spans = Array.from(lineDiv.children).slice(2);
		const seq = spans.map( span => span.textContent ).join('');

		/*
		 * authoritative raw sequence
		 */
		lineDiv.dataset.sequence = seq;

		if(activeCreature){
			activeCreature.current_sequence = seq;
		}
		emitSequence();
	}

	/*
	 * matrix history
	 */
	function addNewLine(line){
		const lineDiv = createMatrixLine(
			line,
			true,
			activeCreature?.birth_sequence || '',
			lastRes || ''
		);

		if(matrixDiv.firstChild){
			matrixDiv.insertBefore(
				lineDiv,
				matrixDiv.firstChild
			);
		}
		else {
			matrixDiv.appendChild(lineDiv);
		}
		fitMatrixFont();	// before trimming: the history size depends on the line height

		while( matrixDiv.childNodes.length > historySize() ){
			matrixDiv.removeChild( matrixDiv.lastChild );
		}

		setEditableRow(0);
		matrixDiv.scrollTop = 0;
		lastRes = line;
	}

	function triggerNextStep(){
		if(currentEditableLine === null || !activeCreature || activeCreature.dead){
			return;
		}
		// TODO clear top of history! (above edited line)
		// TODO (elsewhere) allow only a single line edit
	
		const lineDiv = Array.from(matrixDiv.children)[currentEditableLine];
	
		if(!lineDiv){
			return;
		}
	
		const seq = lineDiv.dataset.sequence;
	
		if(typeof seq !== 'string'){
			console.error( "invalid sequence:", se );
			return;
		}
	
		//console.log("sending:", seq);
		ws.send(JSON.stringify({ name: activeCreature?.name, sequence: seq }));
	}

	function my_setInterval(new_interval) {
		if (intervalId != null) {
			clearInterval(intervalId);
		}
		if(new_interval !== null) {
			if(ws.readyState !== WebSocket.OPEN){
				console.log("WS connection was lost")
				return null;
			}
			triggerNextStep();
			intervalId = setInterval(triggerNextStep, new_interval);
		}
		autoIntervalMs = new_interval
	}

	nextBtn.onclick = () => {
		if (autoIntervalMs !== null) {
			my_setInterval(null);
			toggleWalk.classList.remove('active')
			toggleRun.classList.remove('active')
		} else {
			triggerNextStep();
		}
	}

	toggleWalk.onclick = () => {
		toggleRun.classList.remove('active')
		if (autoIntervalMs === intervalWalk) {
			my_setInterval(null);
			toggleWalk.classList.remove('active')
		} else {
			my_setInterval(intervalWalk);
			toggleWalk.classList.add('active')
		}
	}

	toggleRun.onclick = () => {
		toggleWalk.classList.remove('active')
		if (autoIntervalMs === intervalRun) {
			my_setInterval(null);
			toggleWalk.classList.remove('active')
			toggleRun.classList.remove('active')
		} else {
			my_setInterval(intervalRun);
			toggleRun.classList.add('active')
		}
	}


	/*
	 * creatures list
	 */
	async function openCreatureList(){

		const resp = await fetch('/api/creatures');

		if(!resp.ok){
			console.error("failed to fetch creatures");
			return;
		}

		const creatures = await resp.json();

		creatureList.innerHTML = '';
		creatureListTitle.textContent = `My Creatures (${creatures.length})`;	// living only: the deceased are in the Pet Sematary

		const left = MAX_CREATURES - creatures.length;
		newCreatureBtn.disabled = left <= 0;
		newCreatureBtn.textContent = left > 0 ? `New creature (${left} left)` : 'Creature limit reached';

		if(creatures.length === 0){
			creatureList.innerHTML = MAX_CREATURES > 0 ?
				'<p>No creatures yet.</p>' :
				'<p>No creatures yet, and this account cannot create any: ask an administrator.</p>';
		} else {
			creatures.forEach(creature => {
				const div = creatureEntry(creature);

				div.onclick = () => {
					loadCreature(creature);
					creatureListDialog.classList.add('hidden');
				};
				if(CAN_SLAUGHTER){
					addSlaughterButton(div, creature);
				}

				creatureList.appendChild(div);
			});
		}

		creatureListDialog.classList.remove('hidden');
		menu.classList.remove('open');
	}

	function addSlaughterButton(div, creature){
		const actions = document.createElement('div');
		actions.className = 'corpse-actions';
		const btn = document.createElement('button');
		btn.textContent = 'Slaughter';
		btn.title = 'Kill this creature: it goes to the Pet Sematary';
		const error = document.createElement('span');
		error.className = 'form-error';

		btn.onclick = async (e) => {
			e.stopPropagation();	// don't load the creature
			if(!confirm(`Slaughter ${creature.name}? It will go to the Pet Sematary.`)){
				return;
			}
			error.textContent = '';
			const resp = await fetch('/api/creatures/slaughter', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ name: creature.name }),
			});
			const result = await resp.json().catch(() => ({}));
			if(!resp.ok){
				error.textContent = result.error || `failed (${resp.status})`;
				return;
			}
			logEvent(`${creature.name} was slaughtered.`, 'death');
			markDead(result.creature);	// stays loaded read-only if it is the active one
			openCreatureList();
		};

		actions.append(btn, error);
		div.querySelector('.creature-details').appendChild(actions);
	}

	myCreaturesBtn.onclick = (e) => {
		e.preventDefault();	// a link like on the other pages, but no navigation needed here
		openCreatureList();
	};

	closeCreatureListBtn.onclick = () => {
		creatureListDialog.classList.add('hidden');
	};

	/*
	 * Pet Sematary: deceased creatures, most recent death first (server order) ;
	 * loadable for analysis (read-only), destroyable if the account may
	 */
	async function openSematary(){
		const resp = await fetch('/api/creatures/sematary');
		if(!resp.ok){
			console.error("failed to fetch the sematary");
			return;
		}
		const creatures = await resp.json();

		semataryList.replaceChildren();
		semataryTitle.textContent = `Pet Sematary (${creatures.length})`;
		if(creatures.length === 0){
			semataryList.innerHTML = '<p>Nobody rests here yet.</p>';
		}
		creatures.forEach(creature => {
			const div = creatureEntry(creature);
			div.title = 'Load for analysis (read-only)';
			div.onclick = () => {
				loadCreature(creature);
				semataryDialog.classList.add('hidden');
			};
			if(CAN_DESTROY){
				addDestroyButton(div, creature);
			}
			semataryList.appendChild(div);
		});

		creatureListDialog.classList.add('hidden');
		semataryDialog.classList.remove('hidden');
		menu.classList.remove('open');
	}

	function addDestroyButton(div, creature){
		const actions = document.createElement('div');
		actions.className = 'corpse-actions';
		const btn = document.createElement('button');
		btn.textContent = 'Destroy';
		btn.title = 'Delete this creature for good: nothing is kept';
		const error = document.createElement('span');
		error.className = 'form-error';

		btn.onclick = async (e) => {
			e.stopPropagation();	// don't load the creature
			if(!confirm(`Destroy ${creature.name} for good? This cannot be undone.`)){
				return;
			}
			error.textContent = '';
			const resp = await fetch('/api/creatures/destroy', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ name: creature.name }),
			});
			const result = await resp.json().catch(() => ({}));
			if(!resp.ok){
				error.textContent = result.error || `failed (${resp.status})`;
				return;
			}
			logEvent(`${creature.name} was destroyed.`);
			matrixBuffers.delete(creature.name);
			if(activeCreature?.name === creature.name){
				unloadCreature();
			}
			openSematary();
		};

		actions.append(btn, error);
		div.querySelector('.creature-details').appendChild(actions);
	}

	semataryBtn.onclick = (e) => {
		e.preventDefault();
		openSematary();
	};

	closeSemataryBtn.onclick = () => {
		semataryDialog.classList.add('hidden');
	};

	/*
	 * the server says a creature died (or already was deceased): it stays loaded, read-only
	 */
	function markDead(data){
		// other creatures are re-fetched (with their death) whenever a list is opened
		if(activeCreature?.name !== data.name){
			return;
		}
		const { type, message, ...creature } = data;
		Object.assign(activeCreature, creature, { dead: true });
		renderCreatureInfo();
	}

	function unloadCreature(){
		stopAuto();
		activeCreature = null;
		lastRes = '';
		currentEditableLine = null;
		matrixDiv.replaceChildren();
		renderCreatureInfo();
	}

	async function loadCreature(creature){
		if ( creature === null ) {
			console.log("TODO this should not happen (all user's creatures are deceased?)");
			return;
		}

		// keep the outgoing creature's matrix history
		if(activeCreature){
			matrixBuffers.set(activeCreature.name, {
				nodes: Array.from(matrixDiv.children),
				lastRes: lastRes,
				editable: currentEditableLine,
			});
		}
		activeCreature = creature;

		// letting server know the creature name
		const resp = await fetch(
			'/api/creatures/activate',
			{
				method: 'POST',
				headers: {
					'Content-Type': 'application/json'
				},
				body: JSON.stringify( creature )
			}
		);

		creatureNameLabel.textContent = creature.name;
		renderCreatureInfo();
		matrixDiv.replaceChildren();

		const buffer = matrixBuffers.get(creature.name);
		if(buffer && buffer.nodes.length){
			matrixDiv.append(...buffer.nodes);
			fitMatrixFont();	// another creature may have another genome length
			lastRes = buffer.lastRes;
			setEditableRow(buffer.editable ?? 0);

			// server moved on since we left (e.g. a step reply arrived after switching): catch up, unless the top line has user edits
			const top = buffer.nodes[0];
			if(creature.current_sequence && top.dataset.sequence !== creature.current_sequence && !top.querySelector('.edited')){
				addNewLine( creature.current_sequence );
			}
		} else {
			lastRes = creature.birth_sequence;
			addNewLine( creature.current_sequence );
			currentEditableLine = 0;
		}

		console.log("Loaded creature:", creature.name);
	}

	/*
	 * initial load
	 */
	const resp = await fetch('/api/creatures');

	if(!resp.ok){
		return;
	}

	const creatures = await resp.json();

	renderCreatureInfo();	// step buttons disabled until a living creature is loaded

	if(location.hash === '#sematary'){
		history.replaceState(null, '', location.pathname);
		if(creatures.length === 1){
			await loadCreature(creatures[0]);
		}
		openSematary();
		return;
	}

	if(creatures.length === 0){
		if(MAX_CREATURES > 0){
			openCreateDialog();
		} else {
			openCreatureList();
		}
		return;
	}

	// "My Creatures" from another page's menu lands here as /play#creatures
	const listRequested = location.hash === '#creatures';
	if(listRequested){
		history.replaceState(null, '', location.pathname);
	}

	if(creatures.length === 1){
		await loadCreature(creatures[0]);
		if(listRequested){
			openCreatureList();
		}
	} else {
		openCreatureList();
	}
});
