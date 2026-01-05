/**
 * Core module - Single source of truth geometry model
 */

export { GeometryModel } from './GeometryModel.js';
export { DxfModelAdapter } from './DxfModelAdapter.js';
export { ModelRenderer } from './ModelRenderer.js';
export { ModelExporter, ACI_COLORS } from './ModelExporter.js';

// CSG Operations
export {
	CsgOp,
	booleanOperation,
	offsetShapes,
	subtract,
	union,
	intersect,
	shapeToFlattenPolygon,
	flattenPolygonToShapes,
	modelToFlattenPolygon,
	clipLinesAgainstShapes,
	linesToPolylineShapes,
	strokeLines
} from './CsgOperations.js';
