![Project Icon](src/podman-icon.png)
# GNOME Shell Extension: Containers

**Manage Podman containers seamlessly within GNOME Shell.**
  
![GitHub stars](https://img.shields.io/github/stars/rgolangh/gnome-shell-extension-containers)  
![GitHub issues](https://img.shields.io/github/issues/rgolangh/gnome-shell-extension-containers)

## Features ✨

This extension provides a convenient GNOME Shell menu to manage your Podman containers. Supported actions include:

- **Start**: Initialize containers. 🚀
- **Stop**: Terminate running containers. 🛑
- **Remove**: Delete containers. 🗑️
- **Pause**: Suspend container processes. ⏸️
- **Restart**: Reboot containers. 🔄
- **Top Resources**: Display resource usage stats. 📊
- **Shell Access**: Open a terminal shell in the container. 🔧
- **Live Stats**: View real-time statistics in a new terminal. 📈
- **Logs Monitoring**: Follow logs in a new terminal session. 📋
- **Inspect Info**: View and copy detailed inspection information. 🔍

## Installation 🛠️

### From GNOME Extensions Page 🌐
You can install this extension directly from the [GNOME Extensions page](https://extensions.gnome.org/extension/1500/containers/).

### From Source 📂

1. **Clone the repository:**
   ```bash
   git clone https://github.com/rgolangh/gnome-shell-extension-containers
   cd gnome-shell-extension-containers
   ```
   
2. Build and install:

  ```bash
  make all
  ```

3. Enable the extension:

  ```bash
  make enable
  ```

Alternatively, enable it via Extensions -> Toggle 'Containers'.

## Preferences ⚙

- __*extra-info*__
  Show information about the container, see the screenshot
- __*terminal*__
  The terminal program to use when performing the `Show Logs`, `Watch Top`, `Open Shell`, and `Watch Statistics`

  Tested values:
  | value | notes |
  | ----- | ----- |
  |__*gnome-terminal --*__| default terminal program for all gnome version till 46, inclusive |
  |__*ptyxis --*__| default terminal program for gnome version from 47 onward |
  |__*kitty*__| no extra arguments needed |
  |__*flatpak run app.studiodev.Ptyxis --*__| Some flatpak environments doesn't have podman on the path |
  |__*flatpak run com.gexperts.Tilix -e*__| Some flatpak environments doesn't have podman on the path |

  Note: The value for __*terminal*__ may not work for you. Please report any working value you have so in time we would have a proper list.
  There is a system wide gsettings `org.gnome.desktop.default-applications.terminal exec` but depending on the value different args are needed, as seen from above.

- __*pod-list-sort-by*__
  Sort the pod list by one of the builtin fields:
    - command
    - created
    - id
    - image
    - names
    - runningfor
    - size
    - status

## Connections 🔌

The extension talks to podman through its REST API, so it can manage any podman
instance you can reach - not just the default user session. The panel menu
shows the active connection and lets you switch between the configured ones
on the fly; the Preferences > Connections page manages them.

Out of the box there are two built-in connections:

- __*user*__ - `unix:///var/run/user/$UID/podman/podman.sock`, the
  `podman.socket` user service (the menu offers to activate it when missing)
- __*root*__ - `unix:///run/podman/podman.sock`, the system `podman.socket`
  unit for rootful containers

Additional connections are configured as `{"name": "...", "uri": "..."}`
entries under the `podman-connections` gsettings key. Supported uri schemes:

| scheme | notes |
| ------ | ----- |
| __*unix://<path>*__ | any local socket, user or root |
| __*https://host:port*__ | a podman machine or a remote podman service, with TLS |
| __*http://host:port*__ | same, but cleartext - only for loopback ssh-forwarded sockets |

Terminal actions (`Show Logs`, `Open Shell`, `Watch Top`, `Watch Statistics`)
run `podman --url <active connection>` so they always operate on the same
containers you see in the menu.

### Working with rootful containers

The root socket is owned by root, so a user session cannot connect to it out
of the box. Either expose it to your user, for example with a systemd socket
override:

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

or forward it over ssh into a local unix socket, and configure that instead.
A unix-socket forward is created owned by you with mode 0600 - unlike a
`-L 8080:...` tcp forward, which every local user and process could connect
to and drive the root podman API through:

```bash
ssh -N -L /run/user/$UID/podman-root.sock:/run/podman/podman.sock root@remotehost
```

Then add a connection such as
`{"name": "remote-root", "uri": "unix:///run/user/1000/podman-root.sock"}`.

Note that anyone who can connect to the root podman socket - locally or
forwarded - can become root through privileged containers, so only forward
it to machines and accounts you trust.

## Development / Contributing 🤝

To contribute to the development of this extension:

Clone the repository and make your changes.
Debugging: Spin up an inline GNOME Shell session in a dedicated window:
  
  ```bash
  make debug
  ```

Note: GNOME Shell 50 and newer cannot run nested in an existing session - `make debug-headless`
runs an invisible shell with a virtual monitor for log-based validation instead.

Testing interactively, without ending your session: create a dedicated test user with the
extension installed and enabled, then switch to its session (GDM "Switch User", or a free
virtual terminal such as Ctrl+Alt+F6):

  ```bash
  make test-user                # creates the user, installs and enables the extension
  ```

  On first open the plugin offers to activate the test user's podman socket - click it.
  Remove the user again with `sudo userdel -r containers-test`.

Contributions are welcome! Please ensure your code follows the project’s style guidelines and is thoroughly tested before submitting a pull request.

## Screenshot 📸

![Project Icon](screenshot.png)

## License 📜

Apache-2.0 License
