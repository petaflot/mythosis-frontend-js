// vim: noet ts=4 number

document.addEventListener("DOMContentLoaded", async () => {

	let activeCreature = null;
	let lastRes = "";
	let autoIntervalMs = null;

	const matrixDiv = document.getElementById('matrix');

	const menuBtn = document.getElementById('menuBtn');
	const menu = document.getElementById('menu');

	const environmentBox = document.getElementById('sidebar_0');
	const creatureViewBox = document.getElementById('sidebar_1');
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
	const creatureBirthdate = document.getElementById('creatureBirthdate');
	const creatureBirthplace = document.getElementById('creatureBirthplace');
	const creatureText = document.getElementById('creatureText');

	let intervalId = null;
	const nextBtn = document.getElementById('nextBtn');
	const toggleWalk = document.getElementById('walkBtn');
	const toggleRun = document.getElementById('runBtn');
	const intervalWalk = 1000;
	const intervalRun = 250;

	const charPopup = document.getElementById('charPopup');

	const CHAR_SET = ['A','C','G','T'];	// TODO per-creature bases!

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

	let currentEditableLine = null;

	let editableLineSpanSet = new Set();

	// per-creature matrix history, kept while switching creatures: name -> {nodes, lastRes, editable}
	const matrixBuffers = new Map();

	const ws = new WebSocket(`ws://${location.host}/ws`);

	ws.onopen = () => {
		console.log("Connected to backend");
	};

	ws.onclose = () => {
		// TODO show a more obvious info popup
		console.log("Disconnected");
	};

	/*
	 * creature details (shared by the infobox and the "My Creatures" list)
	 */
	function escapeHtml(v){
		return String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
	}

	function creatureAge(birthdate){
		const [by, bm, bd] = String(birthdate).split('-').map(Number);	// YYYY-MM-DD, local time
		if(!by || !bm || !bd){
			return 'n/c';
		}
		const now = new Date();
		let years = now.getFullYear() - by;
		let months = now.getMonth() + 1 - bm;
		let days = now.getDate() - bd;
		if(days < 0){
			months--;
			days += new Date(now.getFullYear(), now.getMonth(), 0).getDate();	// length of previous month
		}
		if(months < 0){
			years--;
			months += 12;
		}
		if(years < 0){
			return 'not born yet';
		}
		const weeks = Math.floor(days / 7);
		days %= 7;
		const parts = [[years, 'year'], [months, 'month'], [weeks, 'week'], [days, 'day']]
			.filter(([n]) => n > 0)
			.map(([n, unit]) => `${n} ${unit}${n > 1 ? 's' : ''}`);
		return parts.length ? parts.join(', ') : 'born today';
	}

	function creatureInfoTable(creature){
		const len = creature.current_sequence?.length ?? creature.birth_sequence?.length ?? 'n/c';
		return "<table class='infobox'>"+
				"<tr><td>Birthdate</td><td>"+escapeHtml(creature.birthdate)+"</td></tr>"+
				"<tr><td>Birthplace</td><td>"+escapeHtml(creature.birthplace)+"</td></tr>"+
				"<tr><td>Creature age</td><td>"+creatureAge(creature.birthdate)+"</td></tr>"+
				"<tr><td>Genome length</td><td>"+escapeHtml(creature.chromosomes ?? 1)+" x "+escapeHtml(len)+"</td></tr>"+
				"<tr><td>Lifetime step count</td><td>"+escapeHtml(creature.steps ?? 'n/c')+"</td></tr>"+
				"<tr><td>Total mutation count</td><td>"+escapeHtml(creature.mutations ?? 'n/c')+"</td></tr>"+
				"<tr><td>Forced mutation count</td><td>"+escapeHtml(creature.forced_mutations ?? 'n/c')+"</td></tr>"+
			"</table>";
	}

	/*
	 * identicon: 7x7 horizontally mirrored grid, seeded by the creature's birth parameters ;
	 * one hue per avatar, saturation and lightness drawn per pixel
	 */
	function seededRandom(str){
		let h = 1779033703 ^ str.length;
		for(let i = 0; i < str.length; i++){
			h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
			h = (h << 13) | (h >>> 19);
		}
		return () => {	// mulberry32
			h = (h + 0x6D2B79F5) | 0;
			let t = Math.imul(h ^ (h >>> 15), 1 | h);
			t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
			return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
		};
	}

	function creatureIcon(creature){
		const rand = seededRandom(
			[creature.name, creature.birthdate, creature.birthplace, creature.birth_sequence].join('|')
		);
		const size = 7;
		const half = Math.ceil(size / 2);	// columns drawn, the rest is mirrored
		const hue = Math.floor(rand()*360);
		let cells = '';
		for(let y = 0; y < size; y++){
			for(let x = 0; x < half; x++){
				if(rand() < 0.5){
					continue;
				}
				// mirrored pixels share their colour so the avatar stays symmetric
				const fill = `hsl(${hue}, ${35 + Math.floor(rand()*45)}%, ${35 + Math.floor(rand()*35)}%)`;
				cells += `<rect x="${x + 0.5}" y="${y + 0.5}" width="1" height="1" fill="${fill}"/>`;
				if(x < size - 1 - x){
					cells += `<rect x="${size - 1 - x + 0.5}" y="${y + 0.5}" width="1" height="1" fill="${fill}"/>`;
				}
			}
		}
		return `<svg class="creature-icon" viewBox="0 0 ${size + 1} ${size + 1}" shape-rendering="crispEdges">`+
			`<rect width="${size + 1}" height="${size + 1}" fill="#f0f0f0"/>${cells}</svg>`;
	}

	function renderCreatureInfo(){
		creatureViewBox.innerHTML = activeCreature ?
			`<div class="creature-card">${creatureIcon(activeCreature)}<div class="creature-details">${creatureInfoTable(activeCreature)}</div></div>` : '';
	}

	setInterval(renderCreatureInfo, 60000);	// keeps the age current between steps

	ws.onmessage = (event) => {
		let data = null;
		try {
			data = JSON.parse(event.data);
		} catch {
			// TODO process Exception messages (see custom_exceptions.py)
			addNewLine(event.data);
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

		if(data.type === 'rate_limited'){
			console.debug("step refused by server (rate limit):", data.name);
			return;
		}

		if(data.type === 'not_owned'){
			console.warn("step refused by server (not your creature):", data.name);
			return;
		}

		{	// environment stats (broadcast has no 'type' field yet)
			//console.log("Environment stats:", data.resources_total, data.resource_min, data.resource_max, data.resources_mean, data.resources_stdev, data.resources_median, data.bucket_value);
			environmentBox.innerHTML = "<div>"+
					"<h1 class='infobox'>Environment statistics</h1>"+
					"<div id='env_update'>HH:MM:SS</div>"+ // TODO counter since last update
				"</div>"+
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
	 * menu
	 */

	menuBtn.onclick = (e) => {
		e.stopPropagation();
		menu.classList.toggle('open');
	};

	document.addEventListener('click', (e) => {
		if(!menu.contains(e.target)){
			menu.classList.remove('open');
		}
	});

	/*
	 * creature creation
	 */

	async function createCreature(){

		const payload = {
			name: creatureName.value,
			birthdate: creatureBirthdate.value,
			birthplace: creatureBirthplace.value,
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

		if(resp.ok){
			creatureDialog.classList.add('hidden');

			const creature = await resp.json();

			if(creature.creature){
				loadCreature(creature.creature);
			}
		}
	}

	createCreatureBtn.onclick = createCreature;

	/*
	 * formatting
	 */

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

			if(col >= 2){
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
		CHAR_SET.forEach(c => {
			const option = document.createElement('div');
			option.className = 'char-option';
			option.textContent = c;

			if(c === currentChar){
				option.classList.add('current-char');
			}

			option.onclick = (e) => {
				e.stopPropagation();
				charSpan.textContent = c;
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

		while( matrixDiv.childNodes.length > historySize() ){
			matrixDiv.removeChild( matrixDiv.lastChild );
		}

		setEditableRow(0);
		matrixDiv.scrollTop = 0;
		lastRes = line;
	}

	function triggerNextStep(){
		if(currentEditableLine === null){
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
		creatureListTitle.textContent = `My Creatures (${creatures.length})`;

		if(creatures.length === 0){
			creatureList.innerHTML = '<p>No creatures yet.</p>';
		} else {
			creatures.forEach(creature => {
				const div =	document.createElement('div');
				div.className = 'creature-entry';
				div.innerHTML = creatureIcon(creature) +
					`<div class="creature-details"><h3>${escapeHtml(creature.name)}</h3>` +
					creatureInfoTable(creature) + `</div>`;

				div.onclick = () => {
					loadCreature(creature);
					creatureListDialog.classList.add('hidden');
				};

				creatureList.appendChild(div);
			});
		}

		creatureListDialog.classList.remove('hidden');
		menu.classList.remove('open');
	}

	myCreaturesBtn.onclick = openCreatureList;

	closeCreatureListBtn.onclick = () => {
		creatureListDialog.classList.add('hidden');
	};

	async function loadCreature(creature){
		if ( creature === null ) {
			console.log("TODO this should not happen (all user's creatures are dead?)");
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

	if(creatures.length === 0){
		creatureDialog.classList.remove('hidden');
		return;
	}

	if(creatures.length === 1){
		loadCreature(creatures[0]);
	} else {
		openCreatureList();
	}
});
