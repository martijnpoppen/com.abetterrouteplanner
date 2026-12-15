const Homey = require('homey');
const crypto = require('crypto');
const fetch = require('node-fetch');
const { OAuth2Client, OAuth2Error } = require('homey-oauth2app');
const AbrpToken = require('./abrpToken');

// ABRP v2: OIDC login on accounts.abetterrouteplanner.com with PKCE (public
// client, no client secret), API calls on api.iternio.com/2 with the partner
// API key in X-API-KEY and the user's access token in X-ABRP-SESSION.
module.exports = class abrpOAuth2Client extends OAuth2Client {
    static CLIENT_ID = 'homey';
    static CLIENT_SECRET = '';
    static API_URL = 'https://api.iternio.com/2';
    static TOKEN_URL = 'https://accounts.abetterrouteplanner.com/token';
    static AUTHORIZATION_URL = 'https://accounts.abetterrouteplanner.com/authorize';
    // Naming any resource scope drops ABRP's default bundle, so list every one used.
    static SCOPES = ['openid', 'profile', 'email', 'offline_access', 'veh:read', 'tlm:read', 'tlm:write'];
    static TOKEN = AbrpToken;

    static get API_KEY() {
        return Homey.env.ABRP_API_KEY || Homey.env.CLIENT_SECRET;
    }

    // ---------- PKCE login ----------

    onHandleAuthorizationURL({ scopes, state } = {}) {
        // One verifier per authorization URL. Pairing and repair call
        // getTokenByCode on this same client instance, so it stays in memory.
        this._codeVerifier = base64url(crypto.randomBytes(32));
        const codeChallenge = base64url(crypto.createHash('sha256').update(this._codeVerifier).digest());

        const query = new URLSearchParams({
            state,
            client_id: this._clientId,
            response_type: 'code',
            scope: this.onHandleAuthorizationURLScopes({ scopes }),
            redirect_uri: this._redirectUrl,
            code_challenge: codeChallenge,
            code_challenge_method: 'S256'
        });

        return `${this._authorizationUrl}?${query.toString()}`;
    }

    async onGetTokenByCode({ code }) {
        if (!this._codeVerifier) {
            throw new OAuth2Error('Login session expired, please try again');
        }

        const body = new URLSearchParams({
            grant_type: 'authorization_code',
            client_id: this._clientId,
            code,
            redirect_uri: this._redirectUrl,
            code_verifier: this._codeVerifier
        });
        this._codeVerifier = null;

        this._token = await this._requestToken(body, 'login');
        return this.getToken();
    }

    async onRefreshToken() {
        const token = this.getToken();
        if (!token || !token.isRefreshable()) {
            throw new OAuth2Error('Please repair the device to log in to ABRP again');
        }

        const body = new URLSearchParams({
            grant_type: 'refresh_token',
            client_id: this._clientId,
            refresh_token: token.refresh_token
        });

        // Keep the old refresh_token and id_token when the response leaves them out.
        try {
            this._token = await this._requestToken(body, 'refresh', token);
        } catch (error) {
            if (error.statusCode >= 400 && error.statusCode < 500) {
                // Refresh token revoked or expired: only a new login helps.
                throw withStatus(new OAuth2Error(`Please repair the device to log in to ABRP again (${error.message})`), 401);
            }
            throw error;
        }
        this.save();

        return this.getToken();
    }

    async _requestToken(body, what, previous = null) {
        const response = await fetch(this._tokenUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
            body
        });
        const json = await parseJson(response);

        if (!response.ok || !json || !json.access_token) {
            const message = errorText(json) || `${response.status} ${response.statusText}`;
            this.log(`[OAuth2] ${what} failed: ${message}`);
            throw withStatus(new OAuth2Error(`ABRP ${what} failed: ${message}`), response.status);
        }

        return new AbrpToken({
            ...(previous ? previous.toJSON() : {}),
            ...json
        });
    }

    async onGetOAuth2SessionInformation() {
        // One session per ABRP account: re-pairing the same account reuses it.
        const claims = decodeJwt(this.getToken() && this.getToken().id_token);
        if (claims && claims.sub) {
            return { id: `abrp-${claims.sub}`, title: claims.name || claims.email || null };
        }

        return super.onGetOAuth2SessionInformation();
    }

    // ---------- v2 requests ----------

    async onRequestHeaders({ headers }) {
        const token = this.getToken();
        if (!token) {
            throw new OAuth2Error('Missing Token');
        }

        return {
            Accept: 'application/json',
            ...headers,
            'X-API-KEY': this.constructor.API_KEY,
            'X-ABRP-SESSION': token.access_token
        };
    }

    async onHandleNotOK({ body, status, statusText }) {
        const message = errorText(body) || (typeof body === 'string' && body.trim()) || `${status} ${statusText}`;
        return withStatus(new OAuth2Error(`ABRP API error: ${message}`), status);
    }

    // The caller's garage, shared vehicles included.
    async getVehicles() {
        const vehicles = await this.get({ path: '/abrp/me/vehicles', query: { include: 'shared' } });
        if (!Array.isArray(vehicles)) {
            throw new OAuth2Error('Unexpected vehicle list from ABRP');
        }

        return vehicles;
    }

    // Latest telemetry of one vehicle (needs tlm:read).
    async getTelemetry(vehicleId) {
        return this.get({ path: `/tlm/${encodeURIComponent(vehicleId)}` });
    }

    // Send one telemetry point (needs tlm:write). Body: see lib/abrp/telemetry.js.
    async sendTelemetry(vehicleId, point) {
        return this.post({ path: `/app/tlm/${encodeURIComponent(vehicleId)}`, json: point });
    }
};

// OAuth2Error has no status code of its own; the device uses it to spot a lost login.
function withStatus(error, statusCode) {
    error.statusCode = statusCode;
    return error;
}

function base64url(buffer) {
    return buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// Reads claims from the id_token without verifying it: it comes straight from
// the token endpoint over TLS and is only used to name the session.
function decodeJwt(jwt) {
    try {
        return JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8'));
    } catch (err) {
        return null;
    }
}

async function parseJson(response) {
    try {
        return JSON.parse(await response.text());
    } catch (err) {
        return null;
    }
}

function errorText(body) {
    if (!body || typeof body !== 'object') return null;
    return body.error_description || body.message || body.detail || (typeof body.error === 'string' ? body.error : null);
}
