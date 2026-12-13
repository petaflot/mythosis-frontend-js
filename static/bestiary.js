// vim: noet ts=4 number
// Bestiary: every creature, sortable ; a name opens its details (and, for an admin, slaughter or destroy) ;
// a globe of their birthplaces (see globe.js), one marker per place: a click shows who was born there.
// A module (it imports globe.js): runs once the page is parsed, after creatures.js and sortable.js
import { Globe } from './globe.js';

fillAges();
// age column: sorted by age, i.e. by birthdate, the youngest first
document.querySelectorAll('#creaturesTable [data-birthdate]').forEach(td => {
	td.dataset.sort = -Date.parse(td.dataset.birthdate) || 0;
});
document.querySelectorAll('table.sortable').forEach(table => makeSortable(table, `bestiary-sort:${table.id}`));	// see sortable.js

const dialog = document.getElementById('creatureDialog');
const dialogTitle = document.getElementById('creatureDialogTitle');
const dialogBody = document.getElementById('creatureDialogBody');

function creatureDiv(creature){
	const div = creatureEntry(creature);
	if(IS_ADMIN){
		addAdminAction(div, creature, creature.user_id, () => window.location.reload());
	}
	return div;
}

// names are unique for one player only: the owner always goes with the name
function showCreatures(title, creatures){
	dialogTitle.textContent = title;
	dialogBody.replaceChildren(...creatures.map(creatureDiv));
	dialog.classList.remove('hidden');
}

document.querySelectorAll('.creature-link').forEach(link => {
	link.onclick = (e) => {
		e.preventDefault();
		const creature = CREATURES[Number(link.dataset.index)];
		showCreatures(`${creature.name} (${creature.owner})`, [creature]);
	};
});

document.getElementById('closeCreatureDialogBtn').onclick = () => {
	dialog.classList.add('hidden');
};

/*
 * globe: creatures born at the same coordinates share a marker, bigger the more they are ;
 * green while one of them lives, grey once all are deceased
 */
const places = new Map();	// "lat,lon" -> {lat, lon, birthplace, creatures}
for(const creature of CREATURES){
	if(creature.birth_lat === null || creature.birth_lat === undefined){
		continue;	// from before birthplaces were located
	}
	const key = `${creature.birth_lat.toFixed(4)},${creature.birth_lon.toFixed(4)}`;
	if(!places.has(key)){
		places.set(key, {lat: creature.birth_lat, lon: creature.birth_lon, birthplace: creature.birthplace, creatures: []});
	}
	places.get(key).creatures.push(creature);
}
const markers = [...places.values()].map(place => ({
	...place,
	size: place.creatures.length,
	color: place.creatures.some(c => !c.dead) ? '#00ff00' : '#888888',
}));

const unlocated = CREATURES.length - markers.reduce((n, m) => n + m.creatures.length, 0);
if(unlocated){
	document.getElementById('globeNote').textContent =
		`${unlocated} creature${unlocated > 1 ? 's' : ''} born before birthplaces were located ${unlocated > 1 ? 'are' : 'is'} not on the map.`;
}

const container = document.getElementById('globe');
let globe = null;
try {
	globe = new Globe(container, {
		textureUrl: container.dataset.texture,
		onPick: place => showCreatures(`Born in ${place.birthplace} (${place.creatures.length})`, place.creatures),
		label: place => `<strong>${escapeHtml(place.birthplace)}</strong><br>` + place.creatures.slice(0, 12).map(c =>
				`${c.dead ? '&dagger; ' : ''}${escapeHtml(c.name)} <small>(${escapeHtml(c.owner)})</small>`).join('<br>')
			+ (place.creatures.length > 12 ? `<br>… and ${place.creatures.length - 12} more` : ''),
	});
} catch(e){	// no WebGL
	console.error("globe:", e);
	container.classList.add('globe-unavailable');
	container.textContent = 'The map needs WebGL, which this browser does not offer.';
}
if(globe){
	globe.setMarkers(markers);
	if(markers.length){	// facing the most crowded place first
		const busiest = markers.reduce((a, b) => b.size > a.size ? b : a);
		globe.lookAt(busiest.lat, busiest.lon);
	}
}
