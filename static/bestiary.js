// vim: noet ts=4 number
// Bestiary: every creature, sortable ; a name opens its details (and, for an admin, slaughter or destroy) ;
// a globe of their birthplaces, positions and own paths (see below): a click on a marker shows its creatures.
// Live: the server sends every creature that changes (see ws_bestiary in serve.py) ; table and globe follow.
// A module (it imports globe.js): runs once the page is parsed, after creatures.js, paths.js and sortable.js
import { Globe } from './globe.js';

const creatures = new Map(CREATURES.map(c => [c.id, c]));	// id -> creature, as the server last sent it
const hues = new Map();	// id -> hue of its avatar (see creatureHue in creatures.js)
const hueOf = c => {
	if(!hues.has(c.id)) hues.set(c.id, creatureHue(c));
	return hues.get(c.id);
};
const located = c => c.lat !== null && c.lat !== undefined;
const birthLocated = c => c.birth_lat !== null && c.birth_lat !== undefined;

/*
 * the table: one row per creature, kept in place when it changes (then the sort is replayed)
 */
const table = document.getElementById('creaturesTable');
const tbody = table.tBodies[0];
const rows = new Map();	// id -> tr

function td(content, {sort, className, title} = {}){
	const cell = document.createElement('td');
	if(content instanceof Node) cell.append(content); else cell.textContent = content ?? '';
	if(sort !== undefined) cell.dataset.sort = sort;
	if(className) cell.className = className;
	if(title) cell.title = title;
	return cell;
}

function placeButton(lat, lon, text, extraClass = ''){
	const btn = document.createElement('button');
	btn.type = 'button';
	btn.className = `place-link ${extraClass}`.trim();
	btn.title = 'show on the map';
	btn.textContent = text;
	btn.onclick = () => showOnGlobe(lat, lon);
	return btn;
}

function creatureRow(c){
	const tr = document.createElement('tr');
	if(c.dead){
		tr.className = 'dead';
		tr.title = 'deceased';
	}
	const link = document.createElement('a');
	link.href = '#';
	link.className = 'creature-link';
	link.textContent = c.name;
	link.onclick = e => {
		e.preventDefault();
		const now = creatures.get(c.id) || c;
		showCreatures(`${now.name} (${now.owner})`, [now]);
	};
	const position = document.createElement('span');
	if(located(c)){
		position.append(placeButton(c.lat, c.lon, formatPosition(c.lat, c.lon), 'position'), ' ');
		const alt = document.createElement('small');
		alt.textContent = `${Math.round(c.altitude ?? 0)} m`;
		position.append(alt);
	}
	tr.append(
		td(link),
		c.dead ? td('†', {sort: 1, className: 'status', title: 'deceased'}) : td('♥', {sort: 0, className: 'status', title: 'alive'}),
		td(creatureAge(c.birthdate), {sort: -Date.parse(c.birthdate) || 0}),	// by age: the youngest first
		td(birthLocated(c) ? placeButton(c.birth_lat, c.birth_lon, c.birthplace) : c.birthplace),
		td(position, {sort: located(c) ? c.lat : 999}),
		td(`${c.chromosomes} x ${c.genome_len}`, {sort: c.genome_len}),
		td(c.steps), td(c.mutations), td(c.forced_mutations), td(c.owner),
	);
	return tr;
}

const emptyRow = document.createElement('tr');
emptyRow.className = 'nosort';
emptyRow.innerHTML = '<td colspan="10">No creatures yet.</td>';

function renderRow(c){
	const tr = creatureRow(c);
	tr.onmouseenter = () => highlight(c.id);
	tr.onmouseleave = () => highlight(null);
	const old = rows.get(c.id);
	if(old) old.replaceWith(tr); else tbody.append(tr);
	rows.set(c.id, tr);
}

function removeRow(id){
	rows.get(id)?.remove();
	rows.delete(id);
	if(highlighted === id) highlighted = null;
}

for(const c of creatures.values()) renderRow(c);
const sorting = makeSortable(table, `bestiary-sort:${table.id}`);	// see sortable.js

function updateCount(){
	document.getElementById('creatureCount').textContent = creatures.size;
	if(creatures.size) emptyRow.remove(); else tbody.append(emptyRow);
}
updateCount();
setInterval(() => {	// ages, as days pass
	for(const [id, tr] of rows) tr.cells[2].textContent = creatureAge(creatures.get(id).birthdate);
}, 60 * 60 * 1000);

/*
 * details
 */
const dialog = document.getElementById('creatureDialog');
const dialogTitle = document.getElementById('creatureDialogTitle');
const dialogBody = document.getElementById('creatureDialogBody');

function creatureDiv(creature){
	const div = creatureEntry(creature);
	if(IS_ADMIN){
		addAdminAction(div, creature, creature.user_id, () => dialog.classList.add('hidden'));	// the change comes live
	}
	return div;
}

// names are unique for one player only: the owner always goes with the name
function showCreatures(title, list){
	dialogTitle.textContent = title;
	dialogBody.replaceChildren(...list.map(creatureDiv));
	dialog.classList.remove('hidden');
}

document.getElementById('closeCreatureDialogBtn').onclick = () => {
	dialog.classList.add('hidden');
};

/*
 * globe (see globe.js), markers of a fixed size on screen:
 * - birthplaces, half the size of positions: creatures born at the same coordinates share one ; green while one
 *   of them lives, grey once all are deceased ;
 * - where each creature is now, in the hue of its avatar (no outline) ;
 * - for the player's own creatures, where they were before, as recorded in this browser (see static/paths.js):
 *   smaller, the same hue, greyer the older ; and the path joining them (a faint arc over steps not recorded),
 *   the hue of its avatar at 50% saturation ;
 * - a deceased creature's dots and path: grey (no saturation), where it died ;
 * - the creature whose row the pointer is over: dots twice as wide, path PATH_HIGHLIGHT_WIDTH
 */
const POSITION_SIZE = 10, BIRTHPLACE_SIZE = POSITION_SIZE / 2, TRAIL_SIZE = 6;	// pixels
const PATH_HIGHLIGHT_WIDTH = 3;	// pixels (others: see PATH_WIDTH in globe.js)
let highlighted = null;	// id of the creature whose row is hovered

const sized = (c, size) => c.id === highlighted ? 2 * size : size;
const saturation = (c, s) => c.dead ? 0 : s;	// the dead: grey

function birthplaceMarkers(){
	const places = new Map();	// "lat,lon" -> {lat, lon, birthplace, creatures}
	for(const c of creatures.values()){
		if(!birthLocated(c)){
			continue;	// from before birthplaces were located
		}
		const key = `${c.birth_lat.toFixed(4)},${c.birth_lon.toFixed(4)}`;
		if(!places.has(key)){
			places.set(key, {lat: c.birth_lat, lon: c.birth_lon, birthplace: c.birthplace, creatures: []});
		}
		places.get(key).creatures.push(c);
	}
	return [...places.values()].map(place => ({
		...place,
		kind: 'birthplace',
		color: place.creatures.some(c => !c.dead) ? '#00ff00' : '#888888',
	}));
}

function positionMarkers(){
	return [...creatures.values()].filter(located).map(c => ({
		kind: 'position', lat: c.lat, lon: c.lon, altitude: c.altitude, creature: c,
		color: `hsl(${hueOf(c)}, ${saturation(c, 95)}%, ${c.dead ? 40 : 55}%)`, size: sized(c, POSITION_SIZE),
	}));
}

// an own creature's recorded points ({step, lat, lon, altitude, time}), up to where it is now
function ownPoints(c){
	const points = (PathStore.load(USER_ID, c.id)?.points || []).map(([step, lat, lon, altitude, time]) => ({step, lat, lon, altitude, time}));
	if(located(c) && (!points.length || c.steps > points.at(-1).step)){
		points.push({step: c.steps, lat: c.lat, lon: c.lon, altitude: c.altitude});	// moved since: the end, maybe after a gap
	}
	return points;
}

const ownTrails = new Map();	// id -> trail markers (saturation: from 95% now down to 10% at birth)

function trailMarkers(c, points){
	return points.filter(p => p.step < c.steps).map(p => ({	// where it is now: its position marker
		kind: 'trail', ...p, creature: c, size: sized(c, TRAIL_SIZE),
		color: `hsl(${hueOf(c)}, ${saturation(c, 10 + 85 * (c.steps ? p.step / c.steps : 1)).toFixed(0)}%, 55%)`,
	}));
}

function drawOwnPath(c){
	globe.clearPaths(c.id);
	const points = ownPoints(c);
	ownTrails.set(c.id, trailMarkers(c, points));
	const color = `hsl(${hueOf(c)}, ${saturation(c, 50)}%, 55%)`;
	const style = {color, key: c.id, ...(c.id === highlighted ? {width: PATH_HIGHLIGHT_WIDTH} : {})};
	let run = [];
	points.forEach((p, i) => {
		const prev = points[i - 1];
		if(prev && p.step - prev.step > 1){	// a gap
			globe.addPath(run.map(q => [q.lat, q.lon]), style);
			globe.addPath([[prev.lat, prev.lon], [p.lat, p.lon]], {...style, opacity: .35});
			run = [];
		}
		run.push(p);
	});
	globe.addPath(run.map(q => [q.lat, q.lon]), style);
}

// the label of a marker of any layer
function markerLabel(marker){
	if(marker.kind === 'birthplace'){
		return `<strong>${escapeHtml(marker.birthplace)}</strong><br>` + marker.creatures.slice(0, 12).map(c =>
				`${c.dead ? '&dagger; ' : ''}${escapeHtml(c.name)} <small>(${escapeHtml(c.owner)})</small>`).join('<br>')
			+ (marker.creatures.length > 12 ? `<br>… and ${marker.creatures.length - 12} more` : '');
	}
	const c = marker.creature;
	const where = `${formatPosition(marker.lat, marker.lon)}, ${Math.round(marker.altitude ?? 0).toLocaleString()} m`;
	const head = `<strong>${c.dead ? '&dagger; ' : ''}${escapeHtml(c.name)}</strong> <small>(${escapeHtml(c.owner)})</small><br>`;
	if(marker.kind === 'position'){
		return head + `${c.dead ? 'died' : 'now'} at ${where}`;
	}
	const when = marker.time ? `, ${new Date(marker.time * 1000).toLocaleString()}` : '';
	return head + `step ${marker.step.toLocaleString()}${when}<br>${where}`;
}

const container = document.getElementById('globe');
let globe = null;
try {
	globe = new Globe(container, {
		textures: GLOBE.textures,
		onPick: marker => {
			if(marker.kind === 'birthplace'){
				showCreatures(`Born in ${marker.birthplace} (${marker.creatures.length})`, marker.creatures);
			} else {
				const c = creatures.get(marker.creature.id) || marker.creature;
				showCreatures(`${c.name} (${c.owner})`, [c]);
			}
		},
		label: markerLabel,
	});
} catch(e){	// no WebGL
	console.error("globe:", e);
	container.classList.add('globe-unavailable');
	container.textContent = 'The map needs WebGL, which this browser does not offer.';
}

// markers of every layer again (cheap) ; the paths of the own creatures in changed (ids), or of all of them
function drawGlobe(changed = null){
	const unlocated = [...creatures.values()].filter(c => !birthLocated(c)).length;
	document.getElementById('globeNote').textContent = unlocated ?
		`${unlocated} creature${unlocated > 1 ? 's' : ''} born before birthplaces were located ${unlocated > 1 ? 'are' : 'is'} not on the map.` : '';
	if(!globe){
		return;
	}
	for(const id of changed ?? [...ownTrails.keys(), ...creatures.keys()]){
		const c = creatures.get(id);
		if(c?.user_id === USER_ID){
			drawOwnPath(c);
		} else {	// someone else's, or gone
			globe.clearPaths(id);
			ownTrails.delete(id);
		}
	}
	globe.setMarkers([...ownTrails.values()].flat(), {layer: 'trails', size: TRAIL_SIZE, priority: 0});
	globe.setMarkers(birthplaceMarkers(), {layer: 'birthplaces', size: BIRTHPLACE_SIZE, priority: 1});
	globe.setMarkers(positionMarkers(), {layer: 'positions', size: POSITION_SIZE, rim: false, priority: 2});
}

drawGlobe();
if(globe){	// facing the most crowded place first
	const places = birthplaceMarkers();
	if(places.length){
		const busiest = places.reduce((a, b) => b.creatures.length > a.creatures.length ? b : a);
		globe.lookAt(busiest.lat, busiest.lon);
	}
}

// the creature whose row is hovered stands out on the globe: its dots and path only are redrawn
function highlight(id){
	if(id === highlighted){
		return;
	}
	const previous = highlighted;
	highlighted = id;
	drawGlobe([previous, id].filter(x => x !== null));
}

// a place in the table (birthplace, position): the globe turns to it, brought into view if scrolled away
function showOnGlobe(lat, lon){
	if(!globe){
		return;
	}
	globe.flyTo(lat, lon);
	const r = container.getBoundingClientRect();
	if(r.bottom < 0 || r.top > window.innerHeight){
		container.scrollIntoView({behavior: 'smooth', block: 'center'});
	}
}

/*
 * live: changed creatures (full rows) and removed ones (ids) ; all: the full list, anything else is gone
 */
function applyChanges(changedCreatures, removed, {all = false} = {}){
	const ids = new Set(removed);
	if(all){
		for(const id of creatures.keys()) ids.add(id);
	}
	for(const id of ids){
		creatures.delete(id);
	}
	for(const c of changedCreatures){
		creatures.set(c.id, c);
		ids.add(c.id);
		if(RECORD_PATHS && c.user_id === USER_ID){
			PathStore.record(USER_ID, c);	// as on the play page (the same step is kept once)
		}
	}
	for(const id of ids){
		const c = creatures.get(id);
		if(c) renderRow(c); else removeRow(id);
	}
	sorting.resort();
	updateCount();
	drawGlobe(ids);
}

const liveStatus = document.getElementById('liveStatus');
let socketFailures = 0;

function connect(){
	const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/bestiary`);
	ws.onopen = async () => {
		liveStatus.textContent = '';
		if(socketFailures){	// changes while disconnected: catch up
			try {
				const resp = await fetch('/api/bestiary');
				if(resp.ok) applyChanges(await resp.json(), [], {all: true});
			} catch(e){
				console.warn("bestiary: could not catch up:", e);
			}
		}
		socketFailures = 0;
	};
	ws.onmessage = e => {
		const msg = JSON.parse(e.data);
		if(msg.type === 'creatures'){
			applyChanges(msg.creatures, msg.removed);
		}
	};
	ws.onclose = () => {
		socketFailures++;
		liveStatus.textContent = '(live updates interrupted, reconnecting…)';
		setTimeout(connect, Math.min(30, 2 ** socketFailures) * 1000);
	};
}
connect();
