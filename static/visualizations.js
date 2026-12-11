// vim: noet ts=4 number
//
// "Custom visualization" box: runs a visualization script on the currently editable sequence.
//
// Built-in scripts live in static/visualizations/ (listed by /api/visualizations) ;
// players can upload their own, which are kept in this browser's localStorage.
//
// Every script runs in a sandboxed iframe (opaque origin, no network): it cannot use the
// player's session nor reach the game API, so an uploaded script cannot act on their behalf.
// It receives the sequence through postMessage, see the API notes in visualizations/hilbert.js.
//
// A script can ask for a library with a line like "// @require three": the library (one of
// LIBRARIES, served from static/vendor/) is inlined in the frame before the script, since
// the frame itself cannot load anything.

// classic (non-module) builds only: they must define their globals when inlined in a <script>
const LIBRARIES = {
	three: '/static/vendor/three.min.js',	// three.js r159 (the last with a classic build): global THREE
};

document.addEventListener("DOMContentLoaded", async () => {
	const select = document.getElementById('vizSelect');
	const uploadBtn = document.getElementById('vizUploadBtn');
	const uploadInput = document.getElementById('vizUpload');
	const deleteBtn = document.getElementById('vizDeleteBtn');
	const sourceLink = document.getElementById('vizSource');
	const status = document.getElementById('vizStatus');
	const frameHolder = document.getElementById('vizFrame');

	if(!select){
		return;
	}

	const STORE_KEY = 'mythosis.visualizations';	// [{id, name, code}]
	const SELECTED_KEY = 'mythosis.visualization';

	let builtins = [];
	let frame = null;
	let frameReady = false;
	let lastContext = null;
	const libraryCache = new Map();	// name -> Promise of its source

	/*
	 * libraries asked for by "// @require NAME" lines
	 */
	function requiredLibraries(code){
		return [...code.matchAll(/^\s*\/\/\s*@require\s+(\S+)\s*$/gm)].map(m => m[1]);
	}

	function librarySource(name){
		if(!libraryCache.has(name)){
			const url = LIBRARIES[name];
			const source = url ?
				fetch(url).then(resp => {
					if(!resp.ok){
						throw new Error(`library ${name} is missing (${url}: ${resp.status}), see README.md`);
					}
					return resp.text();
				}) :
				Promise.reject(new Error(`unknown library ${name} (known: ${Object.keys(LIBRARIES).join(', ')})`));
			source.catch(() => libraryCache.delete(name));	// retry on next load
			libraryCache.set(name, source);
		}
		return libraryCache.get(name);
	}

	/*
	 * user scripts (localStorage)
	 */
	function userScripts(){
		try {
			return JSON.parse(localStorage.getItem(STORE_KEY) || '[]');
		} catch {
			return [];
		}
	}

	function saveUserScripts(list){
		localStorage.setItem(STORE_KEY, JSON.stringify(list));
	}

	function scriptName(code, fallback){
		const m = code.match(/^\s*\/\/\s*@name\s+(.+)$/m);
		return (m ? m[1] : fallback).trim();
	}

	/*
	 * selector
	 */
	function fillSelect(selectedId){
		select.replaceChildren();

		const groups = [['Built-in', builtins], ['My scripts', userScripts()]];
		for(const [label, items] of groups){
			if(!items.length){
				continue;
			}
			const group = document.createElement('optgroup');
			group.label = label;
			for(const item of items){
				const option = document.createElement('option');
				option.value = item.id;
				option.textContent = item.name;
				group.appendChild(option);
			}
			select.appendChild(group);
		}

		const ids = [...select.options].map(o => o.value);
		select.value = ids.includes(selectedId) ? selectedId : (ids[0] ?? '');
	}

	/*
	 * sandboxed runner
	 */
	function frameDocument(code, libraries=[]){
		const safeCode = code.replace(/<\/script/gi, '<\\/script');	// keep the user code inside its <script>
		const head = frameHead(libraries);
		const codeLine = head.split('\n').length;	// line of the frame page where the user code starts
		return head.replace('__CODE_LINE__', codeLine) + `${safeCode}
<\/script>
<script>
	if(visualization && typeof visualization.render === 'function'){
		parent.postMessage({ type: 'ready' }, '*');
	} else if(!failed){	// keep the script's own (syntax) error if it had one
		report('the script did not call registerVisualization({ name, render(root, ctx) })');
	}
<\/script>
</body></html>`;
	}

	// frame page up to the user code, which starts on the line after it ; libraries: their sources
	function frameHead(libraries=[]){
		const libraryScripts = libraries.map(source => `<script>${source.replace(/<\/script/gi, '<\\/script')}\n<\/script>\n`).join('');
		return `<!DOCTYPE html>
<html><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:">
<style>
	html, body { margin: 0; height: 100%; overflow: hidden; background: #000; color: #0f0; font-family: monospace; }
	#root { box-sizing: border-box; height: 100%; padding: .25em; }
	/* main display (matrix.css) palette, as seen on the editable line: use ctx.classes[i] on base i */
	.editable { background-color: rgba(0,128,0,0.2); }
	.black-bold { color: #000; font-weight: 700; }
	.white-bold { color: #ddd; font-weight: 700; }
	.green { color: #00c853; }
	.cyan { color: #00bcd4; }
	.bold { font-weight: 700; }
	.edited { color: #ffaa00; font-weight: 700; }
	.dim { color: rgba(0,128,0,0.5); }
</style>
</head><body><div id="root"></div>
<script>
	let visualization = null;
	let failed = false;
	function registerVisualization(v){ visualization = v; }
	function report(message){ failed = true; parent.postMessage({ type: 'error', message: String(message) }, '*'); }
	const CODE_LINE = __CODE_LINE__;	// error lines are reported relative to the user's script
	window.onerror = (message, source, line) => {
		report(message + (line >= CODE_LINE ? ' (line ' + (line - CODE_LINE + 1) + ')' : ''));
	};
	window.addEventListener('unhandledrejection', (e) => { report(e.reason && e.reason.message || e.reason); });	// async render()
	// fitText(el): largest font size (px) at which el fits #root without overflow ; kept up to date on resize
	let fitted = null;
	function fitText(el){
		fitted = el;
		const root = document.getElementById('root');
		const cs = getComputedStyle(root);
		const availW = root.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
		const availH = root.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
		const probe = 100;
		el.style.display = 'inline-block';
		el.style.fontSize = probe + 'px';
		const box = el.getBoundingClientRect();
		if(!box.width || !box.height){ return; }
		const size = Math.floor(probe * Math.min(availW / box.width, availH / box.height) * 10) / 10;
		el.style.fontSize = Math.max(size, 1) + 'px';
	}
	window.addEventListener('resize', () => { if(fitted && fitted.isConnected){ fitText(fitted); } });
	window.addEventListener('message', async (e) => {
		if(e.source !== parent || !visualization){ return; }
		try {
			await visualization.render(document.getElementById('root'), e.data);
			parent.postMessage({ type: 'rendered' }, '*');
		} catch(err) {
			report(err && err.message || err);
		}
	});
<\/script>
${libraryScripts}<script>
`;
	}

	async function loadVisualization(id){
		status.textContent = '';
		frameReady = false;
		frameHolder.replaceChildren();
		frame = null;
		deleteBtn.disabled = !id.startsWith('user:');
		sourceLink.hidden = true;

		if(!id){
			return;
		}

		let code = null;
		const builtin = builtins.find(b => b.id === id);
		if(builtin){
			const resp = await fetch(builtin.url);
			if(!resp.ok){
				status.textContent = `could not load ${builtin.name} (${resp.status})`;
				return;
			}
			code = await resp.text();
			sourceLink.href = builtin.url;
			sourceLink.hidden = false;
		} else {
			code = userScripts().find(s => s.id === id)?.code;
		}
		if(code === null || code === undefined){
			status.textContent = 'script not found';
			return;
		}

		let libraries = [];
		try {
			libraries = await Promise.all(requiredLibraries(code).map(librarySource));
		} catch(err) {
			status.textContent = err.message;
			return;
		}
		if(select.value !== id){	// another script was chosen meanwhile
			return;
		}

		frame = document.createElement('iframe');
		frame.setAttribute('sandbox', 'allow-scripts');	// no allow-same-origin: opaque origin, no cookies/storage
		frame.title = 'custom visualization';
		frame.srcdoc = frameDocument(code, libraries);
		frameHolder.appendChild(frame);
	}

	window.addEventListener('message', (e) => {
		if(!frame || e.source !== frame.contentWindow){
			return;
		}
		switch(e.data?.type){
			case 'ready':
				frameReady = true;
				if(lastContext){
					frame.contentWindow.postMessage(lastContext, '*');
				}
				break;
			case 'rendered':
				status.textContent = '';
				break;
			case 'error':
				status.textContent = `script error: ${e.data.message}`;
				break;
		}
	});

	// sent by script.js whenever the editable sequence changes
	document.addEventListener('mythosis:sequence', (e) => {
		lastContext = e.detail;
		if(frame && frameReady){
			frame.contentWindow.postMessage(lastContext, '*');
		}
	});

	/*
	 * controls
	 */
	select.onchange = () => {
		localStorage.setItem(SELECTED_KEY, select.value);
		loadVisualization(select.value);
	};

	uploadBtn.onclick = () => uploadInput.click();

	uploadInput.onchange = async () => {
		const file = uploadInput.files[0];
		uploadInput.value = '';
		if(!file){
			return;
		}
		const code = await file.text();
		const scripts = userScripts();
		const name = scriptName(code, file.name.replace(/\.js$/i, ''));
		const existing = scripts.find(s => s.name === name);
		if(existing){
			if(!confirm(`Replace your script "${name}"?`)){
				return;
			}
			existing.code = code;
		} else {
			scripts.push({ id: `user:${Date.now()}`, name, code });
		}
		try {
			saveUserScripts(scripts);
		} catch(err) {
			status.textContent = `could not store the script: ${err.message}`;
			return;
		}
		const id = (existing || scripts[scripts.length - 1]).id;
		fillSelect(id);
		select.onchange();
	};

	deleteBtn.onclick = () => {
		const id = select.value;
		const script = userScripts().find(s => s.id === id);
		if(!script || !confirm(`Delete your script "${script.name}" from this browser?`)){
			return;
		}
		saveUserScripts(userScripts().filter(s => s.id !== id));
		fillSelect(null);
		select.onchange();
	};

	/*
	 * initial load
	 */
	try {
		const resp = await fetch('/api/visualizations');
		builtins = resp.ok ? await resp.json() : [];
	} catch {
		builtins = [];
	}
	fillSelect(localStorage.getItem(SELECTED_KEY));
	loadVisualization(select.value);
});
