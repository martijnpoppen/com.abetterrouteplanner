// Turns the "Send live data to ABRP" Flow card arguments, which keep the v1
// units users already have in their Flows, into an ABRP v2 telemetry point
// (POST /2/app/tlm/{vehicle_id}).
//
// v2 puts the unit in the key and a time on every value, e.g.
// { "provider": "HOMEY", "soc": { "frac": 0.55, "time": "2026-12-15T10:00:00.000Z" } }

// Source of the data as ABRP shows it. TODO: confirm the value with Iternio.
const PROVIDER = 'HOMEY';

function isNumber(value) {
    return typeof value === 'number' && Number.isFinite(value);
}

function buildTelemetryPoint(args, now = new Date()) {
    const time = now.toISOString();
    const point = { provider: PROVIDER };

    // v1: State of Charge in %; v2: fraction.
    if (isNumber(args.soc)) point.soc = { frac: args.soc / 100, time };
    // v1: kW, positive = output, negative = charging; v2: W, same sign.
    if (isNumber(args.power)) point.power = { w: args.power * 1000, time };
    // v1: km/h; v2: m/s.
    if (isNumber(args.speed)) point.speed = { ms: args.speed / 3.6, time };
    // v1: km; v2: m.
    if (isNumber(args.odometer)) point.odometer = { m: args.odometer * 1000, time };
    if (isNumber(args.est_battery_range)) point.estimatedBatteryRange = { m: args.est_battery_range * 1000, time };

    if (isNumber(args.lat) && isNumber(args.lon)) {
        point.location = { lat: args.lat, long: args.lon, time };
    }

    // v1 sent is_charging as a boolean; v2 has a charging state. The card
    // doesn't say AC or DC, so charging is sent as CHARGING_UNKNOWN.
    if (typeof args.is_charging === 'boolean') {
        point.chargingState = { state: args.is_charging ? 'CHARGING_UNKNOWN' : 'NOT_CHARGING', time };
    }

    // v2 has the gear instead of is_parked. Only "parked" is known for sure:
    // not parked could be any gear, so nothing is sent then.
    if (args.is_parked === true) {
        point.drivingState = { state: 'PARK', time };
    }

    return point;
}

module.exports = { buildTelemetryPoint, PROVIDER };
