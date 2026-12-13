// vim: noet ts=4 number
/*
 * creatures' paths, kept in this browser's localStorage (the server keeps where they are, not where they were):
 * the play page records a point after each step it sees (see script.js), if the player's preference allows
 * (profile page). One entry per creature, keyed by account and creature id (names are unique for one player only):
 *   {"name": ..., "points": [[step, lat, lon, altitude, time], ...]}	(time: seconds since 1970, null for birth)
 * Steps taken elsewhere (another browser, recording off) leave a gap: step numbers jump.
 * Storage is limited (a few MB for the whole site): past MAX_POINTS, or when the browser refuses more, a path keeps
 * every other point of its older half, so it gets coarser where it is oldest, never shorter.
 */
const PathStore = (() => {
	const PREFIX = 'mythosis-path:';
	const MAX_POINTS = 20000;	// per creature

	const key = (userId, creatureId) => `${PREFIX}${userId}:${creatureId}`;

	function load(userId, creatureId){
		try {
			return JSON.parse(localStorage.getItem(key(userId, creatureId))) || null;
		} catch {
			return null;
		}
	}

	// every other point of the older half, the first (birth) kept
	function thin(points){
		const half = Math.floor(points.length / 2);
		return points.slice(0, half).filter((_, i) => i % 2 === 0).concat(points.slice(half));
	}

	function save(userId, creatureId, path){
		for(let attempt = 0; attempt < 20; attempt++){
			try {
				localStorage.setItem(key(userId, creatureId), JSON.stringify(path));
				return true;
			} catch(e){	// quota: make room in the biggest path (this one or another of the account's)
				const biggest = keys(userId).map(k => [k, localStorage.getItem(k)?.length ?? 0]).sort((a, b) => b[1] - a[1])[0];
				if(!biggest || biggest[0] === key(userId, creatureId)){
					if(path.points.length < 4) return false;
					path.points = thin(path.points);
				} else {
					try {
						const other = JSON.parse(localStorage.getItem(biggest[0]));
						other.points = thin(other.points);
						localStorage.setItem(biggest[0], JSON.stringify(other));
					} catch {
						localStorage.removeItem(biggest[0]);
					}
				}
			}
		}
		console.warn("path not stored: no room left in localStorage");
		return false;
	}

	const round = (v, d) => v === null || v === undefined ? null : Math.round(v * 10 ** d) / 10 ** d;

	/*
	 * the creature as the server sent it (steps, lat, lon, altitude, birth_lat, birth_lon): a point if it took a
	 * step since the last one recorded ; its birth first, when its path starts here
	 */
	function record(userId, creature){
		if(!creature?.id || creature.lat === null || creature.lat === undefined){
			return;	// not located (see geo.py)
		}
		const path = load(userId, creature.id) || {name: creature.name, points: []};
		const last = path.points.at(-1);
		if(last && creature.steps <= last[0]){
			return;	// no step since (stasis, growth, a reply seen twice)
		}
		if(!path.points.length && creature.steps > 0 && creature.birth_lat !== null && creature.birth_lat !== undefined){
			path.points.push([0, round(creature.birth_lat, 5), round(creature.birth_lon, 5), 0, null]);
		}
		path.name = creature.name;
		path.points.push([creature.steps, round(creature.lat, 5), round(creature.lon, 5), round(creature.altitude, 1),
			Math.floor(Date.now() / 1000)]);
		if(path.points.length > MAX_POINTS){
			path.points = thin(path.points);
		}
		save(userId, creature.id, path);
	}

	function keys(userId){
		const prefix = `${PREFIX}${userId}:`;
		return Array.from({length: localStorage.length}, (_, i) => localStorage.key(i)).filter(k => k?.startsWith(prefix));
	}

	// what is stored for the account: {creatures, points, bytes}
	function usage(userId){
		let points = 0, bytes = 0;
		const ks = keys(userId);
		for(const k of ks){
			const text = localStorage.getItem(k) || '';
			bytes += (k.length + text.length) * 2;	// UTF-16
			try { points += JSON.parse(text).points.length; } catch {}
		}
		return {creatures: ks.length, points, bytes};
	}

	// forget every path of the account ; returns how many there were
	function forget(userId){
		const ks = keys(userId);
		ks.forEach(k => localStorage.removeItem(k));
		return ks.length;
	}

	return {load, record, usage, forget};
})();
