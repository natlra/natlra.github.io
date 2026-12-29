import { buildField, traceStreamlines } from './wind-tunnel-flow.js?v=3';

let mesh;
let geometryRevision;
let field;

self.onmessage = ({ data }) => {
    try {
        if (data.positions) {
            mesh = data.positions;
            field = null;
        }
        if (!field || data.geometryRevision !== geometryRevision) {
            geometryRevision = data.geometryRevision;
            field = buildField(mesh, data.rotation, data.yOffset);
        }
        const flow = traceStreamlines(field, data.speed, data.viscosity, data.count);
        self.postMessage({ id: data.id, flow }, [flow.points.buffer, flow.pressure.buffer, flow.inlets.buffer]);
    } catch {
        self.postMessage({ id: data.id, error: 'The airflow preview could not be calculated for this model.' });
    }
};
