import { buildField, traceStreamlines } from './wind-tunnel-flow.js?v=8';

let mesh;
let wheelSet;
let geometryRevision;
let field;
let originalField;

self.onmessage = ({ data }) => {
    try {
        if (data.positions) {
            mesh = data.positions;
            wheelSet = data.wheelSet;
            field = null;
            originalField = null;
        }
        if (!field || data.geometryRevision !== geometryRevision) {
            geometryRevision = data.geometryRevision;
            const { road, turbulence } = data;
            field = data.unrotated && originalField?.road === road && originalField.turbulence === turbulence
                ? originalField
                : buildField(mesh, data.rotation, data.yOffset, data.metersPerUnit, data.referenceLength,
                    { road, turbulence, rolling: road ? wheelSet : null });
            if (data.unrotated) originalField = field;
        }
        const flow = traceStreamlines(field, data.count, progress => {
            self.postMessage({ id: data.id, progress });
        }, preview => {
            self.postMessage({ id: data.id, preview }, [preview.points.buffer, preview.pressure.buffer, preview.inlets.buffer]);
        });
        self.postMessage({ id: data.id, flow }, [flow.points.buffer, flow.pressure.buffer, flow.inlets.buffer]);
    } catch {
        self.postMessage({ id: data.id, error: 'The airflow preview could not be calculated for this model.' });
    }
};
