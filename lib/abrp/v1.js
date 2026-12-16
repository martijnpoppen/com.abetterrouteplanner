const fetch = require('node-fetch');

// ABRP v1 telemetry, only for devices still on their v1 login. Iternio keeps
// v1 tokens working while users move to v2 by repairing their device.
// Remove once v1 is switched off.
const V1_SEND_URL = 'https://api.iternio.com/1/tlm/send';

function isNumber(value) {
    return typeof value === 'number' && Number.isFinite(value);
}

// The Flow card arguments are in v1 units already, so they go as they are.
function buildV1Tlm(args, now = new Date()) {
    const tlm = { utc: Math.floor(now.getTime() / 1000) };

    for (const key of ['soc', 'power', 'speed', 'lat', 'lon', 'odometer', 'est_battery_range']) {
        if (isNumber(args[key])) tlm[key] = args[key];
    }
    for (const key of ['is_charging', 'is_parked']) {
        if (typeof args[key] === 'boolean') tlm[key] = args[key];
    }

    return tlm;
}

async function sendTelemetryV1({ token, apiKey, args }) {
    const query = new URLSearchParams({ api_key: apiKey, token });
    const response = await fetch(`${V1_SEND_URL}?${query.toString()}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ tlm: buildV1Tlm(args) })
    });

    if (!response.ok) {
        const text = (await response.text()).trim().slice(0, 200);
        const error = new Error(`ABRP API error: ${text || `${response.status} ${response.statusText}`}`);
        error.statusCode = response.status;
        throw error;
    }

    return true;
}

module.exports = { buildV1Tlm, sendTelemetryV1 };
