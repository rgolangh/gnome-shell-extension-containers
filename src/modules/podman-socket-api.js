"use strict";

import Soup from "gi://Soup?version=3.0";
import GLib from "gi://GLib";
import Gio from "gi://Gio";

import {getActiveConnection, unixSocketPath} from "./connections.js";

/**
 * The libpod api base. A version prefix is mandatory, and some handlers
 * (networks, added in podman 4) reject the stable /v1.0.0 pin with
 * "given version is not supported". The server's advertised minimum api
 * version - discovered through /version during init - is accepted by
 * every handler, so that is what we use; the stable pin is the fallback.
 */
const DEFAULT_API_BASE = "/v1.0.0/libpod";
let apiBase = DEFAULT_API_BASE;

/**
 * Point the client at the given libpod api version, for example the
 * server's advertised minimum.
 * @param {string} version - the libpod api version to use
 */
export function setApiVersion(version) {
    apiBase = `/v${version}/libpod`;
    console.debug(`podman api base is now ${apiBase}`);
}

const USER_AGENT = "GJS Soup for gnome-shell-extension-containers";

Gio._promisify(Soup.Session.prototype,
    "send_and_read_async", "send_and_read_finish");

// the extension settings, set once on enable()
let settings = null;
let configuredConnection = null;
// the connection the current session is bound to
let boundConnection = null;
let session = null;
let baseUri = null;

/**
 * Bind the extension settings so requests go to the active podman connection.
 * Must be called before request().
 * @param {Gio.Settings} extensionSettings - the extension settings
 */
export function setSettings(extensionSettings) {
    const connection = getActiveConnection(extensionSettings);
    const connectionKey = JSON.stringify([connection.name, connection.uri]);
    if (settings === extensionSettings && configuredConnection === connectionKey) {
        return;
    }

    settings = extensionSettings;
    configuredConnection = connectionKey;
    // force a new session on the next request
    boundConnection = null;
    session = null;
    baseUri = null;
    apiBase = DEFAULT_API_BASE;
}

/**
 * Create a Soup session bound to the given connection uri. Unix sockets are
 * dialed through a Gio.UnixSocketAddress, http/https endpoints (a podman
 * machine, an ssh-forwarded socket, any reachable podman service) are
 * dialed directly.
 * @param {object} connection - connection {name, uri}
 */
function createSession(connection) {
    const path = unixSocketPath(connection.uri);
    if (path !== null) {
        session = new Soup.Session({
            "remote-connectable": Gio.UnixSocketAddress.new(path),
            "user-agent": USER_AGENT,
        });
        baseUri = GLib.Uri.parse("http://localhost", GLib.UriFlags.NONE);
    } else {
        session = new Soup.Session({"user-agent": USER_AGENT});
        baseUri = GLib.Uri.parse(connection.uri, GLib.UriFlags.NONE);
    }
    boundConnection = connection;
}

/**
 * Ensure the session matches the active connection, creating a new one when
 * the connection was switched.
 */
function ensureSession() {
    if (!settings) {
        throw new Error("settings are not set, call setSettings() first");
    }
    const connection = getActiveConnection(settings);
    if (session === null || boundConnection?.name !== connection.name ||
        boundConnection?.uri !== connection.uri) {
        const path = unixSocketPath(connection.uri);
        if (path !== null && !Gio.File.new_for_path(path).query_exists(null)) {
            throw new Error(`podman socket ${path} for connection ${connection.name} does not exist`);
        }
        console.debug(`creating podman API session for connection ${connection.name}`);
        createSession(connection);
    }
}

/**
 * Send a request to the active podman connection.
 * Paths starting with "/" are used as-is (compat API such as /version and
 * /_ping), anything else is resolved under the active libpod API version.
 * @param {string} apiPath - api path, for example "containers/json?all=true"
 * @param {string} [method] - the http method, defaults to GET
 * @param {object} [requestBody] - a json serializable request body
 * @returns {Promise<object | string>} the parsed json response, "" when empty
 * @throws
 */
export async function request(apiPath, method = "GET", requestBody = null) {
    ensureSession();

    const path = apiPath.startsWith("/") ? apiPath : `${apiBase}/${apiPath}`;
    const base = baseUri.to_string().replace(/\/$/, "");
    const requestUrl = GLib.Uri.parse(`${base}${path}`, GLib.UriFlags.NONE);
    const message = new Soup.Message({method, uri: requestUrl});
    if (requestBody) {
        message.set_request_body_from_bytes(
            "application/json",
            new GLib.Bytes(new TextEncoder().encode(JSON.stringify(requestBody)))
        );
    }

    const result = await session.send_and_read_async(message, GLib.PRIORITY_DEFAULT, null);
    const response = new TextDecoder("utf-8").decode(result.get_data());
    const status = message.get_status();
    if (status >= 400) {
        throw new Error(`podman api ${method} ${path} failed with HTTP ${status}`);
    }
    if (response === "") {
        return "";
    }
    // most endpoints answer with json, /_ping answers with plain text
    try {
        return JSON.parse(response);
    } catch {
        return response;
    }
}

/**
 * Check the active connection answers requests, by pinging podman.
 * @returns {Promise<boolean>} true when the connection is alive
 */
export async function ping() {
    try {
        ensureSession();
        await request("/_ping");
        return true;
    } catch (e) {
        console.warn(`ping on connection ${boundConnection?.name} failed: ${e.message}`);
        return false;
    }
}
