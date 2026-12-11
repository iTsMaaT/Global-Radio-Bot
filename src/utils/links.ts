import config from "./config/configUtils";

/**
 * Links configured for a public instance (config.jsonc): support server, privacy policy, terms.
 */

/**
 * "[Privacy policy](...) · [Terms of service](...)", or null when neither URL is configured.
 */
function policyLinks(): string | null {
    const links = [
        config.get("privacyPolicyUrl") ? `[Privacy policy](${config.get("privacyPolicyUrl")})` : null,
        config.get("termsUrl") ? `[Terms of service](${config.get("termsUrl")})` : null,
    ].filter(Boolean);
    return links.length ? links.join(" · ") : null;
}

/**
 * @param [text] Sentence the link is in, {link} replaced by the link
 * @returns null when no support server is configured
 */
function supportLink(text: string = "{link}"): string | null {
    const url = config.get("supportServerUrl");
    return url ? text.replace("{link}", `[support server](${url})`) : null;
}

export { policyLinks, supportLink };
