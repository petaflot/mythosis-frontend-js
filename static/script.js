// vim: noet ts=4 number

document.addEventListener("DOMContentLoaded", () => {
    console.log("DOM fully loaded, JS ready");

    const matrixDiv = document.getElementById('matrix');
    const nextBtn = document.getElementById('nextBtn');
    const prevBtn = document.getElementById('prevBtn');
    const autoToggle = document.getElementById('autoToggle');
    const genBtn = document.getElementById('genBtn');
    const charPopup = document.getElementById('charPopup');

    const CHAR_SET = ['A','B','C','D'];
    let history = [];
    let autoMode = false;
    let timer = null;

    // Keep track of editable line
    let editableLineSpanSet = new Set();
    let editableLineDiv = null;

    // WebSocket
    const ws = new WebSocket(`ws://${location.host}/ws`);
    ws.onopen = () => console.log("Connected to backend");
    ws.onclose = () => console.log("Disconnected");

    ws.onmessage = (event) => {
        const output = event.data;
        // Add server line ABOVE previous backend lines (new top)
        addMatrixLineAboveHistory(output);
    };

    // --- Helpers ---
    function createMatrixLine(line, editable=false){
        const lineDiv = document.createElement('div');
        lineDiv.className = 'matrix-line';
        if(editable) lineDiv.classList.add('editable-line');

        for(let i=0;i<line.length;i++){
            const charSpan = document.createElement('span');
            charSpan.className = 'matrix-char';
            charSpan.textContent = line[i];
            charSpan.dataset.index = i;

            if(editable){
                charSpan.onclick = (e) => {
                    console.log(`Char clicked: index=${i}, value=${line[i]}`);
                    showCharPopup(e, charSpan);
                };
            }

            lineDiv.appendChild(charSpan);
        }
        return lineDiv;
    }

    // Make line editable at top
    function setEditableLine(line){
        // Remove previous editable highlight
        if(editableLineDiv){
            editableLineDiv.classList.remove('editable-line');
            editableLineSpanSet.clear();
        }

        const lineDiv = createMatrixLine(line, true);
        editableLineDiv = lineDiv;
        editableLineSpanSet = new Set(Array.from(lineDiv.children));

        // Insert at top of matrix
        if(matrixDiv.firstChild){
            matrixDiv.insertBefore(lineDiv, matrixDiv.firstChild);
        } else {
            matrixDiv.appendChild(lineDiv);
        }

        // Highlight line automatically
        editableLineDiv.classList.add('editable-line');
    }

    // Add server line ABOVE previously sent lines
    function addMatrixLineAboveHistory(line){
        const lineDiv = createMatrixLine(line, false);
        if(editableLineDiv){
            // insert just below editable line
            if(editableLineDiv.nextSibling){
                matrixDiv.insertBefore(lineDiv, editableLineDiv.nextSibling);
            } else {
                matrixDiv.appendChild(lineDiv);
            }
        } else {
            matrixDiv.insertBefore(lineDiv, matrixDiv.firstChild);
        }
        history.push(line);
    }

		function showCharPopup(event, charSpan){
			// Prevent the click from triggering document click
			event.stopPropagation();

			charPopup.innerHTML = '';
			charPopup.style.display = 'block';

			const currentChar = charSpan.textContent;

			CHAR_SET.forEach(c => {
				const option = document.createElement('div');
				option.className = 'char-option';
				option.textContent = c;
				if(c === currentChar){
					option.classList.add('current-char'); // highlight current char
				}

				option.onclick = (e) => {
					e.stopPropagation();
					charSpan.textContent = c;
					charPopup.style.display = 'none';
            updateEditableLineFromSpans();
            console.log(`Char changed to ${c} at index ${charSpan.dataset.index}`);
        };
        charPopup.appendChild(option);
    });

    // Position popup near the clicked char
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
        editableLineDiv.dataset.currentValue = s;
    }

    // --- Buttons ---
    function generateRandomString(length=42){
        console.log("Generate clicked");
        let s = '';
        for(let i=0;i<length;i++){
            s += CHAR_SET[Math.floor(Math.random()*CHAR_SET.length)];
        }
        setEditableLine(s);
        editableLineDiv.dataset.currentValue = s;
    }

    genBtn.onclick = () => generateRandomString(42);

    nextBtn.onclick = () => {
        if(!editableLineDiv) return;
        updateEditableLineFromSpans();
        const lineToSend = editableLineDiv.dataset.currentValue;
        console.log("Next clicked, sending to backend:", lineToSend);
        ws.send(lineToSend);
    };

    prevBtn.onclick = () => {
        if(history.length>0){
            history.pop();
            if(editableLineDiv && editableLineDiv.nextSibling){
                matrixDiv.removeChild(editableLineDiv.nextSibling);
            }
        }
    };

    autoToggle.onchange = () => {
        autoMode = autoToggle.checked;
        if(autoMode) timer = setInterval(nextBtn.onclick, 1000);
        else if(timer){ clearInterval(timer); timer=null; }
    };
});
