<div align="center">
  <img src="src/podman-icon.svg" alt="Containers extension logo" width="128">

  <h1>GNOME Shell Extension: Containers</h1>

  <p><strong>Manage Podman containers seamlessly within GNOME Shell.</strong></p>

  <p>
    <a href="https://github.com/rgolangh/gnome-shell-extension-containers/stargazers"><img src="https://img.shields.io/github/stars/rgolangh/gnome-shell-extension-containers" alt="GitHub stars"></a>
    <a href="https://github.com/rgolangh/gnome-shell-extension-containers/issues"><img src="https://img.shields.io/github/issues/rgolangh/gnome-shell-extension-containers" alt="GitHub issues"></a>
  </p>
</div>

## Contents

- [Features](#features)
- [Installation](#installation)
- [Preferences](#preferences)
- [Connections](#connections)
- [Working with rootful containers](#working-with-rootful-containers)
- [Development and contributing](#development-and-contributing)
- [Screenshot](#screenshot)
- [License](#license)

## Features

This extension provides a convenient GNOME Shell menu to manage your Podman containers. Supported actions include:

- **Manage containers and pods:** Start, stop, pause, restart, and remove.
- **Manage images, volumes, and networks:** Browse and remove resources; prune containers and images.
- **Monitor and troubleshoot:** View logs, open a shell, watch processes and resource statistics, and copy container details.
- **Switch connections:** Change the active Podman connection from the menu or configure connections in Preferences.
- **Quick start:** Create a Fedora Rawhide container from the menu.

## Installation

### From the GNOME Extensions page

You can install this extension directly from the [GNOME Extensions page](https://extensions.gnome.org/extension/1500/containers/).

### From source

1. **Clone the repository:**

   ```bash
   git clone https://github.com/rgolangh/gnome-shell-extension-containers
   cd gnome-shell-extension-containers
   ```

2. **Build and install:**

   ```bash
   make all
   ```

3. **Enable the extension:**

   ```bash
   make enable
   ```

Alternatively, enable it via Extensions → toggle **Containers**.

`make build` runs Shexli after creating the source tarball; `make shexli` invokes the analyzer directly. Unallowlisted errors fail the check; warnings and manual-review findings remain visible as GitHub annotations. Known Shexli findings are documented in `build/shexli/allowed-findings.json`. `make rpm` remains a separate RPM build. Podman and `jq` are required; the analyzer image is built on first use.

## Preferences

### `extra-info`

Show information about the container; see the screenshot.

### `terminal`

The terminal program to use when performing `Show Logs`, `Watch Top`, `Open Shell`, and `Watch Statistics`.

Tested values:

| Value | Notes |
| --- | --- |
| `ptyxis --` | Default on current Fedora and GNOME 47 onward |
| `gnome-terminal --` | Alternative for older GNOME versions (through 46) |
| `kitty` | No extra arguments needed |
| `flatpak run app.studiodev.Ptyxis --` | Some flatpak environments don't have podman on the path |
| `flatpak run com.gexperts.Tilix -e` | Some flatpak environments don't have podman on the path |

> **Note:** The value for `terminal` may not work for you. Please report any working value you have so in time we would have a proper list. There is a system-wide gsettings `org.gnome.desktop.default-applications.terminal exec`, but depending on the value, different arguments are needed, as seen above.

### `pod-list-sort-by`

Sort the container list by one of the built-in fields:

- `command`
- `created`
- `id`
- `image`
- `names`
- `runningfor`
- `size`
- `status`

## Connections

The extension communicates with Podman through its REST API. Local connections use a Unix domain socket provided by Podman's systemd socket unit, `podman.socket`; the socket must be active and accessible. The extension offers to activate the default user socket if it is missing.

### Switching connections

The panel menu shows the active connection in the **Podman** switcher. Select another configured connection there to switch immediately, or add and manage connections in **Preferences → Connections**. Terminal actions use the same active connection as the menu.

Out of the box there are two built-in connections:

- **`user`** — `unix:///var/run/user/$UID/podman/podman.sock`, provided by the user `podman.socket` unit. Start it with `systemctl --user enable --now podman.socket`.
- **`root`** — `unix:///run/podman/podman.sock`, provided by the system `podman.socket` unit. Start it with `sudo systemctl enable --now podman.socket`; access permissions may also need configuration.

Additional connections can target any Podman instance you can reach. Configure them as `{"name": "...", "uri": "..."}` entries under the `podman-connections` gsettings key. Supported URI schemes:

| Scheme | Notes |
| --- | --- |
| `unix://<path>` | Any local socket, user or root |
| `https://host:port` | A podman machine or a remote podman service, with TLS |
| `http://host:port` | Same, but cleartext—only for loopback ssh-forwarded sockets |

Terminal actions (`Show Logs`, `Open Shell`, `Watch Top`, `Watch Statistics`) run `podman --url <active connection>` so they always operate on the same containers you see in the menu.

### Working with rootful containers

The root socket is owned by root, so a user session cannot connect to it out of the box. After starting the system `podman.socket` unit, either expose the socket to your user, for example with a systemd socket override:

```bash
systemctl edit podman.socket
```

```ini
[Socket]
SocketGroup=podman
SocketMode=0660
```

```bash
sudo groupadd podman    # if missing
sudo usermod -aG podman $USER
sudo systemctl enable --now podman.socket
```

Or forward it over ssh into a local unix socket, and configure that instead. A unix-socket forward is created owned by you with mode 0600—unlike a `-L 8080:...` tcp forward, which every local user and process could connect to and drive the root podman API through:

```bash
ssh -N -L /run/user/$UID/podman-root.sock:/run/podman/podman.sock root@remotehost
```

Then add a connection such as `{"name": "remote-root", "uri": "unix:///run/user/1000/podman-root.sock"}`.

Note that anyone who can connect to the root podman socket—locally or forwarded—can become root through privileged containers, so only forward it to machines and accounts you trust.

## Development and contributing

To contribute to the development of this extension, clone the repository and make your changes.

### Debugging

Spin up an inline GNOME Shell session in a dedicated window:

```bash
make debug
```

GNOME Shell 50 and newer cannot run nested in an existing session. `make debug-headless` runs an invisible shell with a virtual monitor for log-based validation instead.

### Interactive testing

To test interactively without ending your session, create a dedicated test user with the extension installed and enabled, then switch to its session (GDM **Switch User**, or a free virtual terminal such as Ctrl+Alt+F6):

```bash
make test-user                # creates the user, installs and enables the extension
```

On first open the plugin offers to activate the test user's podman socket—click it. Remove the user again with `sudo userdel -r containers-test`.

Contributions are welcome! Please ensure your code follows the project’s style guidelines and is thoroughly tested before submitting a pull request.

## Screenshot

![Containers extension menu screenshot](screenshot.png)

## License

Apache-2.0 License
