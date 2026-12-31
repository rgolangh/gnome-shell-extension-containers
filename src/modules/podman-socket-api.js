"use strict";

import Soup from "gi://Soup?version=3.0";
import GLib from "gi://GLib";
import Gio from "gi://Gio";

import {getActiveConnection, unixSocketPath} from "./connections.js";

/**
 * Podman's stable libpod API. Version-pinned endpoints (for example
 * /v4.9.3/libpod) would break on every podman upgrade or when talking to
 * a remote podman with a different version.
 */
const API_BASE = "/v1.0.0/libpod";

const USER_AGENT = "GJS Soup for gnome-shell-extension-containers";

Gio._promisify(Soup.Session.prototype,
    "send_and_read_async", "send_and_read_finish");

// the extension settings, set once on enable()
let settings = null;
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
    settings = extensionSettings;
    // force a new session on the next request
    boundConnection = null;
    session = null;
    baseUri = null;
}

/**
 * Create a Soup session bound to the given connection uri. Unix sockets are
 * dialed through a Gio.UnixSocketAddress, anything else (http, https, tcp)
 * is dialed directly - useful for podman machines and ssh port-forwards.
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
        // podman machine and other remotes use tcp://host:port
        const httpUri = connection.uri.replace(/^tcp:\/\//, "http://");
        session = new Soup.Session({"user-agent": USER_AGENT});
        baseUri = GLib.Uri.parse(httpUri, GLib.UriFlags.NONE);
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
        console.debug(`creating podman API session for connection ${connection.name} (${connection.uri})`);
        createSession(connection);
    }
}

/**
 * Send a request to the active podman connection.
 * Paths starting with "/" are used as-is (compat API such as /version and
 * /_ping), anything else is resolved under the stable libpod API.
 * @param {string} apiPath - api path, for example "containers/json?all=true"
 * @param {string} [method] - the http method, defaults to GET
 * @param {object} [requestBody] - a json serializable request body
 * @returns {Promise<object | string>} the parsed json response, "" when empty
 * @throws
 */
export async function request(apiPath, method = "GET", requestBody = null) {
    ensureSession();

    const path = apiPath.startsWith("/") ? apiPath : `${API_BASE}/${apiPath}`;
    const base = baseUri.to_string().replace(/\/$/, "");
    const requestUrl = GLib.Uri.parse(`${base}${path}`, GLib.UriFlags.NONE);
    console.debug(`podman api request ${method} ${requestUrl.to_string()}`);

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
        throw new Error(`podman api ${method} ${path} failed with HTTP ${status}: ${response}`);
    }
    console.debug(`podman api response ${response}`);
    if (response === "") {
        return "";
    }
    // most endpoints answer with json, /_ping answers with plain text
    try {
        return JSON.parse(response);
    } catch (e) {
        console.debug(`podman api response for ${path} is not json: ${e.message}`);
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
