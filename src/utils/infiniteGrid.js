import { Mesh, PlaneGeometry, ShaderMaterial, DoubleSide } from 'three';

const vertexShader = `
varying vec2 vWorldPos;

void main() {
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPosition.xy;
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

const fragmentShader = `
varying vec2 vWorldPos;

uniform float uLogZoom;        // Log10 of world units visible (continuous)
uniform vec3 uGridColor;       // Grid line color
uniform float uFadeRadius;     // Radius from center at which grid starts fading
uniform vec2 uFadeCenter;      // Center point for the fade circle

// Anti-aliased grid line - returns 0-1 intensity
// lineWidth: 1.0 = normal, 2.0 = double thickness, etc.
float gridLine(vec2 coord, float scale, float lineWidth) {
    vec2 derivative = fwidth(coord / scale);
    vec2 grid = abs(fract(coord / scale - 0.5) - 0.5) / derivative;
    // Thicker lines by scaling down the grid distance
    grid /= lineWidth;
    float line = 1.0 - min(min(grid.x, grid.y), 1.0);
    return line;
}

// Compute opacity for a grid at a given log10 scale
// The grid should be visible when uLogZoom is near gridLogScale
float gridOpacity(float gridLogScale, float viewLogZoom) {
    // Distance from ideal viewing zoom for this grid
    // Grid at scale 100 (log=2) looks best when viewing ~100 units (logZoom≈2)
    float dist = abs(viewLogZoom - gridLogScale);

    // Full opacity from dist=0 to dist=1, then linear fade to zero at dist=2
    // This ensures 3 scales are always fully visible:
    // - current decade (dist ~0) = full
    // - one decade finer (dist ~1) = full
    // - one decade coarser (dist ~1) = full
    // Linear fade happens between dist 1 and 2
    float opacity = 1.0 - clamp(dist - 1.0, 0.0, 1.0);

    return opacity;
}

// Distance-based fade to prevent aliasing at grazing angles
// Centered on uFadeCenter (the object center), not origin
float distanceFade(vec2 worldPos) {
    float dist = length(worldPos - uFadeCenter);  // Distance from fade center
    // Solid within uFadeRadius, linear fade to 2x that radius
    return 1.0 - clamp((dist - uFadeRadius) / uFadeRadius, 0.0, 1.0);
}

void main() {
    // Distance fade for 3D viewing
    float dFade = distanceFade(vWorldPos);
    if (dFade < 0.01) discard;

    // Render many fixed power-of-10 scales from 0.001 to 1000000
    // Each scale's opacity is a CONTINUOUS function of uLogZoom
    // No floor(), round(), or fract() - completely smooth

    float alpha = 0.0;
    float baseAlpha = 0.4;

    // Loop through scales from 10^-2 to 10^9 (0.01mm to 1000km)
    // Internal units are mm, so: 1=1mm, 10=1cm, 1000=1m, 1000000=1km
    for (float exp = -2.0; exp <= 9.0; exp += 1.0) {
        float scale = pow(10.0, exp);
        float opacity = gridOpacity(exp, uLogZoom);

        // Skip if opacity is negligible (optimization)
        if (opacity > 0.01) {
            // Line width based on how much coarser this grid is than current view
            // Coarser grids (higher exp) get thicker lines
            float relativeScale = exp - uLogZoom;  // positive = coarser, negative = finer
            float lineWidth = 1.0 + max(0.0, relativeScale) * 0.5;  // 1.0 to ~2.5

            float line = gridLine(vWorldPos, scale, lineWidth);
            alpha = max(alpha, line * opacity * baseAlpha);
        }
    }

    // Apply distance fade
    alpha *= dFade;

    if (alpha < 0.01) discard;

    gl_FragColor = vec4(uGridColor, alpha);
}
`;

export class InfiniteGrid extends Mesh {

	constructor( options = {} ) {

		const size = options.size || 1000000;
		const geometry = new PlaneGeometry( size, size );

		const material = new ShaderMaterial( {
			vertexShader,
			fragmentShader,
			uniforms: {
				uLogZoom: { value: 2.0 },
				uGridColor: { value: options.color || { x: 0.5, y: 0.5, z: 0.5 } },
				uFadeRadius: { value: 100000.0 },  // Large default, set properly when DXF loads
				uFadeCenter: { value: { x: 0, y: 0 } }
			},
			transparent: true,
			side: DoubleSide,
			depthWrite: false,
			polygonOffset: true,
			polygonOffsetFactor: -1,
			polygonOffsetUnits: -1
		} );

		super( geometry, material );

		this.name = 'InfiniteGrid';
		this.frustumCulled = false;
		this.renderOrder = -1;

	}

	update( camera ) {

		let frustumWidth;

		if ( camera.isPerspectiveCamera ) {
			// For perspective, frustum width depends on distance.
			// Calculate visible width at the grid's Z plane.
			// Distance from camera to grid plane (local Z plane = position.z)
			// Assuming camera looks mostly towards the grid.
			// Ideally, use the distance to the target or distance to z=0.
			
			// Simple approx: distance to origin (or fade center?)
			// camera.position.z is vertical distance if looking down?
			// Boilerplate3D positions camera at (cx, cy, cz) looking at (cx, cy, 0).
			// So distance is roughly camera.position.z (assuming grid at 0).
			const dist = Math.abs( camera.position.z - this.position.z );
			const fovRad = camera.fov * Math.PI / 180;
			const height = 2 * dist * Math.tan( fovRad / 2 );
			frustumWidth = height * camera.aspect;
		} else {
			// Orthographic
			frustumWidth = ( camera.right - camera.left ) / camera.zoom;
		}

		const logZoom = Math.log10( frustumWidth );

		this.material.uniforms.uLogZoom.value = logZoom;

		// Grid stays fixed at origin - do not move

	}

	/**
	 * Set the fade radius for distance-based fade
	 * Call this once when DXF is loaded, based on DXF bounds
	 */
	setFadeRadius( radius ) {

		this.material.uniforms.uFadeRadius.value = radius;

	}

	/**
	 * Set the center point for the fade circle
	 */
	setFadeCenter( x, y ) {
		this.material.uniforms.uFadeCenter.value = { x, y };
	}

	setZPosition( z ) {

		this.position.z = z;

	}

	setColor( r, g, b ) {

		this.material.uniforms.uGridColor.value = { x: r, y: g, z: b };

	}

}
