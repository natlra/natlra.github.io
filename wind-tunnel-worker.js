import { buildField, traceStreamlines } from './wind-tunnel-flow.js';

let mesh;
let angle;
let field;

self.onmessage = ({ data }) => {
    try {
        if (data.positions) {
            mesh = data.positions;
            field = null;
        }
        if (!field || data.angle !== angle) {
            angle = data.angle;
            field = buildField(mesh, angle);
        }
        const flow = traceStreamlines(field, data.speed, data.viscosity);
        self.postMessage({ id: data.id, flow }, [flow.points.buffer, flow.inlets.buffer]);
    } catch {
        self.postMessage({ id: data.id, error: 'The airflow preview could not be calculated for this model.' });
    }
};
