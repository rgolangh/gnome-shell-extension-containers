"use strict";

import Gio from "gi://Gio";

const uid = new Gio.Credentials().get_unix_user();

/**
 * Built-in connections used when the podman-connections setting is empty.
 * The user socket is the podman.socket --user unit, the root socket is the
 * system podman.socket unit (see man podman-system-service for making it
 * reachable from a user session).
 */
export const DEFAULT_USER_CONNECTION = {
    name: "user",
    uri: `unix:///var/run/user/${uid}/podman/podman.sock`,
};

export const DEFAULT_ROOT_CONNECTION = {
    name: "root",
    uri: "unix:///run/podman/podman.sock",
};

export const DEFAULT_CONNECTIONS = [DEFAULT_USER_CONNECTION, DEFAULT_ROOT_CONNECTION];

/**
 * The supported connection uri schemes. unix:// covers local sockets (user
 * or root); http(s):// covers remote podman machines, ssh-forwarded
 * sockets and other endpoints - use https:// when the endpoint supports
 * TLS, http:// is cleartext.
 */
export const SUPPORTED_SCHEMES = ["unix://", "http://", "https://"];

/**
 * Parse one podman-connections entry, a JSON string of the form
 * {"name": "...", "uri": "..."}. Returns null for malformed entries.
 * @param {string} entry - serialized connection
 * @returns {object | null} connection
 */
function parseConnection(entry) {
    try {
        const conn = JSON.parse(entry);
        if (typeof conn.name === "string" && conn.name !== "" &&
            typeof conn.uri === "string" && SUPPORTED_SCHEMES.some(s => conn.uri.startsWith(s))) {
            return conn;
        }
        console.warn(`ignoring podman connection ${entry}: unsupported uri, expected ${SUPPORTED_SCHEMES.join(", ")}`);
    } catch (e) {
        console.warn(`ignoring malformed podman connection ${entry}: ${e.message}`);
    }
    return null;
}

/**
 * Load the configured connections. An empty or fully malformed
 * podman-connections setting falls back to the built-in user and root
 * sockets.
 * @param {Gio.Settings} settings - the extension settings
 * @returns {object[]} list of connections {name, uri}
 */
export function loadConnections(settings) {
    const stored = settings.get_strv("podman-connections")
        .map(parseConnection)
        .filter(conn => conn !== null);
    return stored.length > 0 ? stored : DEFAULT_CONNECTIONS;
}

/**
 * Persist the given connections in the podman-connections setting.
 * Storing an empty list restores the built-in defaults.
 * @param {Gio.Settings} settings - the extension settings
 * @param {object[]} connections - list of connections {name, uri}
 */
export function saveConnections(settings, connections) {
    settings.set_strv("podman-connections", connections.map(c => JSON.stringify(c)));
}

/**
 * The connection the extension should talk to.
 * @param {Gio.Settings} settings - the extension settings
 * @returns {object} the active connection {name, uri}
 */
export function getActiveConnection(settings) {
    const connections = loadConnections(settings);
    const activeName = settings.get_string("podman-connection");
    return connections.find(conn => conn.name === activeName) ?? connections[0];
}

/**
 * The socket path of a unix:// connection uri, or null for other schemes.
 * @param {string} uri - connection uri
 * @returns {string|null} the unix socket path
 */
export function unixSocketPath(uri) {
    if (uri.startsWith("unix://")) {
        return uri.slice("unix://".length);
    }
    return null;
}

/**
 * Check a connection is reachable without doing any IO - unix sockets must
 * exist, other schemes (http, https for a podman machine or an ssh
 * port-forward) are assumed reachable until a request fails.
 * @param {object} connection - connection {name, uri}
 * @returns {boolean} true when the connection endpoint is present
 */
export function isConnectionAvailable(connection) {
    const path = unixSocketPath(connection.uri);
    if (path === null) {
        return true;
    }
    return Gio.File.new_for_path(path).query_exists(null);
}
