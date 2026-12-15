const { OAuth2Device } = require('homey-oauth2app');
const { sleep, getCurrentDatetime } = require('../../lib/helpers');
const { buildTelemetryPoint } = require('../../lib/abrp/telemetry');

const REPAIR_MESSAGE = 'Please repair this device to log in to ABRP again';

module.exports = class mainDevice extends OAuth2Device {
    async onOAuth2Init() {
        try {
            this.homey.app.log('[Device] - init =>', this.getName());

            await this.checkCapabilities();

            // Devices paired before the ABRP v2 login hold a v1 token, which
            // the v2 API rejects and which can't be refreshed.
            if (!this.hasV2Login()) {
                this.homey.app.log(`[Device] ${this.getName()} - v1 login, repair needed`);
                await this.setUnavailable(REPAIR_MESSAGE);
                return;
            }

            await this.setAvailable();
        } catch (error) {
            this.homey.app.log(`[Device] ${this.getName()} - OnInit Error`, error);
        }
    }

    hasV2Login() {
        const token = this.oAuth2Client && this.oAuth2Client.getToken();
        return !!(token && token.refresh_token);
    }

    async onCapability_Send(params) {
        if (!this.hasV2Login()) {
            await this.setUnavailable(REPAIR_MESSAGE).catch(this.error);
            throw new Error(REPAIR_MESSAGE);
        }

        const vehicleId = this.getData().id;
        const point = buildTelemetryPoint(params);

        try {
            this.homey.app.log(`[Device] ${this.getName()} - onCapability_Send`, Object.keys(point));

            await this.oAuth2Client.sendTelemetry(vehicleId, point);

            await this.setCapabilityValue('updated_at', getCurrentDatetime()).catch(this.error);
            if (!this.getAvailable()) await this.setAvailable().catch(this.error);

            return true;
        } catch (error) {
            this.homey.app.log(`[Device] ${this.getName()} - send failed:`, error.message);

            // 401 means the refresh failed too: the login is gone.
            if (error.statusCode === 401 || /repair/i.test(error.message)) {
                await this.setUnavailable(REPAIR_MESSAGE).catch(this.error);
            }

            throw new Error(error.message);
        }
    }

    // ------------- Capabilities -------------
    async checkCapabilities() {
        const driverManifest = this.driver.manifest;
        let driverCapabilities = driverManifest.capabilities;
        const deviceCapabilities = this.getCapabilities();

        this.homey.app.log(`[Device] ${this.getName()} - checkCapabilities for`, driverManifest.id);
        this.homey.app.log(`[Device] ${this.getName()} - Found capabilities =>`, deviceCapabilities);


        await this.updateCapabilities(driverCapabilities, deviceCapabilities);

        return;
    }

    async updateCapabilities(driverCapabilities, deviceCapabilities) {
        try {
            const newC = driverCapabilities.filter((d) => !deviceCapabilities.includes(d));
            const oldC = deviceCapabilities.filter((d) => !driverCapabilities.includes(d));

            this.homey.app.log(`[Device] ${this.getName()} - Got old capabilities =>`, oldC);
            this.homey.app.log(`[Device] ${this.getName()} - Got new capabilities =>`, newC);

            oldC.forEach((c) => {
                this.homey.app.log(`[Device] ${this.getName()} - updateCapabilities => Remove `, c);
                this.removeCapability(c).catch(e => this.homey.app.log(e));
            });
            await sleep(2000);
            newC.forEach((c) => {
                this.homey.app.log(`[Device] ${this.getName()} - updateCapabilities => Add `, c);
                this.addCapability(c).catch(e => this.homey.app.log(e));
            });
            await sleep(2000);
        } catch (error) {
            this.homey.app.log(error);
        }
    }
};
