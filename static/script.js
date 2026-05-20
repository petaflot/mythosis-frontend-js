// vim: noet ts=4 number

// vim: noet ts=4 number

document.addEventListener("DOMContentLoaded", async () => {

	let activeCreature = null;
	let lastRes = "";

	const matrixDiv = document.getElementById('matrix');

	const menuBtn = document.getElementById('menuBtn');
	const menu = document.getElementById('menu');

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

	const nextBtn = document.getElementById('nextBtn');
	const toggleWalk = document.getElementById('walkBtn');
	const toggleRun = document.getElementById('runBtn');

	const charPopup = document.getElementById('charPopup');

	//const CHAR_SET = ['ｦ','ｧ','ｨ','ｩ'];
	const CHAR_SET = ['A','C','G','T'];

	const historySize = 32;

	let currentEditableLine = null;

	let editableLineSpanSet = new Set();

	const ws = new WebSocket(`ws://${location.host}/ws`);

	ws.onopen = () => {
		console.log("Connected to backend");
	};

	ws.onclose = () => {
		console.log("Disconnected");
	};

	ws.onmessage = (event) => {
		const newSeq = event.data;

		//console.log("received:", newSeq);

		addNewLine(newSeq);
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

			/*
			 * python equivalent:
			 *
			 * if s[i] == birth_sequence[i]
			 *	and s[i] == last_res[i]
			 */

			if(
				c === birth_sequence[col]
				&& c === lastRes[col]
			){
				charSpan.classList.add('black-bold');
			}

			/*
			 * elif s[i] == birth_sequence[i]
			 */

			else if(c === birth_sequence[col]){
				charSpan.classList.add('white-bold');
			}

			/*
			 * else
			 */

			else {

				/*
				 * color mapping
				 */

				if(c === 'ｦ' || c === 'ｨ'){
					charSpan.classList.add('green');
				}

				if(c === 'ｧ' || c === 'ｩ'){
					charSpan.classList.add('cyan');
				}

				/*
				 * bold mapping
				 */

				if(c === 'ｦ' || c === 'ｧ'){
					charSpan.classList.add('bold');
				}
			}

			charSpan.textContent = c;

			charSpan.onclick = (e) => {
				onCharClick(
					e,
					lineDiv,
					col + 2
				);
			};

			lineDiv.appendChild(charSpan);
		}

		return lineDiv;
	}

	/*
	 * editable rows
	 */

	function onCharClick(event, lineDiv, col){

		const rowIndex =
			Array.from(matrixDiv.children)
			.indexOf(lineDiv);

		if(currentEditableLine === rowIndex){

			if(col >= 2){
				showCharPopup(
					event,
					lineDiv.children[col]
				);
			}
		}
		else {
			setEditableRow(rowIndex);
		}

		console.log(
			`row: ${rowIndex}, col: ${col}`
		);
	}

	function setEditableRow(rowIndex){

		const allLines =
			Array.from(matrixDiv.children);

		allLines.forEach((lineDiv, idx) => {

			const isEditable = idx === rowIndex;

			lineDiv.classList.toggle(
				'editable-line',
				isEditable
			);

			const prefix =
				isEditable ? '> ' : '  ';

			lineDiv.childNodes[0].textContent =
				prefix[0];

			lineDiv.childNodes[1].textContent =
				prefix[1];

			if(isEditable){

				currentEditableLine = idx;

				editableLineSpanSet =
					new Set(
						Array.from(
							lineDiv.childNodes
						).slice(2)
					);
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

			const option =
				document.createElement('div');

			option.className = 'char-option';

			option.textContent = c;

			if(c === currentChar){
				option.classList.add('current-char');
			}

			option.onclick = (e) => {

				e.stopPropagation();

				charSpan.textContent = c;

				charPopup.style.display = 'none';

				updateEditableLineFromSpans();
			};

			charPopup.appendChild(option);
		});

		const rect =
			charSpan.getBoundingClientRect();

		charPopup.style.top =
			`${rect.bottom + window.scrollY}px`;

		charPopup.style.left =
			`${rect.left + window.scrollX}px`;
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

		const spans =
			Array.from(lineDiv.children)
			.slice(2);

		const seq =
			spans.map(
				span => span.textContent
			).join('');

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

		while(
			matrixDiv.childNodes.length
			> historySize
		){
			matrixDiv.removeChild(
				matrixDiv.lastChild
			);
		}

		setEditableRow(0);

		matrixDiv.scrollTop = 0;

		lastRes = line;
	}

	/*
	 * next step
	 */

	nextBtn.onclick = () => {

		if(currentEditableLine === null){
			return;
		}

		const lineDiv =
			Array.from(matrixDiv.children)
			[currentEditableLine];

		if(!lineDiv){
			return;
		}

		const seq = lineDiv.dataset.sequence;

		if(typeof seq !== 'string'){

			console.error(
				"invalid sequence:",
				seq
			);

			return;
		}

		//console.log("sending:", seq);

		ws.send(seq);
	};

	/*
	 * creatures list
	 */

	async function openCreatureList(){

		const resp =
			await fetch('/api/creatures');

		if(!resp.ok){

			console.error(
				"failed to fetch creatures"
			);

			return;
		}

		const creatures = await resp.json();

		creatureList.innerHTML = '';

		if(creatures.length === 0){

			creatureList.innerHTML =
				'<p>No creatures yet.</p>';
		}
		else {

			creatures.forEach(creature => {

				const div =
					document.createElement('div');

				div.className =
					'creature-entry';

				div.innerHTML = `
					<h3>${creature.name}</h3>
					<div>
						<b>Birthdate:</b>
						${creature.birthdate}
					</div>
					<div>
						<b>Birthplace:</b>
						${creature.birthplace}
					</div>
					<div>
						Steps taken since birth:
						${creature.steps}
					</div>
				`;

				div.onclick = () => {

					loadCreature(creature);

					creatureListDialog
						.classList
						.add('hidden');
				};

				creatureList.appendChild(div);
			});
		}

		creatureListDialog
			.classList
			.remove('hidden');

		menu.classList.remove('open');
	}

	myCreaturesBtn.onclick = openCreatureList;

	closeCreatureListBtn.onclick = () => {

		creatureListDialog
			.classList
			.add('hidden');
	};

	/*
	 * creature loading
	 */

	function loadCreature(creature){

		activeCreature = creature;
		// TODO let server know the creature name NOTE limit to 1 creature per user unless paid fee?

		creatureNameLabel.innerHTML =
			creature.name;

		matrixDiv.innerHTML = '';

		lastRes =
			creature.birth_sequence;

		addNewLine(
			creature.current_sequence
		);

		currentEditableLine = 0;

		console.log(
			"Loaded creature:",
			creature.name
		);
	}

	/*
	 * initial load
	 */

	const resp = await fetch('/api/creatures');

	if(!resp.ok){
		return;
	}

	const creatures = await resp.json();

	/*
	 * no creatures
	 */

	if(creatures.length === 0){

		creatureDialog
			.classList
			.remove('hidden');

		return;
	}

	/*
	 * exactly one creature
	 */

	if(creatures.length === 1){

		loadCreature(creatures[0]);
	}

	/*
	 * multiple creatures
	 */

	else {
		openCreatureList();
	}
});
