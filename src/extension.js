"use strict";

import * as Main from "resource:///org/gnome/shell/ui/main.js";
import St from "gi://St";
import Gio from "gi://Gio";
import * as PanelMenu from "resource:///org/gnome/shell/ui/panelMenu.js";
import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import {Extension} from "resource:///org/gnome/shell/extensions/extension.js";
import {ContainerSubMenuItem, PodSubMenuItem, ImageSubMenuItem, VolumeSubMenuItem, NetworkSubMenuItem, ConfirmationDialog} from "./modules/ui.js";
import * as Podman from "./modules/podman.js";
import * as PodmanApi from "./modules/podman-socket-api.js";
import {
    DEFAULT_USER_CONNECTION,
    getActiveConnection,
    isConnectionAvailable,
    loadConnections
} from "./modules/connections.js";

export default class ContainersExtension extends Extension {
    /**
     * enable is the entry point called by gnome-shell
     */
    async enable() {
        // Test-only probe for the Shexli pull-request CI workflow; do not merge.
        console.log("Shexli CI probe: intentional EGO-A-004 finding 1");
        console.log("Shexli CI probe: intentional EGO-A-004 finding 2");
        this._indicator = new PanelMenu.Button(0.0, this.metadata.name, false);
        this.menu = this._indicator.menu;
        this._settings = this.getSettings();
        this._menuRenderId = 0;
        this._entityRenderId = 0;
        this._podmanReady = false;
        this._openEntitySubmenus = new Set();
        this._entityMenuSignals = new Map();
        this._pendingEntityRefresh = false;

        this._indicator.menu.box.add_style_class_name("containers-extension-menu");
        const hbox = new St.BoxLayout({style_class: "panel-status-menu-box"});
        const gicon = Gio.icon_new_for_string(`${this.path}/podman-icon.svg`);
        const icon = new St.Icon({gicon, icon_size: "24"});
        this._indicator.add_child(icon);
        this._indicator.add_child(hbox);

        this._menuOpenStateId = this._indicator.menu.connect("open-state-changed", () => {
            if (this.menu.isOpen) {
                this._renderMenu()
                    .then(() => this._sync())
                    .catch(e => console.error(`Unable to refresh the podman menu: ${e.message}`));
            } else {
                this._stop_sync();
            }
        });
        this._connectionChangedId = this._settings.connect("changed::podman-connection",
            () => this._onConnectionChanged().catch(e => console.error(`Connection switch failed: ${e.message}`)));
        this._connectionsChangedId = this._settings.connect("changed::podman-connections",
            () => this._renderMenu());
        Main.panel.addToStatusArea(this.uuid, this._indicator);
        await this._renderMenu();
    }


    /**
     * disable is called when the main extension menu is closed
     */
    disable() {
        this._menuRenderId++;
        this._entityRenderId++;
        this._podmanReady = false;
        this._openEntitySubmenus.clear();
        this._pendingEntityRefresh = false;
        if (this._menuOpenStateId) {
            this.menu?.disconnect(this._menuOpenStateId);
            this._menuOpenStateId = null;
        }
        if (this._connectionChangedId) {
            this._settings?.disconnect(this._connectionChangedId);
            this._connectionChangedId = null;
        }
        if (this._connectionsChangedId) {
            this._settings?.disconnect(this._connectionsChangedId);
            this._connectionsChangedId = null;
        }
        this._destroyEntitySections();
        this._indicator?.destroy();
        this._indicator = null;
        this.menu = null;
        this._settings = null;
        this._openEntitySubmenus = null;
        this._entityMenuSignals = null;
    }

    async _sync() {
        if (!this._podmanReady || !this.menu?.isOpen || this.podmanListenCmd) {
            return;
        }
        this.podmanListenCmd = await Podman.newEventsProcess(_containerEvent => {
            if (this.menu?.isOpen && this._activeRadioChoice) {
                if (this._openEntitySubmenus.size > 0) {
                    this._pendingEntityRefresh = true;
                } else {
                    this.onRadioOptionSelected(this._activeRadioChoice);
                }
            }
        });
    }

    async _onConnectionChanged() {
        await this._stop_sync();
        await this._renderMenu();
        if (this.menu?.isOpen) {
            await this._sync();
        }
    }

    async _stop_sync() {
        try {
            const process = this.podmanListenCmd;
            this.podmanListenCmd = null;
            if (!process) {
                return;
            }
            const out = process.get_stdout_pipe();
            await out.close_async(0, null, () => { });
            process.force_exit();
        } catch (e) {
            console.error(`cleaning up podman events subprocess failed ${e}`);
        }
    }

    _disconnectEntityMenuSignals() {
        for (const [menu, signalId] of this._entityMenuSignals) {
            menu.disconnect(signalId);
        }
        this._entityMenuSignals.clear();
    }

    _destroyEntitySections() {
        this._disconnectEntityMenuSignals();
        this._openEntitySubmenus?.clear();
        this._pendingEntityRefresh = false;
        this._radioItems?.forEach(button => button.destroy());
        this._radioItems = null;
        this._tabBox?.destroy();
        this._tabBox = null;
        this.entitiesButtonSections?.destroy();
        this.entitiesButtonSections = null;
        this.entitiesSection?.destroy();
        this.entitiesSection = null;
        this._activeRadioChoice = null;
    }

    async _renderMenu() {
        const renderId = ++this._menuRenderId;
        this._entityRenderId++;
        this._podmanReady = false;
        this._destroyEntitySections();
        this.menu.removeAll();
        const prefs = new PopupMenu.PopupMenuItem("Preferences");
        prefs.connect("activate", () => this.openPreferences());
        this.menu.addMenuItem(prefs);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this._addConnectionMenu();
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const connection = getActiveConnection(this._settings);
        if (!isConnectionAvailable(connection)) {
            const unavailable = new PopupMenu.PopupMenuItem(
                `Connection ${connection.name} (${connection.uri}) is not available`, {
                    reactive: false,
                });
            this.menu.addMenuItem(unavailable);
            if (connection.uri === DEFAULT_USER_CONNECTION.uri) {
                const activatePodmanSocket = new PopupMenu.PopupMenuItem("Activate Podman User Socket");
                activatePodmanSocket.connect("activate", () => {
                    Podman.spawnCommandline("systemctl --user enable --now podman.socket");
                    Main.notify("Gnome Shell Extension Containers started user podman.socket");
                });
                this.menu.addMenuItem(activatePodmanSocket);
            }
            return;
        }
        try {
            await Podman.init(this._settings);
        } catch (e) {
            if (renderId !== this._menuRenderId) {
                return;
            }
            console.error(`Unable to initialize Podman connection ${connection.name}: ${e.message}`);
            this.menu.addMenuItem(new PopupMenu.PopupMenuItem(
                `Unable to connect to Podman (${connection.name}). Check the connection and permissions.`, {
                    reactive: false,
                }));
            return;
        }
        if (renderId !== this._menuRenderId) {
            return;
        }
        this._podmanReady = true;

        this.entitiesButtonSections = new PopupMenu.PopupMenuSection();
        this.entitiesButtonSections.actor.add_style_class_name("entities-buttons");
        this.entitiesSection = new PopupMenu.PopupMenuSection();
        this.menu.addMenuItem(this.entitiesButtonSections);
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this.menu.addMenuItem(this.entitiesSection);
        await this.addRadioButtonsToMenu();
    }

    /**
     * Add a section showing the active connection and allowing to switch
     * between the configured connections (user socket, root socket,
     * podman machine, ...) with a single click. Switching re-renders the
     * menu through the changed::podman-connection settings watch, and is
     * reflected in the Preferences > Connections page which watches the
     * same key.
     */
    _addConnectionMenu() {
        const active = getActiveConnection(this._settings);
        const row = new PopupMenu.PopupBaseMenuItem({
            reactive: false,
            can_focus: false,
            style_class: "connection-switcher",
        });
        row.actor.add_child(new St.Label({
            text: "Podman",
            style_class: "connection-switcher-label",
        }));
        const buttons = new St.BoxLayout({
            style_class: "connection-switcher-buttons",
            x_expand: true,
        });
        loadConnections(this._settings).forEach(connection => {
            const button = new St.Button({
                label: connection.name,
                style_class: "button connection-button",
                can_focus: true,
            });
            if (connection.name === active.name) {
                button.add_style_pseudo_class("selected");
            }
            button.connect("clicked", () => {
                if (connection.name !== active.name) {
                    this._settings.set_string("podman-connection", connection.name);
                }
            });
            buttons.add_child(button);
        });
        row.actor.add_child(buttons);
        this.menu.addMenuItem(row);
    }

    _isCurrentEntityRender(renderId, entity) {
        return renderId === this._entityRenderId && this._activeRadioChoice === entity;
    }

    _resetEntityItems() {
        this._disconnectEntityMenuSignals();
        this._openEntitySubmenus.clear();
        this._pendingEntityRefresh = false;
        this.entitiesSection.removeAll();
    }

    _addEntityMenuItem(item) {
        if (item.menu) {
            const signalId = item.menu.connect("open-state-changed", (_menu, isOpen) => {
                if (isOpen) {
                    this._openEntitySubmenus.add(item);
                    return;
                }
                this._openEntitySubmenus.delete(item);
                if (this._pendingEntityRefresh && this._openEntitySubmenus.size === 0 && this.menu?.isOpen) {
                    this._pendingEntityRefresh = false;
                    this.onRadioOptionSelected(this._activeRadioChoice);
                }
            });
            this._entityMenuSignals.set(item.menu, signalId);
        }
        this.entitiesSection.addMenuItem(item);
    }

    async renderContainersMenu(renderId) {
        this._resetEntityItems();
        const pruneContainers = new PopupMenu.PopupMenuItem("Prune Containers");
        pruneContainers.connect("activate",
            () => new ConfirmationDialog(
                "Prune containers?",
                "This removes all stopped containers and cannot be undone.",
                "Prune",
                () => Podman.spawnCommandline(Podman.podmanCmd("container prune -f")),
                () => this.onRadioOptionSelected("Containers")
            ).open(1, true));
        this.entitiesSection.addMenuItem(pruneContainers);
        const newContainer = new PopupMenu.PopupMenuItem("New Fedora rawhide Container");
        newContainer.connect("activate",
            () => Podman.spawnCommandline(Podman.podmanCmd("run -di registry.fedoraproject.org/fedora-minimal:rawhide /bin/bash"))
                .then(() => this.onRadioOptionSelected("Containers"))
                .catch(e => Main.notify("Error creating container", e.message)));
        this.entitiesSection.addMenuItem(newContainer);
        this.entitiesSection.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        try {
            const containers = await Podman.getContainers(this._settings);
            if (!this._isCurrentEntityRender(renderId, "Containers")) {
                return;
            }
            if (containers.length > 0) {
                containers.forEach(container => {
                    this._addEntityMenuItem(new ContainerSubMenuItem(
                        container,
                        {extraInfo: this._settings.get_boolean("extra-info")},
                        () => this.onRadioOptionSelected("Containers")
                    ));
                });
            } else {
                this.entitiesSection.addMenuItem(new PopupMenu.PopupMenuItem("No containers found"));
            }
        } catch (err) {
            if (!this._isCurrentEntityRender(renderId, "Containers")) {
                return;
            }
            this._resetEntityItems();
            const errMsg = `Error occurred when fetching containers ${err}`;
            this.entitiesSection.addMenuItem(new PopupMenu.PopupMenuItem(errMsg));
        }
    }

    async renderPodsMenu(renderId) {
        this._resetEntityItems();
        try {
            const podResponse = await PodmanApi.request("pods/json");
            if (!this._isCurrentEntityRender(renderId, "Pods")) {
                return;
            }
            const pods = Array.isArray(podResponse) ? podResponse : [];

            if (pods.length > 0) {
                pods.forEach(p => {
                    if (!Podman.isValidId(p.Id)) {
                        return;
                    }
                    this._addEntityMenuItem(
                        new PodSubMenuItem(new Podman.Pod(
                            p,
                            this._settings,
                            () => this.onRadioOptionSelected("Pods")
                        )));
                });
            } else {
                this.entitiesSection.addMenuItem(
                    new PopupMenu.PopupMenuItem("No pods found"));
            }
        } catch (err) {
            if (!this._isCurrentEntityRender(renderId, "Pods")) {
                return;
            }
            this._resetEntityItems();
            const errMsg = `Error occurred when fetching pods ${err}`;
            this.entitiesSection.addMenuItem(new PopupMenu.PopupMenuItem(errMsg));
        }
    }

    async renderImagesMenu(renderId) {
        this._resetEntityItems();
        const pruneImages = new PopupMenu.PopupMenuItem("Prune Images");
        pruneImages.connect("activate",
            () => new ConfirmationDialog(
                "Prune images?",
                "This removes dangling images and cannot be undone.",
                "Prune",
                () => PodmanApi.request("images/prune", "POST"),
                () => this.onRadioOptionSelected("Images")
            ).open(1, true));
        this.entitiesSection.addMenuItem(pruneImages);
        this.entitiesSection.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        try {
            const imageResponse = await PodmanApi.request("images/json?dangling=false");
            if (!this._isCurrentEntityRender(renderId, "Images")) {
                return;
            }
            const images = Array.isArray(imageResponse) ? imageResponse : [];

            if (images.length > 0) {
                images.forEach(image => {
                    if (image.Dangling === true) {
                        return;
                    }
                    if (!Podman.isValidId(image.Id)) {
                        return;
                    }
                    this._addEntityMenuItem(new ImageSubMenuItem(
                        image, this._settings, () => this.onRadioOptionSelected("Images")));
                });
            } else {
                this.entitiesSection.addMenuItem(new PopupMenu.PopupMenuItem("No images found"));
            }
        } catch (err) {
            if (!this._isCurrentEntityRender(renderId, "Images")) {
                return;
            }
            this._resetEntityItems();
            const errMsg = `Error occurred when fetching images ${err}`;
            this.entitiesSection.addMenuItem(new PopupMenu.PopupMenuItem(errMsg));
        }
    }

    async renderVolumesMenu(renderId) {
        this._resetEntityItems();
        try {
            const volumeResponse = await PodmanApi.request("volumes/json");
            if (!this._isCurrentEntityRender(renderId, "Volumes")) {
                return;
            }
            const volumes = Array.isArray(volumeResponse) ? volumeResponse : [];

            if (volumes.length > 0) {
                volumes.forEach(volume => {
                    if (typeof volume.Name !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(volume.Name)) {
                        return;
                    }
                    this._addEntityMenuItem(new VolumeSubMenuItem(
                        volume, this._settings, () => this.onRadioOptionSelected("Volumes")));
                });
            } else {
                this.entitiesSection.addMenuItem(new PopupMenu.PopupMenuItem("No volumes found"));
            }
        } catch (err) {
            if (!this._isCurrentEntityRender(renderId, "Volumes")) {
                return;
            }
            this._resetEntityItems();
            const errMsg = `Error occurred when fetching volumes ${err}`;
            this.entitiesSection.addMenuItem(new PopupMenu.PopupMenuItem(errMsg));
        }
    }

    async renderNetworksMenu(renderId) {
        this._resetEntityItems();
        try {
            const networkResponse = await PodmanApi.request("networks/json");
            if (!this._isCurrentEntityRender(renderId, "Networks")) {
                return;
            }
            const networks = Array.isArray(networkResponse) ? networkResponse : [];

            if (networks.length > 0) {
                networks.forEach(network => {
                    if (!Podman.isValidId(network.id)) {
                        return;
                    }
                    this._addEntityMenuItem(new NetworkSubMenuItem(
                        network, this._settings, () => this.onRadioOptionSelected("Networks")));
                });
            } else {
                this.entitiesSection.addMenuItem(new PopupMenu.PopupMenuItem("No networks found"));
            }
        } catch (err) {
            if (!this._isCurrentEntityRender(renderId, "Networks")) {
                return;
            }
            this._resetEntityItems();
            const errMsg = `Error occurred when fetching networks ${err}`;
            this.entitiesSection.addMenuItem(new PopupMenu.PopupMenuItem(errMsg));
        }
    }

    async addRadioButtonsToMenu() {
        this._radioItems = [];
        this._tabBox = new St.BoxLayout({
            style_class: "entity-tabs",
            x_expand: true,
        });
        this.entitiesButtonSections.box.add_child(this._tabBox);
        const radioOptions = ["Containers", "Pods", "Images", "Volumes", "Networks"];
        radioOptions.forEach(option => {
            const button = new St.Button({
                label: option,
                style_class: "button entity-tab-button",
                can_focus: true,
                x_expand: true,
            });
            button.connect("clicked", () => this.onRadioOptionSelected(option));
            this._radioItems.push(button);
            this._tabBox.add_child(button);
        });
        await this.onRadioOptionSelected("Containers");
    }

    async onRadioOptionSelected(selectedOption) {
        this._activeRadioChoice = selectedOption;
        const renderId = ++this._entityRenderId;

        this._radioItems.forEach(button => {
            if (button.label === selectedOption) {
                button.add_style_pseudo_class("selected");
            } else {
                button.remove_style_pseudo_class("selected");
            }
        });

        switch (selectedOption) {
            case "Containers":
                await this.renderContainersMenu(renderId);
                break;
            case "Pods":
                await this.renderPodsMenu(renderId);
                break;
            case "Images":
                await this.renderImagesMenu(renderId);
                break;
            case "Volumes":
                await this.renderVolumesMenu(renderId);
                break;
            case "Networks":
                await this.renderNetworksMenu(renderId);
                break;
        }
    }
}
