// vim: noet ts=4 number
/*
 * a globe (Three.js) with markers at places given by latitude and longitude: the Bestiary's map.
 * Scene and Earth layer adapted from geosplit (src/main.js, src/map.js), without its geodesic subdivisions.
 * The Earth texture is NASA's Blue Marble (January 2004), served from static/maps ; a rough drawn Earth stands in
 * while it loads, or if it cannot be.
 * - markers: round dots of a fixed size on screen (pixels, whatever the zoom), hidden behind the Earth ;
 * - paths: lines PATH_WIDTH pixels wide (Three's wide lines addon: WebGL's own lines cannot be wider than 1) ;
 * - the equator, and the axis the Earth turns around (150% of its diameter) ;
 * - dragging turns the Earth so that the point grabbed stays under the pointer ; the wheel zooms, down to a few km ;
 * - onPlacePick: a click on the Earth itself (not on a marker) gives its coordinates.
 */
import * as THREE from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';

const EARTH_RADIUS = 1;
// just above the surface: the sphere's facets sink up to 0.00008 (~0.5 km) below the true one (256 x 128 segments)
const MARKER_RADIUS = 1.0002;
const PATH_RADIUS = 1.0001;	// paths: under the markers
const MIN_DISTANCE = 1.0003, MAX_DISTANCE = 8;	// camera, from the centre: about 2 km above the surface at the closest
const PATH_WIDTH = 1;	// pixels
const GUIDE_COLOR = '#ffffff', GUIDE_OPACITY = .45;	// equator and axis
const AXIS_HALF_LENGTH = 1.5;	// in Earth radii, from the centre: the axis is 150% of the diameter
const PICK_SLACK = 3;	// pixels around a marker that still pick it

/*
 * position on the unit sphere matching Three.js' SphereGeometry texture mapping (equirectangular, u = 0 at -180°):
 * longitude 0 is +x, longitude +90° (east) is -z
 */
export function latLonToVec(lat, lon){
	const p = THREE.MathUtils.degToRad(lat), l = THREE.MathUtils.degToRad(lon), c = Math.cos(p);
	return new THREE.Vector3(c * Math.cos(l), Math.sin(p), -c * Math.sin(l));
}

// the reverse: [lat, lon] in degrees of a direction from the centre
export function vecToLatLon(v){
	const n = v.clone().normalize();
	return [THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(n.y, -1, 1))), THREE.MathUtils.radToDeg(Math.atan2(-n.z, n.x))];
}

// only while the real texture loads, or if it cannot: recognizable continents, oceans and polar ice (from geosplit)
function fallbackEarthTexture(w = 1024){
	const h = Math.max(2, Math.floor(w / 2));
	const c = document.createElement('canvas'); c.width = w; c.height = h;
	const ctx = c.getContext('2d');
	ctx.fillStyle = '#173e66'; ctx.fillRect(0, 0, w, h);
	ctx.fillStyle = '#5e8b58';
	const poly = pts => {
		ctx.beginPath();
		pts.forEach(([lon, lat], i) => { const x = (lon + 180) / 360 * w, y = (90 - lat) / 180 * h; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
		ctx.closePath(); ctx.fill();
	};
	poly([[-168,72],[-140,70],[-125,55],[-124,40],[-110,28],[-96,18],[-84,24],[-82,35],[-70,45],[-60,52],[-52,62],[-75,72],[-100,78],[-135,75]]);
	poly([[-82,12],[-70,8],[-55,2],[-45,-10],[-48,-25],[-58,-40],[-68,-55],[-75,-48],[-78,-25]]);
	poly([[-10,36],[5,43],[28,40],[42,30],[52,14],[48,-2],[35,-22],[15,-35],[-5,-25],[-18,-5],[-12,12]]);
	poly([[28,70],[60,72],[100,70],[145,62],[165,50],[145,42],[120,30],[105,8],[88,20],[70,30],[55,45],[35,52]]);
	poly([[95,6],[120,0],[135,-10],[150,-35],[135,-40],[115,-30],[105,-15]]);
	poly([[110,-10],[150,-12],[155,-30],[135,-35],[115,-25]]);
	poly([[-180,-62],[-140,-68],[-90,-70],[-40,-65],[0,-72],[45,-66],[100,-70],[150,-64],[180,-60],[180,-90],[-180,-90]]);
	const ice = Math.max(2, Math.floor(h * .045));
	ctx.fillStyle = '#e7edf0'; ctx.fillRect(0, 0, w, ice); ctx.fillRect(0, h - ice, w, ice);
	const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; return tex;
}

// round dots, size in CSS pixels whatever the distance ; with a dark rim (optional) they show on any ground
const DOT_VERTEX = `
	attribute float markerSize;
	attribute vec3 color;
	uniform float pixelRatio;
	varying vec3 vColor;	// (DOT_VERTEX)
	void main(){
		vColor = color;
		gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
		gl_PointSize = markerSize * pixelRatio;
	}`;
const DOT_FRAGMENT = `
	uniform bool rim;
	varying vec3 vColor;
	void main(){
		float r = length(gl_PointCoord - vec2(0.5));
		if(r > 0.5) discard;
		gl_FragColor = vec4(rim && r > 0.36 ? vec3(0.0) : vColor, 1.0);
	}`;

export class Globe {
	/*
	 * container: element the canvas fills ; textures: equirectangular Earth images [{url, width}], the first the
	 * graphics card can take is used (see GLOBE_TEXTURES in serve.py) ;
	 * onPick(marker): a marker was clicked ; label(marker): its hover text (HTML) ;
	 * onPlacePick(lat, lon): the Earth was clicked elsewhere (no marker there)
	 */
	constructor(container, {textures = [], onPick = () => {}, label = () => '', onPlacePick = null} = {}){
		this.container = container;
		this.onPick = onPick;
		this.onPlacePick = onPlacePick;
		this.label = label;
		this.layers = new Map();	// name -> {markers, points, size, priority} (see setMarkers)
		this.paths = new THREE.Group();
		this.hovered = null;	// the marker under the pointer
		this.flight = null;	// camera turning towards a place (see flyTo)
		this.drag = null;	// the point grabbed (see grabPoint)
		this.autoRotate = true;	// slowly, until the first interaction
		this.distance = 3.2;	// wanted camera distance (the wheel changes it, the camera follows smoothly)

		this.scene = new THREE.Scene();
		this.scene.background = new THREE.Color(0x000000);
		this.camera = new THREE.PerspectiveCamera(45, 1, .01, 100);
		this.camera.position.set(0, 0, this.distance);
		this.camera.lookAt(0, 0, 0);
		this.renderer = new THREE.WebGLRenderer({antialias: true});
		this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
		this.renderer.outputColorSpace = THREE.SRGBColorSpace;
		container.appendChild(this.renderer.domElement);

		this.earth = new THREE.Mesh(
			new THREE.SphereGeometry(EARTH_RADIUS, 256, 128),
			new THREE.MeshBasicMaterial({map: fallbackEarthTexture()})
		);
		this.scene.add(this.earth);
		const maxWidth = this.renderer.capabilities.maxTextureSize;
		const texture = textures.find(t => t.width <= maxWidth) || null;
		if(textures.length && texture !== textures[0]){
			console.info(`globe: this graphics card takes textures up to ${maxWidth} pixels, using ${texture?.url ?? 'the drawn Earth'}`);
		}
		if(texture){
			new THREE.TextureLoader().load(texture.url, tex => {
				tex.colorSpace = THREE.SRGBColorSpace;
				tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
				const old = this.earth.material.map;
				this.earth.material.map = tex;
				this.earth.material.needsUpdate = true;
				old.dispose();
			}, undefined, err => console.warn("globe texture could not be loaded, keeping the drawn one:", err));
		}
		this.scene.add(this.paths);
		this.drawGuides();

		this.tooltip = document.createElement('div');
		this.tooltip.className = 'globe-tooltip';
		this.tooltip.hidden = true;
		container.appendChild(this.tooltip);

		this.raycaster = new THREE.Raycaster();
		this.listen(this.renderer.domElement);

		new ResizeObserver(() => this.resize()).observe(container);
		this.resize();
		const loop = () => { this.tick(); this.renderer.render(this.scene, this.camera); requestAnimationFrame(loop); };
		loop();
	}

	listen(canvas){
		canvas.style.touchAction = 'none';	// the page does not scroll while the Earth is dragged
		canvas.addEventListener('pointerdown', e => {
			this.stopMotion();
			this.pointerDown = [e.clientX, e.clientY];
			this.drag = {point: this.grabPoint(e)};
			canvas.setPointerCapture(e.pointerId);
			this.setHovered(null);
		});
		canvas.addEventListener('pointermove', e => {
			if(this.drag){
				this.dragTo(e);
			} else {
				this.hover(e);
			}
		});
		const release = e => {
			if(!this.drag) return;
			this.drag = null;
			canvas.releasePointerCapture?.(e.pointerId);
			// a click, not the end of a drag
			if(this.pointerDown && Math.hypot(e.clientX - this.pointerDown[0], e.clientY - this.pointerDown[1]) < 5){
				const marker = this.pick(e);
				if(marker){
					this.onPick(marker);
				} else if(this.onPlacePick){
					const point = this.grabPoint(e, {onEarthOnly: true});
					if(point) this.onPlacePick(...vecToLatLon(point));
				}
			}
			this.pointerDown = null;
		};
		canvas.addEventListener('pointerup', release);
		canvas.addEventListener('pointercancel', release);
		canvas.addEventListener('pointerleave', () => { if(!this.drag) this.setHovered(null); });
		canvas.addEventListener('wheel', e => {
			e.preventDefault();
			this.stopMotion();
			// by the height above the surface: as fast near the ground as far away
			const height = (this.distance - EARTH_RADIUS) * Math.exp(e.deltaY * .0015);
			this.distance = THREE.MathUtils.clamp(EARTH_RADIUS + height, MIN_DISTANCE, MAX_DISTANCE);
		}, {passive: false});
	}

	stopMotion(){
		this.autoRotate = false;
		this.flight = null;
	}

	resize(){
		const w = this.container.clientWidth, h = this.container.clientHeight;
		if(!w || !h) return;
		this.renderer.setSize(w, h, false);
		this.camera.aspect = w / h;
		this.camera.updateProjectionMatrix();
	}

	/*
	 * dragging: the point of the Earth under the pointer (a unit vector) ; off the Earth, the nearest point of its
	 * outline, so that the drag goes on smoothly past the edge (or null, with onEarthOnly)
	 */
	grabPoint(e, {onEarthOnly = false} = {}){
		const r = this.renderer.domElement.getBoundingClientRect();
		const ndc = new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1);
		this.raycaster.setFromCamera(ndc, this.camera);
		const ray = this.raycaster.ray;
		const hit = ray.intersectSphere(new THREE.Sphere(new THREE.Vector3(), EARTH_RADIUS), new THREE.Vector3());
		if(hit) return hit.normalize();
		if(onEarthOnly) return null;
		return ray.closestPointToPoint(new THREE.Vector3(), new THREE.Vector3()).normalize();
	}

	// turn the camera (the Earth, its markers and paths stay put) so that the grabbed point comes under the pointer
	dragTo(e){
		const now = this.grabPoint(e);
		// turned by q, the camera sees the pointer's ray hit q·now: q takes now to the grabbed point
		const q = new THREE.Quaternion().setFromUnitVectors(now, this.drag.point);
		this.camera.position.applyQuaternion(q);
		this.camera.up.applyQuaternion(q);
		this.aim();
	}

	// look at the centre, the up vector kept square to the view (it turns with drags: north is not forced up)
	aim(){
		const dir = this.camera.position.clone().normalize();
		const up = this.camera.up.clone().addScaledVector(dir, -this.camera.up.dot(dir));
		this.camera.up.copy(up.lengthSq() > 1e-8 ? up.normalize() : new THREE.Vector3(0, 1, 0));
		this.camera.lookAt(0, 0, 0);
		// near plane: close enough for the ground right under the camera, far enough to keep depth precision
		const height = this.camera.position.length() - EARTH_RADIUS;
		const near = THREE.MathUtils.clamp(height * .5, 1e-5, .5);
		if(Math.abs(near - this.camera.near) > near * .1){
			this.camera.near = near;
			this.camera.far = this.camera.position.length() + EARTH_RADIUS;
			this.camera.updateProjectionMatrix();
		}
		this.camera.updateMatrixWorld();	// for picks and drags before the next frame
	}

	// every frame: smooth zoom, flight, slow turn
	tick(){
		const d = this.camera.position.length();
		if(Math.abs(d - this.distance) > 1e-7){
			this.camera.position.setLength(d + (this.distance - d) * .2);
		}
		this.fly();
		if(this.autoRotate && !this.drag){	// the camera goes west: the Earth turns eastwards under it, as it does
			const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -.0007);	// about a turn every 2.5 minutes, as before
			this.camera.position.applyQuaternion(q);
			this.camera.up.applyQuaternion(q);
		}
		this.aim();
	}

	// the equator (on the surface, under the paths) and the axis through the poles (inside the Earth: hidden)
	drawGuides(){
		const material = () => new LineMaterial({color: GUIDE_COLOR, linewidth: 1, transparent: true, opacity: GUIDE_OPACITY});
		const equator = [];
		for(let i = 0; i <= 360; i++){
			const a = THREE.MathUtils.degToRad(i);
			equator.push(Math.cos(a) * PATH_RADIUS, 0, -Math.sin(a) * PATH_RADIUS);
		}
		for(const positions of [equator, [0, -AXIS_HALF_LENGTH, 0, 0, AXIS_HALF_LENGTH, 0]]){
			const geometry = new LineGeometry();
			geometry.setPositions(positions);
			this.scene.add(new Line2(geometry, material()));
		}
	}

	/*
	 * a layer of markers (replacing the layer of that name): [{lat, lon, color (CSS), size (pixels, optional),
	 * ...anything onPick and label use}] ; size: of its dots, in pixels ; rim: a dark outline ; priority: where
	 * markers overlap, the highest is drawn on top and picked
	 */
	setMarkers(markers, {layer = 'default', size = 8, rim = true, priority = 0} = {}){
		const old = this.layers.get(layer);
		if(old?.points){
			this.scene.remove(old.points);
			old.points.geometry.dispose();
			old.points.material.dispose();
		}
		const entry = {markers, points: null, size, priority};
		this.layers.set(layer, entry);
		if(!markers.length) return;
		const positions = [], colors = [], sizes = [];
		const color = new THREE.Color();
		for(const m of markers){
			m.position = latLonToVec(m.lat, m.lon);
			positions.push(m.position.x * MARKER_RADIUS, m.position.y * MARKER_RADIUS, m.position.z * MARKER_RADIUS);
			color.setStyle(m.color || '#0f0').convertLinearToSRGB();	// the shader writes the colour as is
			colors.push(color.r, color.g, color.b);
			sizes.push(m.size ?? size);
		}
		const geometry = new THREE.BufferGeometry();
		geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
		geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
		geometry.setAttribute('markerSize', new THREE.Float32BufferAttribute(sizes, 1));
		const material = new THREE.ShaderMaterial({
			vertexShader: DOT_VERTEX, fragmentShader: DOT_FRAGMENT,
			uniforms: {pixelRatio: {value: this.renderer.getPixelRatio()}, rim: {value: rim}},
			depthTest: true, depthWrite: false,
		});
		const points = new THREE.Points(geometry, material);
		points.renderOrder = 10 + priority;	// higher layers drawn over lower ones
		entry.points = points;
		this.scene.add(points);
	}

	/*
	 * a path: [[lat, lon], ...] drawn as a line on the surface, hidden behind the Earth ; consecutive points far
	 * apart are joined along the great circle (the Earth's curve), not through it ; key: to remove it later (see
	 * clearPaths) ; width: in pixels
	 */
	addPath(points, {color = '#ffcc00', opacity = 1, key = null, width = PATH_WIDTH} = {}){
		const positions = [];
		let prev = null;
		for(const [lat, lon] of points){
			const v = latLonToVec(lat, lon);
			if(prev){
				const angle = prev.angleTo(v), n = Math.min(64, Math.ceil(angle / .01));	// a point every ~60 km
				for(let k = 1; k < n; k++){
					const w = prev.clone().lerp(v, k / n).normalize();
					positions.push(w.x * PATH_RADIUS, w.y * PATH_RADIUS, w.z * PATH_RADIUS);
				}
			}
			positions.push(v.x * PATH_RADIUS, v.y * PATH_RADIUS, v.z * PATH_RADIUS);
			prev = v;
		}
		if(positions.length < 6) return;
		const geometry = new LineGeometry();
		geometry.setPositions(positions);
		const line = new Line2(geometry, new LineMaterial({color, linewidth: width, transparent: opacity < 1, opacity}));
		line.computeLineDistances();
		line.userData.key = key;
		this.paths.add(line);
	}

	// remove the paths added with that key (all of them: undefined)
	clearPaths(key){
		for(const line of [...this.paths.children]){
			if(key === undefined || line.userData.key === key){
				line.geometry.dispose();
				line.material.dispose();
				this.paths.remove(line);
			}
		}
	}

	// turn the globe so that a place faces the camera, at once, north up (keeping the distance)
	lookAt(lat, lon){
		this.camera.position.copy(latLonToVec(lat, lon).multiplyScalar(this.camera.position.length()));
		this.camera.up.set(0, 1, 0);
		this.aim();
	}

	// the same, smoothly (and a little closer if far away)
	flyTo(lat, lon, {duration = 800} = {}){
		this.stopMotion();
		this.distance = Math.min(this.distance, 2.2);
		this.flight = {from: this.camera.position.clone().normalize(), to: latLonToVec(lat, lon), start: performance.now(), duration};
	}

	// one frame of flyTo: along the great circle between the two directions, easing in and out
	fly(){
		const f = this.flight;
		if(!f) return;
		const t = Math.min(1, (performance.now() - f.start) / f.duration), e = t * t * (3 - 2 * t);
		const angle = f.from.angleTo(f.to);
		let dir = f.to.clone();
		if(angle > 1e-6){
			const s = Math.sin(angle);
			dir = f.from.clone().multiplyScalar(Math.sin((1 - e) * angle) / s).add(f.to.clone().multiplyScalar(Math.sin(e * angle) / s));
		}
		this.camera.position.copy(dir.normalize().multiplyScalar(this.camera.position.length()));
		if(t >= 1) this.flight = null;
	}

	/*
	 * the marker under the pointer (or null): on screen, within its dot (and a few pixels), on the visible side of
	 * the Earth only ; where markers overlap, the highest priority, then the nearest to the pointer
	 */
	pick(e){
		const r = this.renderer.domElement.getBoundingClientRect();
		const x = e.clientX - r.left, y = e.clientY - r.top;
		const cam = this.camera.position;
		const v = new THREE.Vector3();
		let best = null, bestPriority = -Infinity, bestDistance = Infinity;
		for(const layer of this.layers.values()){
			if(layer.priority < bestPriority) continue;
			for(const m of layer.markers){
				if(m.position.dot(cam) <= EARTH_RADIUS) continue;	// beyond the horizon
				v.copy(m.position).multiplyScalar(MARKER_RADIUS).project(this.camera);
				const d = Math.hypot((v.x + 1) / 2 * r.width - x, (1 - v.y) / 2 * r.height - y);
				if(d > (m.size ?? layer.size) / 2 + PICK_SLACK) continue;
				if(layer.priority > bestPriority || d < bestDistance){
					best = m; bestPriority = layer.priority; bestDistance = d;
				}
			}
		}
		return best;
	}

	hover(e){
		const marker = this.pick(e);
		this.setHovered(marker);
		if(marker){
			const r = this.container.getBoundingClientRect();
			this.tooltip.style.left = `${e.clientX - r.left + 12}px`;
			this.tooltip.style.top = `${e.clientY - r.top}px`;
		}
	}

	setHovered(marker){
		if(marker === this.hovered) return;
		this.hovered = marker;
		this.renderer.domElement.style.cursor = marker ? 'pointer' : '';
		this.tooltip.hidden = !marker;
		if(marker) this.tooltip.innerHTML = this.label(marker);
	}
}
