import { buildField, traceStreamlines } from './wind-tunnel-flow.js?v=5';

let mesh;
let geometryRevision;
let field;
let originalField;

self.onmessage = ({ data }) => {
    try {
        if (data.positions) {
            mesh = data.positions;
            field = null;
            originalField = null;
        }
        if (!field || data.geometryRevision !== geometryRevision) {
            geometryRevision = data.geometryRevision;
            field = data.unrotated && originalField
                ? originalField
                : buildField(mesh, data.rotation, data.yOffset, data.metersPerUnit, data.referenceLength);
            if (data.unrotated) originalField = field;
        }
        const flow = traceStreamlines(field, data.count, progress => {
            self.postMessage({ id: data.id, progress });
        });
        self.postMessage({ id: data.id, flow }, [flow.points.buffer, flow.pressure.buffer, flow.inlets.buffer]);
    } catch {
        self.postMessage({ id: data.id, error: 'The airflow preview could not be calculated for this model.' });
    }
};
