"use strict";

import Gio from "gi://Gio";
import GLib from "gi://GLib";
import * as Main from "resource:///org/gnome/shell/ui/main.js";

import * as PodmanApi from "./podman-socket-api.js";
import {getActiveConnection} from "./connections.js";

const TERM_KEEP_ON_EXIT = true;
const TERM_CLOSE_ON_EXIT = false;

Gio._promisify(Gio.Subprocess.prototype,
    "communicate_utf8_async", "communicate_utf8_finish");

let podmanVersion;
let discoveringPodmanVersion = null;
let initializedConnection = null;
let connectionGeneration = 0;

/**
 * Podman entity ids are 12-64 hex characters (short or full sha ids).
 * Entities reported with anything else are ignored - a real podman always
 * satisfies this, and it keeps hostile endpoint data from flowing into
 * command lines and request paths.
 * @param {string} id - an entity id as reported by the api
 * @returns {boolean} true when the id is a plausible podman id
 */
export function isValidId(id) {
    return typeof id === "string" && /^[0-9a-f]{12,64}$/i.test(id);
}

/**
 * Validate and encode a pod ID for use as one API path segment.
 * @param {string} id - a pod id
 * @returns {string} encoded API path segment
 */
function podApiId(id) {
    if (!isValidId(id)) {
        throw new Error("Pod has an invalid ID");
    }
    return encodeURIComponent(id);
}

// the extension settings, set once on enable()
let extensionSettings = null;

/**
 * Initialize the podman module with the extension settings and discover the
 * podman version through the active connection.
 * @param {Gio.Settings} settings - the extension settings
 */
export async function init(settings) {
    extensionSettings = settings;
    const connection = getActiveConnection(settings);
    const connectionKey = JSON.stringify([connection.name, connection.uri]);
    if (connectionKey !== initializedConnection) {
        initializedConnection = connectionKey;
        connectionGeneration++;
        podmanVersion = undefined;
        discoveringPodmanVersion = null;
    }
    PodmanApi.setSettings(settings);
    if (podmanVersion === undefined) {
        if (!discoveringPodmanVersion) {
            const generation = connectionGeneration;
            discoveringPodmanVersion = discoverPodmanVersion(generation).finally(() => {
                if (generation === connectionGeneration) {
                    discoveringPodmanVersion = null;
                }
            });
        }
        await discoveringPodmanVersion;
    }
}
/**
 * Get a list of containers
 * @param {Gio.settings} settings - The extension settings
 * @returns {Container[]} list of containers as reported by podman
 */
export async function getContainers(settings) {
    let jsonContainers;
    try {
        jsonContainers = await PodmanApi.request("containers/json?all=true");
    } catch (e) {
        console.error(e.message);
        throw new Error("Error occurred when fetching containers");
    }

    if (jsonContainers === null) {
        return [];
    }
    if (!Array.isArray(jsonContainers)) {
        return [];
    }

    const containers = [];
    jsonContainers.forEach(e => {
        if (!isValidId(e.Id)) {
            console.warn(`ignoring container with unexpected id ${e.Id}`);
            return;
        }
        let c = new Container(e, settings);
        containers.push(c);
    });
    return sortContainers(containers, settings.get_string("pod-list-sort-by"));
}

/**
 * Sort containers using the same fields exposed by the previous CLI view.
 * @param {Container[]} containers - containers to sort
 * @param {string} sortBy - the configured sort field
 * @returns {Container[]} sorted containers
 */
function sortContainers(containers, sortBy) {
    const timestamp = value => {
        const parsed = value instanceof Date ? value.getTime() : Date.parse(value);
        return Number.isNaN(parsed) ? 0 : parsed;
    };
    const fields = {
        command: c => c.command,
        created: c => timestamp(c.createdAt),
        id: c => c.id,
        image: c => c.image,
        names: c => c.name,
        runningfor: c => c.startedAt?.getTime() ?? timestamp(c.createdAt),
        size: c => Number(c.Size) || 0,
        status: c => c.status,
    };
    const getValue = fields[sortBy] ?? fields.created;
    return containers.sort((a, b) => {
        const left = getValue(a);
        const right = getValue(b);
        if (typeof left === "number" && typeof right === "number") {
            return left - right;
        }
        return String(left ?? "").localeCompare(String(right ?? ""), undefined, {numeric: true, sensitivity: "base"});
    });
}

class Container {
    // settings: the extension's Gio.settings
    constructor(jsonContainer, settings) {
        this.terminal = settings.get_string("terminal");
        // Copy only fields consumed by the model and UI. API data is remote input.
        this.Names = Array.isArray(jsonContainer.Names) && jsonContainer.Names.length > 0
            ? jsonContainer.Names : [jsonContainer.Id];
        this.Id = jsonContainer.Id;
        this.State = jsonContainer.State;
        this.Status = jsonContainer.Status;
        this.Created = typeof jsonContainer.Created === "number"
            ? new Date(jsonContainer.Created * 1000) : jsonContainer.Created;
        const startedAt = Number(jsonContainer.StartedAt);
        this.startedAt = Number.isFinite(startedAt) && startedAt > 0
            ? new Date(startedAt * 1000) : null;
        this.Image = jsonContainer.Image;
        this.Command = jsonContainer.Command;
        this.Entrypoint = jsonContainer.Entrypoint;
        this.Labels = jsonContainer.Labels ?? {};
        this.Ports = jsonContainer.Ports;
        this.Size = jsonContainer.Size;
        // normalized fields used by details(), toString() and the menu
        this.name = jsonContainer.Names?.[0]?.replace(/^\//, "") ?? jsonContainer.Id;
        this.id = jsonContainer.Id;
        this.state = jsonContainer.State;
        this.status = jsonContainer.Status;
        this.createdAt = this.Created;
        this.image = jsonContainer.Image;
        this.command = Array.isArray(jsonContainer.Command)
            ? jsonContainer.Command.join(" ") : jsonContainer.Command;
        this.entrypoint = Array.isArray(jsonContainer.Entrypoint)
            ? jsonContainer.Entrypoint.join(" ") : jsonContainer.Entrypoint ?? null;
        this.labels = jsonContainer.Labels;
        this.ports = jsonContainer.Ports?.map(e => {
            const ip = e.host_ip ?? e.IP ?? "";
            const hostPort = e.host_port ?? e.PublicPort;
            const containerPort = e.container_port ?? e.PrivatePort;
            const protocol = e.protocol ?? e.Type;
            return `host ${ip}:${hostPort}/${protocol} -> pod ${containerPort}`;
        }) ?? "n/a";
    }

    start() {
        runCommand("start", this.Id);
    }

    rm() {
        runCommand("rm", this.Id);
    }

    stop() {
        runCommand("stop", this.Id);
    }

    restart() {
        runCommand("restart", this.Id);
    }

    pause() {
        runCommand("pause", this.Id);
    }

    unpause() {
        runCommand("unpause", this.Id);
    }

    logs() {
        runCommandInTerminal(this.terminal, podmanCmd("logs -f"), this.Id, "", this.state === "running" ? TERM_CLOSE_ON_EXIT : TERM_KEEP_ON_EXIT);
    }

    watchTop() {
        runCommandInTerminal(this.terminal, `watch ${podmanCmd("top")}`, this.Id, "");
    }

    shell() {
        // eslint-disable-next-line no-template-curly-in-string -- ${...} are shell expansions, not js template placeholders
        const loginShellCmd = "sh -c 's=${SHELL:-$(grep ^$(id -un): /etc/passwd 2>/dev/null | cut -d: -f7)}; exec ${s:-/bin/sh}'";
        runCommandInTerminal(this.terminal, podmanCmd("exec -it"), this.Id, loginShellCmd);
    }

    stats() {
        runCommandInTerminal(this.terminal, podmanCmd("stats"), this.Id, "");
    }

    toString() {
        return `name:    ${this.name}
                id:      ${this.id}
                state:   ${this.state}
                status:  ${this.status}
                image:   ${this.image}
                created: ${this.createdAt}`;
    }

    details() {
        const containerDetails = [
            `State: ${this.state}`,
            `Status: ${this.status}`,
            `Image: ${this.image}`,
            `Created: ${this.createdAt}`,
        ];
        if (this.command) {
            containerDetails.push(`Command: ${this.command}`);
        }

        if (this.entrypoint !== null && this.entrypoint !== undefined) {
            containerDetails.push(`Entrypoint: ${this.entrypoint}`);
        }
        containerDetails.push(`Ports: ${this.ports}`);

        return containerDetails.join("\n");
    }
}

/**
 * Fetch the podman version and accepted libpod API version from REST.
 * @param {number} generation - connection generation to avoid stale responses
 */
async function discoverPodmanVersion(generation) {
    try {
        let v = await PodmanApi.request("/version");
        if (generation !== connectionGeneration) {
            return;
        }
        podmanVersion = v.Version;

        // some handlers (networks) reject the /v1.0.0 pin - use the
        // server's advertised minimum libpod version instead
        const engine = v.Components?.find(c => c.Name === "Podman Engine");
        if (engine?.Details?.MinAPIVersion) {
            PodmanApi.setApiVersion(engine.Details.MinAPIVersion);
        }
    } catch (e) {
        console.error(e.message);
        throw new Error("Error getting podman version");
    }
}

/**
 * spawnCommandline runs a shell command and returns its output
 * @param {string} cmdline the command line to spawn
 * @returns {string}       the command output
 * @throws
 */
export async function spawnCommandline(cmdline) {
    const [, argv] = GLib.shell_parse_argv(cmdline);
    const cmd = Gio.Subprocess.new(argv,
        Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);

    let [out, err] = await cmd.communicate_utf8_async(null, null);
    const status = cmd.get_exit_status();
    if (status !== 0) {
        throw new Error(`Command terminated with status ${status}: ${err}`);
    }
    return out;
}

/**
 * The podman command line, pointing the cli at the active connection so
 * terminal actions (logs, shell, stats) work on the same containers as the
 * REST client - be it the user socket, the root socket, or a remote podman.
 * @param {string} [args] - extra podman arguments
 * @returns {string} the podman command prefix
 */
export function podmanCmd(args = "") {
    const connection = getActiveConnection(extensionSettings);
    return `podman --url ${GLib.shell_quote(connection.uri)} ${args}`.trim();
}

/**
 * runCommand runs a podman container command using the cli
 * @param {string} command       the command verb
 * @param {string} containerName is the contaier name
 * @returns {string} command     output
 */
async function runCommand(command, containerName) {
    // quote the name so endpoint data can never turn into extra arguments
    // or shell syntax
    const cmdline = `${podmanCmd(command)} ${GLib.shell_quote(containerName)}`;
    let out;
    try {
        out = await spawnCommandline(cmdline);
    } catch (e) {
        const errMsg = `Error occurred when running ${command} on container ${containerName}`;
        Main.notify(errMsg, e.message);
        console.error(`${errMsg}: ${e.message}`);
    }
    return out;
}

/**
 * runCommandInTerminal runs a podman container command using the cli
 * and in gnome-terminal(unconfigurable atm) visible to users to present output.
 * Useful for logs, top, and stats container-commands.
 * @param {string} terminal        the terminal program plus extra args if needed to execute in
 * @param {string} command         the podman verb
 * @param {string} containerName   is the container name
 * @param {string[]} args          extra args to pass to the podman invocation
 * @param {boolean} keepOpenOnExit true means keep the terminal open when the command terminates
 *      and/or when the output stream is closed. False means that if the logs can't be followed the terminal
 *      just exits. For commands that are streaming like 'stats' this doesn't have an effect.
 */
function runCommandInTerminal(terminal, command, containerName, args, keepOpenOnExit) {
    // quote the name so endpoint data can never turn into extra arguments
    // or shell syntax, in either the GLib parse or the inner bash -c
    const quotedName = GLib.shell_quote(containerName);
    let cmdline;
    if (keepOpenOnExit) {
        const inner = `${command} ${quotedName} ${args};read i`;
        cmdline = `${terminal} bash -c ${GLib.shell_quote(inner)}`;
    } else {
        cmdline = `${terminal} ${command} ${quotedName} ${args}`;
    }
    try {
        GLib.spawn_command_line_async(cmdline);
    } catch (e) {
        const errMsg = `Error occurred when running ${command} on container ${containerName}`;
        Main.notify(errMsg, e.message);
        console.error(`${errMsg}: ${e.message}`);
    }
}

/**
 * start listening to podman events in a separate process, each event is a line read.
 * @param {Function} onEvent - run onEvent function on every line read
 * @returns {Gio.Subprocess} process - The process handle
 */
export function newEventsProcess(onEvent) {
    try {
        const cmdline = `${podmanCmd("events")} --filter type=container --format '{"name": "{{ .Name }}"}'`;
        const [, argv] = GLib.shell_parse_argv(cmdline);
        const process = Gio.Subprocess.new(argv, Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
        const pipe = process.get_stdout_pipe();
        _read(pipe, onEvent);
        return process;
    } catch (e) {
        console.error(e.message);
        throw new Error("Error occurred when fetching containers");
    }
}

/**
 * Read the input straem as a json a apply the onEvent function on it
 * @param {Gio.inputStream} inputStream - Input stream of an array of json messages, where each entry is a single event on a container. See "man podman-events".
 * @param {Function} onEvent - Function to apply on each container event
 */
function _read(inputStream, onEvent) {
    inputStream.read_bytes_async(4096, GLib.PRIORITY_DEFAULT, null, (source, result) => {
        let rawjson;
        try {
            rawjson = new TextDecoder().decode(source.read_bytes_finish(result).toArray());
        } catch (e) {
            console.error(`Error finishing podman events read: ${e.message}`);
            return;
        }
        if (rawjson === "") {
            // no output is EOF, no need to continue processing
            return;
        }
        const rawjsonArray = rawjson.split(/\n/);
        rawjsonArray.forEach(j => {
            if (j !== "") {
                try {
                    const containerEvent = JSON.parse(j);
                    onEvent(containerEvent);
                } catch (e) {
                    console.error(`json parse error ${e}`);
                }
            }
        });
        if (!source.is_closed()) {
            // keep reading
            _read(source, onEvent);
        }
    });
}

export class Pod {
    // settings: the extension's Gio.settings
    constructor(jsonPod, settings) {
        this.Id = jsonPod.Id;
        this.Name = jsonPod.Name;
        this.Status = jsonPod.Status;
        this.Labels = jsonPod.Labels ?? {};
        this.Containers = jsonPod.Containers ?? [];
        this.terminal = settings.get_string("terminal");
    }

    start() {
        runPodApiCommand(this, "start", () => PodmanApi.request(`pods/${podApiId(this.Id)}/start`, "POST"));
    }

    rm() {
        runPodApiCommand(this, "remove", () => PodmanApi.request(`pods/${podApiId(this.Id)}`, "DELETE"));
    }

    stop() {
        runPodApiCommand(this, "stop", () => PodmanApi.request(`pods/${podApiId(this.Id)}/stop`, "POST"));
    }

    restart() {
        runPodApiCommand(this, "restart", () => PodmanApi.request(`pods/${podApiId(this.Id)}/restart`, "POST"));
    }

    pause() {
        runPodApiCommand(this, "pause", () => PodmanApi.request(`pods/${podApiId(this.Id)}/pause`, "POST"));
    }

    unpause() {
        runPodApiCommand(this, "unpause", () => PodmanApi.request(`pods/${podApiId(this.Id)}/unpause`, "POST"));
    }

    logs() {
        const running = ["running", "up"].includes(String(this.Status).toLowerCase());
        runCommandInTerminal(this.terminal, podmanCmd("pod logs -f"), this.Id, "", running ? TERM_CLOSE_ON_EXIT : TERM_KEEP_ON_EXIT);
    }

    watchTop() {
        runCommandInTerminal(this.terminal, `watch ${podmanCmd("pod top")}`, this.Id, "");
    }

    stats() {
        runCommandInTerminal(this.terminal, podmanCmd("pod stats"), this.Id, "");
    }
}

/**
 * Run a pod action and surface API failures instead of leaving a rejected
 * promise in the shell process.
 * @param {Pod} pod - pod receiving the action
 * @param {string} action - action description
 * @param {Function} request - API request to run
 */
function runPodApiCommand(pod, action, request) {
    Promise.resolve().then(request).catch(e => {
        const error = `Error occurred when attempting to ${action} pod ${pod.Name}`;
        Main.notify(error, e.message);
        console.error(`${error}: ${e.message}`);
    });
}
