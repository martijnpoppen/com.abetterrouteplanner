const Homey = require('homey');
const { OAuth2Driver } = require('homey-oauth2app');

module.exports = class mainDriver extends OAuth2Driver {
    async onOAuth2Init() {
        this.homey.app.log('[Driver] - init', this.id);
        this.homey.app.log(`[Driver] - version`, Homey.manifest.version);
    }

    async onPairListDevices({ oAuth2Client }) {
        try {
            const vehicles = await oAuth2Client.getVehicles();
            this.homey.app.log(`[Driver] - Found ${vehicles.length} vehicle(s) in the ABRP garage`);

            return vehicles.map((vehicle) => ({
                name: vehicleName(vehicle),
                data: {
                    id: vehicle.id
                },
                settings: {
                    vehicle_typecode: vehicle.typecode || ''
                }
            }));
        } catch (error) {
            this.homey.app.log('[Driver] - Error in onPairListDevices:', error.message || error);
            throw new Error(`Failed to retrieve vehicles: ${error.message || error}`);
        }
    }
};

// The owner's nickname, else the model name as ABRP shows it.
function vehicleName(vehicle) {
    if (typeof vehicle.name === 'string' && vehicle.name.trim()) {
        return vehicle.name.trim();
    }

    // e.g. "Rivian R1S 2021-2024 Large Pack Performance": make, model, years, trim.
    const model = vehicle.model || {};
    const label = [model.manufacturer, model.model, model.years, model.title].filter(Boolean).join(' ');
    return label || `ABRP vehicle ${vehicle.id}`;
}
