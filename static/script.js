// vim: noet ts=4 number

document.addEventListener("DOMContentLoaded", () => {
    const matrixDiv = document.getElementById('matrix');
    const genBtn = document.getElementById('creaturesBtn');
    const nextBtn = document.getElementById('nextBtn');
    const charPopup = document.getElementById('charPopup');
	const menuBtn = document.getElementById('menuBtn');
	const menu = document.querySelector('.menu');
	
	const creatureDialog = document.getElementById('creatureDialog');
	const createCreatureBtn = document.getElementById('createCreatureBtn');
	
	const creatureName = document.getElementById('creatureName');
	const creatureBirthdate = document.getElementById('creatureBirthdate');
	const creatureText = document.getElementById('creatureText');

    const CHAR_SET = ['A','B','C','D'];
    const historySize = 12;

    let currentEditableLine = null; // row index of current editable line
    let editableLineSpanSet = new Set();

    const ws = new WebSocket(`ws://${location.host}/ws`);
    ws.onopen = () => console.log("Connected to backend");
    ws.onclose = () => console.log("Disconnected");

	if(!HAS_CREATURES){
		creatureDialog.classList.remove('hidden');
	}

    ws.onmessage = (event) => {
        addNewLine(event.data); // backend line becomes newest
    };

	async function createCreature(){
		const payload = {
			name: creatureName.value,
			birthdate: creatureBirthdate.value,
			text: creatureText.value
		};
	
		const resp = await fetch('/api/creatures/create', {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json'
			},
			body: JSON.stringify(payload)
		});
	
		if(resp.ok){
			creatureDialog.classList.add('hidden');
		}
	}

	createCreatureBtn.onclick = createCreature;

    function createMatrixLine(line, editable=false){
        const lineDiv = document.createElement('div');
        lineDiv.className = 'matrix-line';
        if(editable) lineDiv.classList.add('editable-line');

        const prefix = editable ? '> ' : '  ';
        const text = prefix + line;

        for(let col = 0; col < text.length; col++){
            const charSpan = document.createElement('span');
            charSpan.className = 'matrix-char';
            charSpan.textContent = text[col];

            charSpan.onclick = (e) => onCharClick(e, lineDiv, col);
            lineDiv.appendChild(charSpan);
        }

        return lineDiv;
    }

    function onCharClick(event, lineDiv, col){
        const rowIndex = Array.from(matrixDiv.children).indexOf(lineDiv);

        if(currentEditableLine === rowIndex){
            // only open popup for editable line
            const editableSpans = Array.from(lineDiv.children).slice(2);
            if(col >= 2) showCharPopup(event, lineDiv.children[col]);
        } else {
            // clicked a different line → make it the new editable
            setEditableRow(rowIndex);
        }
        console.log(`row: ${rowIndex}, col: ${col}`);
    }

    function setEditableRow(rowIndex){
        const allLines = Array.from(matrixDiv.children);

        allLines.forEach((lineDiv, idx) => {
            const isEditable = idx === rowIndex;

            lineDiv.classList.toggle('editable-line', isEditable);

            // Update prefix
            const prefix = isEditable ? '> ' : '  ';
            lineDiv.childNodes[0].textContent = prefix[0];
            lineDiv.childNodes[1].textContent = prefix[1];

            if(isEditable){
                currentEditableLine = idx;
                editableLineSpanSet = new Set(Array.from(lineDiv.childNodes).slice(2));
                lineDiv.dataset.currentValue = Array.from(lineDiv.childNodes).slice(2).map(s => s.textContent).join('');
            }
        });
    }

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
            if(c === currentChar) option.classList.add('current-char');

            option.onclick = (e) => {
                e.stopPropagation();
                charSpan.textContent = c;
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
        if(!charPopup.contains(e.target)) charPopup.style.display = 'none';
    });

    function updateEditableLineFromSpans(){
        let s = '';
        editableLineSpanSet.forEach(span => s += span.textContent);
        const lineDiv = Array.from(matrixDiv.children)[currentEditableLine];
        lineDiv.dataset.currentValue = s;
    }

    function addNewLine(line){
        const lineDiv = createMatrixLine(line, true);

        if(matrixDiv.firstChild){
            matrixDiv.insertBefore(lineDiv, matrixDiv.firstChild);
        } else {
            matrixDiv.appendChild(lineDiv);
        }

        // Trim history
        while(matrixDiv.childNodes.length > historySize){
            matrixDiv.removeChild(matrixDiv.lastChild);
        }

        // Set this new line as editable
        setEditableRow(0);
        matrixDiv.scrollTop = 0;
    }

	creaturesBtn.onclick = async () => {
		const resp = await fetch('/api/creatures');
		const creatures = await resp.json();

		console.log(creatures);

		// TODO:
		// render creature list UI
	};
    nextBtn.onclick = () => {
        if(currentEditableLine === null) return;
        const lineDiv = Array.from(matrixDiv.children)[currentEditableLine];
        ws.send(lineDiv.dataset.currentValue);
    };
});
