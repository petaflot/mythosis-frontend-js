// vim: noet ts=4 number
/*
 * a globe (Three.js) with markers at places given by latitude and longitude: the Bestiary's map of birthplaces.
 * Scene, controls and Earth layer adapted from geosplit (src/main.js, src/map.js), without its geodesic subdivisions.
 * The Earth texture is NASA's Blue Marble (January 2004), served from static/maps ; a rough drawn Earth stands in
 * while it loads, or if it cannot be.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const EARTH_RADIUS = 1;
const MARKER_RADIUS = 1.012;	// just above the surface

/*
 * position on the unit sphere matching Three.js' SphereGeometry texture mapping (equirectangular, u = 0 at -180°):
 * longitude 0 is +x, longitude +90° (east) is -z
 */
export function latLonToVec(lat, lon){
	const p = THREE.MathUtils.degToRad(lat), l = THREE.MathUtils.degToRad(lon), c = Math.cos(p);
	return new THREE.Vector3(c * Math.cos(l), Math.sin(p), -c * Math.sin(l));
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

export class Globe {
	/*
	 * container: element the canvas fills ; textureUrl: equirectangular Earth image ;
	 * onPick(marker): a marker was clicked ; label(marker): its hover text (HTML)
	 */
	constructor(container, {textureUrl, onPick = () => {}, label = () => ''} = {}){
		this.container = container;
		this.onPick = onPick;
		this.label = label;
		this.markers = [];
		this.hovered = -1;

		this.scene = new THREE.Scene();
		this.scene.background = new THREE.Color(0x000000);
		this.camera = new THREE.PerspectiveCamera(45, 1, .01, 100);
		this.camera.position.set(0, 0, 3.2);
		this.renderer = new THREE.WebGLRenderer({antialias: true});
		this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
		this.renderer.outputColorSpace = THREE.SRGBColorSpace;
		container.appendChild(this.renderer.domElement);

		this.controls = new OrbitControls(this.camera, this.renderer.domElement);
		this.controls.enableDamping = true;
		this.controls.enablePan = false;
		this.controls.minDistance = 1.25;
		this.controls.maxDistance = 8;
		this.controls.rotateSpeed = .5;
		this.controls.autoRotate = true;	// until the first interaction
		this.controls.autoRotateSpeed = .4;
		this.controls.addEventListener('start', () => { this.controls.autoRotate = false; });

		this.earth = new THREE.Mesh(
			new THREE.SphereGeometry(EARTH_RADIUS, 128, 64),
			new THREE.MeshBasicMaterial({map: fallbackEarthTexture()})
		);
		this.scene.add(this.earth);
		if(textureUrl){
			new THREE.TextureLoader().load(textureUrl, tex => {
				tex.colorSpace = THREE.SRGBColorSpace;
				tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
				const old = this.earth.material.map;
				this.earth.material.map = tex;
				this.earth.material.needsUpdate = true;
				old.dispose();
			}, undefined, err => console.warn("globe texture could not be loaded, keeping the drawn one:", err));
		}

		this.markerMesh = null;
		this.tooltip = document.createElement('div');
		this.tooltip.className = 'globe-tooltip';
		this.tooltip.hidden = true;
		container.appendChild(this.tooltip);

		this.raycaster = new THREE.Raycaster();
		this.pointer = new THREE.Vector2();
		this.pointerDown = null;
		const canvas = this.renderer.domElement;
		canvas.addEventListener('pointermove', e => this.hover(e));
		canvas.addEventListener('pointerleave', () => this.setHovered(-1));
		canvas.addEventListener('pointerdown', e => { this.pointerDown = [e.clientX, e.clientY]; });
		canvas.addEventListener('pointerup', e => {	// a click, not the end of a drag
			if(this.pointerDown && Math.hypot(e.clientX - this.pointerDown[0], e.clientY - this.pointerDown[1]) < 5){
				const i = this.pick(e);
				if(i >= 0) this.onPick(this.markers[i]);
			}
			this.pointerDown = null;
		});

		new ResizeObserver(() => this.resize()).observe(container);
		this.resize();
		const loop = () => { this.controls.update(); this.renderer.render(this.scene, this.camera); requestAnimationFrame(loop); };
		loop();
	}

	resize(){
		const w = this.container.clientWidth, h = this.container.clientHeight;
		if(!w || !h) return;
		this.renderer.setSize(w, h, false);
		this.camera.aspect = w / h;
		this.camera.updateProjectionMatrix();
	}

	/*
	 * markers: [{lat, lon, color (CSS), size (1: the smallest), ...anything onPick and label use}]
	 */
	setMarkers(markers){
		this.markers = markers;
		if(this.markerMesh){
			this.scene.remove(this.markerMesh);
			this.markerMesh.geometry.dispose();
			this.markerMesh.material.dispose();
			this.markerMesh = null;
		}
		if(!markers.length) return;
		const mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 12, 8), new THREE.MeshBasicMaterial({color: 0xffffff}), markers.length);
		const o = new THREE.Object3D();
		markers.forEach((m, i) => {
			m.position = latLonToVec(m.lat, m.lon);
			o.position.copy(m.position).multiplyScalar(MARKER_RADIUS);
			o.scale.setScalar(.008 * Math.sqrt(m.size || 1));
			o.updateMatrix();
			mesh.setMatrixAt(i, o.matrix);
			mesh.setColorAt(i, new THREE.Color(m.color || '#0f0'));
		});
		mesh.instanceMatrix.needsUpdate = true;
		mesh.instanceColor.needsUpdate = true;
		this.markerMesh = mesh;
		this.scene.add(mesh);
	}

	// turn the globe so that a place faces the camera (keeping the distance)
	lookAt(lat, lon){
		this.camera.position.copy(latLonToVec(lat, lon).multiplyScalar(this.camera.position.length()));
		this.camera.lookAt(0, 0, 0);
		this.controls.update();
	}

	// the marker under the pointer, on the visible side of the Earth only (index, or -1)
	pick(e){
		if(!this.markerMesh) return -1;
		const r = this.renderer.domElement.getBoundingClientRect();
		this.pointer.set((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1);
		this.raycaster.setFromCamera(this.pointer, this.camera);
		const earthHit = this.raycaster.intersectObject(this.earth, false)[0];
		for(const hit of this.raycaster.intersectObject(this.markerMesh, false)){
			if(!earthHit || hit.distance <= earthHit.distance + .02) return hit.instanceId;
		}
		return -1;
	}

	hover(e){
		const i = this.pick(e);
		this.setHovered(i);
		if(i >= 0){
			const r = this.container.getBoundingClientRect();
			this.tooltip.style.left = `${e.clientX - r.left + 12}px`;
			this.tooltip.style.top = `${e.clientY - r.top}px`;
		}
	}

	setHovered(i){
		if(i === this.hovered) return;
		this.hovered = i;
		this.renderer.domElement.style.cursor = i >= 0 ? 'pointer' : '';
		this.tooltip.hidden = i < 0;
		if(i >= 0) this.tooltip.innerHTML = this.label(this.markers[i]);
	}
}
