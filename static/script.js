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
		const birth = new Date(birthdate);
		if(isNaN(birth)){
			return 'n/c';
		}
		const days = Math.floor( (Date.now() - birth.getTime()) / 86400000 );
		return days === 1 ? '1 day' : `${days} days`;
	}

	function creatureInfoTable(creature){
		const len = creature.current_sequence?.length ?? creature.birth_sequence?.length ?? 'n/c';
		return "<table class='infobox'>"+
				"<tr><td>Birthdate</td><td>"+escapeHtml(creature.birthdate)+"</td></tr>"+
				"<tr><td>Birthplace</td><td>"+escapeHtml(creature.birthplace)+"</td></tr>"+
				"<tr><td>Creature age</td><td>"+creatureAge(creature.birthdate)+"</td></tr>"+
				"<tr><td>Genome length</td><td>"+escapeHtml(creature.chromosomes ?? 1)+" x "+escapeHtml(len)+"</td></tr>"+
				"<tr><td>Lifetime step count</td><td>"+escapeHtml(creature.steps ?? 'n/c')+"</td></tr>"+
				"<tr><td>Mutation count</td><td>"+escapeHtml(creature.mutations ?? 'n/c')+"</td></tr>"+
			"</table>";
	}

	function renderCreatureInfo(){
		creatureViewBox.innerHTML = activeCreature ? creatureInfoTable(activeCreature) : '';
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

		if(creatures.length === 0){
			creatureList.innerHTML = '<p>No creatures yet.</p>';
		} else {
			creatures.forEach(creature => {
				const div =	document.createElement('div');
				div.className = 'creature-entry';
				div.innerHTML = `<h3>${escapeHtml(creature.name)}</h3>` + creatureInfoTable(creature);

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
		activeCreature = creature;
		if ( creature === null ) {
			console.log("TODO this should not happen (all user's creatures are dead?)");
			return;
		}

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
		matrixDiv.innerHTML = '';

		lastRes = creature.birth_sequence;
		addNewLine( creature.current_sequence );
		currentEditableLine = 0;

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
