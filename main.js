/** 
 * @module three-dxf-viewer 
 * @description DXF viewer made using [dxf parser](https://github.com/skymakerolof/dxf) and [threejs](https://github.com/mrdoob/three.js/). 
 * It generates a threejs object that can be used in any scene. It also has some utility classes such as a merger and a snap helper.
*/

import { DXFViewer } from './src/dxfViewer';
import { Merger } from './src/utils/merger';
import { SnapsHelper } from './src/utils/snapsHelper';
import { Hover } from './src/utils/hover';
import { Select } from './src/utils/select';
import { CADControls } from './src/utils/cadControls';
import { DXFExtruder, ExtrusionError } from './src/utils/dxfExtruder';
import { InfiniteGrid } from './src/utils/infiniteGrid';
import { UNITS } from './src/entities/baseEntity/eUnit';

/**
 * @property {class} DXFViewer Main viewer object
 * @property {class} Merger utility
 * @property {class} SnapsHelper utility
 * @property {class} DXFExtruder utility for extruding 2D DXF profiles into 3D geometry
 * @property {class} InfiniteGrid multi-scale infinite grid utility
 */
export {
	DXFViewer,
	Merger,
	SnapsHelper,
	Hover,
	Select,
	CADControls,
	DXFExtruder,
	ExtrusionError,
	InfiniteGrid,
	UNITS
};