// vim: noet ts=4 number

document.addEventListener("DOMContentLoaded", async () => {

	let activeCreature = null;
	let lastRes = "";
	let autoIntervalMs = null;
	let resumeAfterGrowth = null;	// walk/run interval stopped by a stasis, resumed after the growth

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
	const growDialog = document.getElementById('growDialog');
	const semataryList = document.getElementById('semataryList');
	const semataryTitle = document.getElementById('semataryTitle');
	const closeSemataryBtn = document.getElementById('closeSemataryBtn');
	const eventsBody = document.querySelector('#sidebar_3 .infobox-body');

	let intervalId = null;
	let brute = null;	// brute force in progress (god mode), see startBrute()
	const nextBtn = document.getElementById('nextBtn');
	const toggleWalk = document.getElementById('walkBtn');
	const toggleRun = document.getElementById('runBtn');
	const bruteBtn = document.getElementById('bruteBtn');	// god mode only (see play.html)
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
		if(IS_GOD && activeCreature && !dead){
			addCombinationsRow();
		}

		// a deceased creature can be looked at (matrix, visualization) but not stepped nor edited
		document.body.classList.toggle('creature-dead', dead);
		creatureNameLabel.textContent = activeCreature ? activeCreature.name : 'No creature loaded';	// deceased: see the health bar
		[nextBtn, toggleWalk, toggleRun, bruteBtn].filter(Boolean).forEach(btn => {
			btn.disabled = dead || !activeCreature;
			btn.title = dead ? `${activeCreature.name} is deceased` : (btn.dataset.title ?? '');
		});
		if(dead){
			stopAuto();
			charPopup.style.display = 'none';
		}
	}

	/*
	 * god mode: combination count of the editable line (as in mitosis' chain_summary ; 1 is stasis), in the infobox.
	 * Asked once the line has stayed the same a moment (not at every step while running), and cached
	 */
	const COMBINATIONS_DELAY_MS = 300;
	const combinationsCache = new Map();	// "name|sequence" -> count (string), or an error message
	let combinationsTimer = null;
	let combinationsShown = null;	// [name, sequence] of the editable line

	function addCombinationsRow(){
		const table = creatureInfoBody.querySelector('table.infobox');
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
		const count = activeCreature?.name === name ? combinationsCache.get(`${name}|${sequence}`) : undefined;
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

	function stopAuto(){
		autoIntervalMs = null;
		clearInterval(intervalId);
		intervalId = null;
		toggleWalk.classList.remove('active');
		toggleRun.classList.remove('active');
		stopBrute();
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

		// brute force: what to show instead of the plain reply (see bruteReply)
		const display = brute && data.name === brute.name ? bruteReply(data) : null;

		if(data.type === 'stasis'){
			// bonus (see db.record_stasis): only the first finder of a stasis sequence earns credits
			const found = data.new_stasis === undefined ? ''
				: !data.new_stasis ? ' Already found: no bonus.'
				: ` A stasis never found before: +${data.bonus} credits (${data.credits} in all).`;
			logEvent(`${data.name}: ${data.message}${found}`);
			if(activeCreature && data.name === activeCreature.name){
				if(autoIntervalMs !== null){	// walking or running: resumed once it has grown (see creature_stats)
					resumeAfterGrowth = autoIntervalMs;
				}
				stopAuto();	// walk, run and brute force
				if(data.creature){	// the sequence the engine settled on, as a stasis line
					Object.assign(activeCreature, data.creature);
					addNewLine(data.creature.current_sequence, {stasis: true});
					renderCreatureInfo();
				}
				if(data.admin_required){
					resumeAfterGrowth = null;	// it will not grow
					logEvent(`${data.name} has the longest genome allowed: an admin has to step in.`, 'death');
				}
				showGrowDialog(data.name, !!data.admin_required);
			}
			return;
		}

		if(data.type === 'grow_refused'){
			logEvent(`${data.name} cannot grow: ${data.reason}.`);
			return;
		}

		if(data.type === 'mythic_event'){	// broadcast to every player (see broadcast_event in serve.py)
			logEvent(data.text, 'broadcast');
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
				const justGrown = data.just_grown;	// reply to a growth (see grow_creature in serve.py)
				delete data.just_grown;
				Object.assign(activeCreature, data);
				if(display){	// brute force: the sequence sent, then the step's result
					addNewLine(display.sentLine, {sent: true});
				}
				addNewLine(display?.line ?? data.current_sequence, display ?? {});
				renderCreatureInfo();
				if(justGrown && resumeAfterGrowth !== null){	// it was walking or running before the stasis
					const interval = resumeAfterGrowth;
					resumeAfterGrowth = null;
					(interval === intervalWalk ? toggleWalk : toggleRun).classList.add('active');
					my_setInterval(interval);
				}
			}
			return;
		}

		if(data.type === 'wrong_length'){	// e.g. a line from before a growth: growth cannot be undone
			stopAuto();
			logEvent(`${data.name}: only sequences of ${data.length} bases can be stepped (growth cannot be undone).`);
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

	// hover text of a base, as in the custom visualizations: index, and birth base (or other reference) if it changed
	function baseTitle(c, birth, i, refLabel='birth'){
		return `#${i}` + (c === birth[i] ? '' : ` (${refLabel}: ${birth[i] ?? '-'})`);
	}

	function createMatrixLine(
		line,
		editable=false,
		birth_sequence='',
		lastRes='',
		{sent=false, refLabel='birth'}={}	// sent: a sequence forced by brute force, all in the "edited" colour ;
											// refLabel: what birth_sequence is, in the hover text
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

			if ( sent ) {
				charSpan.classList.add('edited');
			} else if ( c === birth_sequence[col] && c === lastRes[col] ) {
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
			charSpan.title = sent ? `#${col} (sent)` : baseTitle(c, birth_sequence, col, refLabel);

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
				stopBrute();

				showCharPopup( event, lineDiv.children[col] );
			}
		}
		else {
		    // stop running/walking
		    autoIntervalMs = null;
		    clearInterval(intervalId);
			toggleWalk.classList.remove('active')
			toggleRun.classList.remove('active')
			stopBrute();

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
		if(IS_GOD && !activeCreature.dead){	// the living only (see api_god_combinations)
			requestCombinations(activeCreature.name, lineDiv.dataset.sequence);
		}
		document.dispatchEvent(new CustomEvent('mythosis:sequence', { detail: {
			sequence: lineDiv.dataset.sequence,
			birth_sequence: referenceSequence(),	// visualizations style mutations against it, as the matrix does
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
				charSpan.title = baseTitle(c, referenceSequence(), Array.from(charSpan.parentNode.children).indexOf(charSpan) - 2, referenceLabel());	// skip the '> ' prefix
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
	 * growth after a stasis: one random base (chosen by the server) at either end of the sequence
	 */
	// no way out but a choice (or OK, when an admin has to step in)
	function showGrowDialog(name, adminRequired=false){
		growDialog.dataset.name = name;
		growDialog.classList.toggle('admin-required', adminRequired);
		document.getElementById('growText').textContent = adminRequired
			? `${name} reached stasis with the longest genome allowed: it cannot grow any further. An admin has been told and has to step in.`
			: `${name} reached stasis and must evolve! A random base must be added at one end of its sequence.`;
		growDialog.classList.remove('hidden');
	}

	function grow(side){
		growDialog.classList.add('hidden');
		if(ws.readyState === WebSocket.OPEN){
			ws.send(JSON.stringify({name: growDialog.dataset.name, grow: side}));
		}
	}
	document.getElementById('growLeftBtn').onclick = () => grow('left');
	document.getElementById('growRightBtn').onclick = () => grow('right');
	document.getElementById('growOkBtn').onclick = () => growDialog.classList.add('hidden');

	/*
	 * matrix history
	 */
	// what bases are styled against: the first sequence of the current length (birth, or right after the last growth)
	function referenceSequence(){
		return activeCreature?.reference_sequence || activeCreature?.birth_sequence || '';
	}
	function referenceLabel(){
		return activeCreature?.grown ? 'growth' : 'birth';
	}

	// display (brute force, see bruteReply): {sent} for the sequence sent, {reference} to colour against it instead of birth ;
	// {stasis} for the sequence a stasis settled on
	function addNewLine(line, display={}){
		const reference = display.reference ?? referenceSequence();
		const lineDiv = createMatrixLine(
			line,
			true,
			reference,
			lastRes || '',
			{sent: !!display.sent, refLabel: display.reference === undefined ? referenceLabel() : 'sent'}
		);
		lineDiv.classList.toggle('stasis-line', !!display.stasis);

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
		if (brute) {
			stopBrute();
		} else if (autoIntervalMs !== null) {
			my_setInterval(null);
			toggleWalk.classList.remove('active')
			toggleRun.classList.remove('active')
		} else {
			triggerNextStep();
		}
	}

	toggleWalk.onclick = () => {
		stopBrute();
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
		stopBrute();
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
	 * brute force (god mode): look for the stasis by trying every sequence in turn.
	 * Each try sends the next sequence: the server applies it (a forced mutation), then takes a step from it,
	 * in the same request ; the sequence the step results in is ignored: the next try increments the forced one, not the result.
	 * The sequence counts as a number in base 4 (bases in role order A < C < G < T), last base the least
	 * significant, starting from the editable line. Stops on stasis, death, error, or once every sequence was tried.
	 * The server answers each message before the next is sent, paced to stay under its rate limit.
	 */
	const BRUTE_PACE_MS = 1000 / STEPS_PER_SECOND * 1.05;	// just under the server's rate limit (see play.html)
	const BRUTE_TITLE = bruteBtn?.title;
	function setBruteTitle(title){	// renderCreatureInfo() puts dataset.title back after every step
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
		const lineDiv = currentEditableLine === null ? null : matrixDiv.children[currentEditableLine];
		const start = lineDiv?.dataset.sequence;
		if(!start || !activeCreature || activeCreature.dead || ws.readyState !== WebSocket.OPEN){
			return;
		}
		if(Array.from(start).some(c => !CHAR_SET.includes(c))){
			logEvent(`Brute force: the sequence has bases outside ${CHAR_SET.join('')}.`, 'death');
			return;
		}
		my_setInterval(null);	// not with walk/run
		toggleWalk.classList.remove('active');
		toggleRun.classList.remove('active');
		const first = incrementSequence(start);
		if(first === null){
			logEvent('Brute force: nothing after this sequence (it is the last one).');
			return;
		}
		brute = {name: activeCreature.name, start, candidate: first, tries: 0, lastSend: 0, timer: null};
		bruteBtn.classList.add('active');
		logEvent(`Brute force of ${brute.name} started after ${start}.`);
		bruteSend();
	}

	function stopBrute(reason=null){
		if(!brute){
			return;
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

	// a reply about the creature being brute-forced (see ws.onmessage) ; returns how to show a creature_stats reply
	// in the matrix: the sequence sent in the "edited" colour (sentLine), then the step's result coloured against it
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
		} else if(['creature_died', 'dead', 'step_error', 'not_owned', 'wrong_length'].includes(data.type)){
			stopBrute(`stopped (${data.type.replace('_', ' ')}) at ${b.candidate}`);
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
				if(IS_GOD){
					addSequenceEditor(div, creature);
				}

				creatureList.appendChild(div);
			});
		}

		creatureListDialog.classList.remove('hidden');
		menu.classList.remove('open');
	}

	/*
	 * god mode: replace a creature's current sequence (no step, no mutation counted), to help diagnose the engine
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
		btn.title = 'God mode: replace the current sequence (no step, no mutation counted)';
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
			if(activeCreature && activeCreature.name === creature.name){
				stopAuto();
				Object.assign(activeCreature, result.creature);
				addNewLine(result.creature.current_sequence);
				renderCreatureInfo();
			}
		};

		form.append(input, ' ', btn, ' ', error);
		div.querySelector('.creature-details').appendChild(form);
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

		if(brute && brute.name !== creature.name){
			stopBrute('another creature was loaded');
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
			lastRes = creature.reference_sequence || creature.birth_sequence;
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
