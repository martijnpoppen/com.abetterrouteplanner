const { OAuth2Device } = require('homey-oauth2app');
const { sleep, getCurrentDatetime } = require('../../lib/helpers');
const { buildTelemetryPoint } = require('../../lib/abrp/telemetry');
const { sendTelemetryV1 } = require('../../lib/abrp/v1');

const REPAIR_MESSAGE = 'Please repair this device to log in to ABRP again';
const MIGRATE_WARNING = 'ABRP has a new login. Please repair this device to switch to it.';

module.exports = class mainDevice extends OAuth2Device {
    async onOAuth2Init() {
        try {
            this.homey.app.log('[Device] - init =>', this.getName());

            await this.checkCapabilities();

            if (this.hasV2Login()) {
                await this.unsetWarning().catch(this.error);
                await this.unsetStoreValue('v2MigrationNotified').catch(this.error);
            } else {
                // Paired before the ABRP v2 login: keeps working on v1 until
                // the user repairs the device, which moves it to v2 in place
                // (ABRP vehicle IDs are the same in v1 and v2).
                this.homey.app.log(`[Device] ${this.getName()} - v1 login, asking for a repair`);
                await this.setWarning(MIGRATE_WARNING).catch(this.error);
                await this.notifyV2Migration();
            }

            await this.setAvailable();
        } catch (error) {
            this.homey.app.log(`[Device] ${this.getName()} - OnInit Error`, error);
        }
    }

    // v2 logins come with a refresh token, v1 logins never do.
    hasV2Login() {
        const token = this.oAuth2Client && this.oAuth2Client.getToken();
        return !!(token && token.refresh_token);
    }

    // One timeline notification per device, so users who don't follow the
    // forum still learn about the repair.
    async notifyV2Migration() {
        if (this.getStoreValue('v2MigrationNotified')) return;

        try {
            await this.homey.notifications.createNotification({
                excerpt: `ABRP has a new login. Please repair **${this.getName()}** (device settings > Repair) to keep sending data to ABRP.`
            });
            await this.setStoreValue('v2MigrationNotified', true);
        } catch (error) {
            this.homey.app.log(`[Device] ${this.getName()} - notification failed:`, error.message || error);
        }
    }

    async onCapability_Send(params) {
        const v2 = this.hasV2Login();

        try {
            if (v2) {
                const point = buildTelemetryPoint(params);
                this.homey.app.log(`[Device] ${this.getName()} - onCapability_Send (v2)`, Object.keys(point));
                await this.oAuth2Client.sendTelemetry(this.getData().id, point);
            } else {
                const token = this.oAuth2Client && this.oAuth2Client.getToken();
                if (!token || !token.access_token) throw Object.assign(new Error(REPAIR_MESSAGE), { statusCode: 401 });

                this.homey.app.log(`[Device] ${this.getName()} - onCapability_Send (v1)`);
                await sendTelemetryV1({ token: token.access_token, apiKey: this.oAuth2Client.constructor.API_KEY, args: params });
            }

            await this.setCapabilityValue('updated_at', getCurrentDatetime()).catch(this.error);
            if (!this.getAvailable()) await this.setAvailable().catch(this.error);

            return true;
        } catch (error) {
            this.homey.app.log(`[Device] ${this.getName()} - send failed:`, error.message);

            // 401 (and 403 on v1): the login is gone, only a repair helps.
            if (error.statusCode === 401 || (!v2 && error.statusCode === 403) || /repair/i.test(error.message)) {
                await this.setUnavailable(REPAIR_MESSAGE).catch(this.error);
                throw new Error(REPAIR_MESSAGE);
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
