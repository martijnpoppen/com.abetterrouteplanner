const { OAuth2Token } = require('homey-oauth2app');

// OAuth2Token that also keeps the OIDC id_token, so the session can be named
// after the ABRP account and survives an app restart.
module.exports = class AbrpToken extends OAuth2Token {
    constructor({ id_token, ...props }) {
        super(props);
        this.id_token = id_token || null;
    }

    toJSON() {
        return {
            ...super.toJSON(),
            id_token: this.id_token
        };
    }
};
