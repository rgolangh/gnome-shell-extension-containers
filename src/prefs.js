import Adw from "gi://Adw";
import Gio from "gi://Gio";
import Gtk from "gi://Gtk";

import {ExtensionPreferences, gettext as _} from "resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js";

import {
    loadConnections,
    saveConnections,
    SUPPORTED_SCHEMES
} from "./modules/connections.js";

export default class ContainersPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        window._settings = this.getSettings();

        const page = new Adw.PreferencesPage({
            title: _("General"),
            icon_name: "dialog-information-symbolic",
        });
        window.add(page);

        const appearanceGroup = new Adw.PreferencesGroup({
            title: _("Appearance"),
            description: _("Configure the appearance of the extension"),
        });
        page.add(appearanceGroup);

        // extra info
        const extraInfoRow = new Adw.SwitchRow({
            title: _("Extra Info"),
            subtitle: _("Whether to show extra info of a container in name and the opened menu"),
        });
        appearanceGroup.add(extraInfoRow);
        window._settings.bind("extra-info", extraInfoRow, "active", Gio.SettingsBindFlags.DEFAULT);

        const sortBy = ["command", "created", "id", "image", "names", "runningfor", "size", "status"];
        const comboModel = new Gtk.StringList({strings: sortBy});
        const podListSortBy = new Adw.ComboRow({
            title: _("Container list sort by column"),
            model: comboModel,
        });
        let initVal = window._settings.get_string("pod-list-sort-by");
        podListSortBy.set_selected(sortBy.indexOf(initVal));
        podListSortBy.connect("notify::selected-item", () => {
            let selectedItem = podListSortBy.get_selected_item();
            window._settings.set_string("pod-list-sort-by", selectedItem.get_string());
        });
        appearanceGroup.add(podListSortBy);


        const behaviourGroup = new Adw.PreferencesGroup({
            title: _("Behaviour"),
            description: _("Configure the behaviour of the extension"),
        });
        page.add(behaviourGroup);

        // terminal program
        const terminalRow = new Adw.EntryRow({
            title: _("Terminal program with arguments"),
            show_apply_button: true, // Allows user to apply the input
        });
        behaviourGroup.add(terminalRow);
        window._settings.bind("terminal", terminalRow, "text", Gio.SettingsBindFlags.DEFAULT);

        this._fillConnectionsPage(window);
    }

    /**
     * A dedicated page for managing podman connections - the user socket,
     * the root socket, podman machines or any forwarded endpoint - and for
     * picking the active one.
     * @param {Adw.PreferencesWindow} window - the preferences window
     */
    _fillConnectionsPage(window) {
        const settings = window._settings;

        const page = new Adw.PreferencesPage({
            title: _("Connections"),
            icon_name: "network-wired-symbolic",
        });
        window.add(page);

        const activeGroup = new Adw.PreferencesGroup({
            title: _("Active Connection"),
            description: _("The podman endpoint the extension talks to"),
        });
        page.add(activeGroup);

        const activeModel = new Gtk.StringList({strings: []});
        const activeCombo = new Adw.ComboRow({
            title: _("Connection"),
            model: activeModel,
        });
        activeGroup.add(activeCombo);

        const listGroup = new Adw.PreferencesGroup({
            title: _("Configured Connections"),
            description: _("Endpoints such as unix:///run/podman/podman.sock for the root socket, or https://host:port for a podman machine. An empty list falls back to the built-in user and root sockets"),
        });
        page.add(listGroup);

        const addGroup = new Adw.PreferencesGroup({
            title: _("Add Connection"),
        });
        page.add(addGroup);

        let connectionRows = [];
        let syncingActiveCombo = false;

        const renderConnections = () => {
            connectionRows.forEach(row => listGroup.remove(row));
            connectionRows = loadConnections(settings).map(connection => {
                const row = new Adw.ActionRow({
                    title: connection.name,
                    subtitle: connection.uri,
                });
                const removeButton = new Gtk.Button({
                    icon_name: "user-trash-symbolic",
                    valign: Gtk.Align.CENTER,
                    tooltip_text: _("Remove connection"),
                });
                removeButton.connect("clicked", () => {
                    const remaining = loadConnections(settings).filter(
                        c => c.name !== connection.name || c.uri !== connection.uri);
                    saveConnections(settings, remaining);
                });
                row.add_suffix(removeButton);
                listGroup.add(row);
                return row;
            });

            const connections = loadConnections(settings);
            const activeIndex = Math.max(
                connections.findIndex(c => c.name === settings.get_string("podman-connection")), 0);
            // rebuilding the model fires notify::selected-item; don't let
            // that write the setting back while we sync from it
            syncingActiveCombo = true;
            try {
                activeModel.splice(0, activeModel.get_n_items(),
                    connections.map(c => c.name));
                if (activeCombo.get_selected() !== activeIndex) {
                    activeCombo.set_selected(activeIndex);
                }
            } finally {
                syncingActiveCombo = false;
            }
        };

        activeCombo.connect("notify::selected-item", () => {
            if (syncingActiveCombo) {
                return;
            }
            const selected = activeCombo.get_selected_item();
            if (selected && selected.get_string() !== settings.get_string("podman-connection")) {
                settings.set_string("podman-connection", selected.get_string());
            }
        });

        const nameRow = new Adw.EntryRow({
            title: _("New connection name"),
        });
        addGroup.add(nameRow);
        const uriRow = new Adw.EntryRow({
            title: _("New connection uri (unix:///path/to.sock, https://host:port)"),
            show_apply_button: true, // apply acts as the add button
        });
        uriRow.connect("apply", () => {
            const name = nameRow.get_text().trim();
            const uri = uriRow.get_text().trim();
            if (name === "" || uri === "") {
                return;
            }
            if (!SUPPORTED_SCHEMES.some(s => uri.startsWith(s))) {
                uriRow.add_css_class("error");
                return;
            }
            const connections = loadConnections(settings);
            if (connections.some(c => c.name === name)) {
                nameRow.add_css_class("error");
                return;
            }
            nameRow.remove_css_class("error");
            uriRow.remove_css_class("error");
            saveConnections(settings, [...connections, {name, uri}]);
            nameRow.set_text("");
            uriRow.set_text("");
        });
        addGroup.add(uriRow);

        renderConnections();
        settings.connect("changed::podman-connections", renderConnections);
        settings.connect("changed::podman-connection", renderConnections);
    }
}
