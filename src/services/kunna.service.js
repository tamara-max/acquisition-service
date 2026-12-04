const KUNNA_URL = process.env.KUNNA_URL;
const TOKEN = process.env.TOKEN;
const ALIAS = process.env.KUNNA_ALIAS;

const DIA_MS = 24 * 60 * 60 * 1000;

// TODO 1: Obtener los datos desde KUNNA.
// Primero hay que ver el rango de fechas que vamos a pedir:
// si es antes de las 23 predecimos hoy y si es posterior predecimos mañana.
function getTimeRange() {
    const now = new Date();
    const extra = now.getHours() >= 23 ? 1 : 0;

    // Fecha objetivo a las 00:00 UTC
    const predictionDate = new Date(Date.UTC(
        now.getFullYear(), now.getMonth(), now.getDate() + extra
    ));

    // Final exclusivo del intervalo y tres días hacia atrás
    const timeEnd = new Date(predictionDate);
    const timeStart = new Date(timeEnd.getTime() - 3 * DIA_MS);

    return { timeStart, timeEnd, predictionDate };
}

// TODO 1: Conectar con KUNNA usando la función fetch.
async function fetchKunna(timeStart, timeEnd) {
    const response = await fetch(KUNNA_URL, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'x-token-open-api': TOKEN
        },
        body: JSON.stringify({
            time_range: {
                start: timeStart.toISOString(),
                end: timeEnd.toISOString()
            },
            aggregation: {
                operations: 'sum',
                interval_minutes: 1440,
                group_by: 'device_id'
            },
            filters: [
                { field: 'device_id', values: [ALIAS] },
                { field: 'magnitude', values: ['electricityfacility'] }
            ],
            export_format: 'json'
        })
    });

    if (!response.ok) {
        throw new Error(`KUNNA_BAD_STATUS:${response.status}`);
    }

    return response.json();
}

// TODO 2: Procesar los datos recibidos.
function processMeasurements(data) {
    // Extraer los registros de la respuesta.
    const records = data?.data?.records;
    if (!Array.isArray(records)) {
        throw new Error('KUNNA_INVALID_RESULT');
    }

    // Transformar los registros.
    const measurements = records.map(r => ({
        timestamp: r.timestamp,
        consumption: r.value
    }));

    // Ordenar cronológicamente, del más reciente al más antiguo.
    measurements.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

    // Validar que tenemos los tres días necesarios.
    const latest = measurements.slice(0, 3);
    const days = new Set(latest.map(m => m.timestamp.slice(0, 10)));

    if (days.size !== 3 || !latest.every(m => Number.isFinite(m.consumption))) {
        throw new Error('KUNNA_NOT_ENOUGH_DATA');
    }

    // Devolver las medidas procesadas.
    return latest;
}

// TODO 3: Construir el vector de siete features.
function buildFeatures(measurements, predictionDate) {
    return [
        measurements[0].consumption,             // 0: consumo_t
        measurements[1].consumption,             // 1: consumo_t-1
        measurements[2].consumption,             // 2: consumo_t-2
        predictionDate.getUTCHours(),            // 3: hora (0-23)
        (predictionDate.getUTCDay() + 6) % 7,    // 4: día de la semana (lunes = 0)
        predictionDate.getUTCMonth() + 1,        // 5: mes (1-12)
        predictionDate.getUTCDate()              // 6: día del mes (1-31)
    ];
}

async function acquireSample() {
    const { timeStart, timeEnd, predictionDate } = getTimeRange();

    // TODO 1: Obtener los datos desde KUNNA.
    const data = await fetchKunna(timeStart, timeEnd);

    // TODO 2: Procesar los datos recibidos.
    const measurements = processMeasurements(data);

    // TODO 3: Construir el vector de siete features.
    const features = buildFeatures(measurements, predictionDate);

    // TODO 4: Devolver el vector (junto con los datos para guardarlo en MongoDB).
    return {
        source: 'KUNNA',
        deviceId: ALIAS,
        magnitude: 'electricityfacility',
        metric: 'kWh',
        timeStart,
        timeEnd,
        predictionDate,
        measurements,
        features,
        featureCount: features.length
    };
}

module.exports = {
    acquireSample
};