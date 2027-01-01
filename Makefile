VERSION ?= $(shell git describe --tags --always)
RPM_VERSION ?= $(shell printf '%s\n' '$(VERSION)' | sed -E 's/^v//; s/-.*//')
RPM_VERSION_SUFFIX = $(shell printf '%s\n' '$(VERSION)' | sed -E 's/^v//; s/^[0-9]+\.[0-9]+\.[0-9]+-?//; s/-/./g')
RPM_RELEASE ?= $(if $(RPM_VERSION_SUFFIX),$(if $(filter alpha.% beta.% rc.%,$(RPM_VERSION_SUFFIX)),0.$(RPM_VERSION_SUFFIX),2.$(RPM_VERSION_SUFFIX)),1)
TARGET_FILE := containers@royg.shell-extension_$(VERSION).zip
SOURCE_TARBALL := gnome-shell-extension-containers-$(VERSION).tar.gz
SHEXLI_IMAGE ?= localhost/containers-shexli:latest
EXTRA_SOURCES = \
	--extra-source=podman-icon.svg \
	--extra-source=classic.css \
	--extra-source=modules

tarbal:
	tar -czvf $(SOURCE_TARBALL) \
		--exclude=src/tests \
		--exclude=src/schemas/gschemas.compiled \
		--transform=s/src/gnome-shell-extension-containers-$(VERSION)/ src/*

rpm: tarbal
	mkdir -p $(shell pwd)/rpms
	podman build \
		--build-arg EXTENSION_VERSION=$(VERSION) \
		--build-arg RPM_VERSION=$(RPM_VERSION) \
		--build-arg RPM_RELEASE=$(RPM_RELEASE) \
		-v $(shell pwd)/rpms:/rpms:Z .

pack: tarbal
	glib-compile-schemas src/schemas
	gnome-extensions pack -f $(EXTRA_SOURCES) src/
	mv containers@royg.shell-extension.zip $(TARGET_FILE)

shexli: tarbal
	podman build --file build/shexli/Containerfile --tag $(SHEXLI_IMAGE) build/shexli
	@report=$$(podman run --rm --interactive --network=none --read-only \
		--tmpfs /tmp:rw,nosuid,nodev,noexec --user 65534:65534 --cap-drop=all \
		--security-opt=no-new-privileges --entrypoint /bin/sh $(SHEXLI_IMAGE) \
		-c 'mkdir -p /tmp/extension && tar -xzf - --strip-components=1 -C /tmp/extension && exec shexli --format json /tmp/extension' < "$(SOURCE_TARBALL)"); \
	status=$$?; \
	if [ $$status -ne 0 ]; then printf '%s\n' "$$report" >&2; exit $$status; fi; \
	printf '%s\n' "$$report" | jq -r '"Shexli: \(.summary.finding_count) finding(s)", ((.findings // [])[] | "\(.severity) \(.rule_id): \(.message)")'; \
	if [ "$${GITHUB_ACTIONS:-}" = "true" ]; then \
		printf '%s\n' "$$report" | jq -r --slurpfile allowlist build/shexli/allowed-findings.json \
			-f build/shexli/github-annotations.jq || exit $$?; \
	fi; \
	printf '%s\n' "$$report" | jq --slurpfile allowlist build/shexli/allowed-findings.json \
		-e -f build/shexli/fail-on-errors.jq >/dev/null

build: shexli pack

install: build
	gnome-extensions install -f $(TARGET_FILE)

enable:
	gnome-extensions enable containers@royg

debug:
	G_MESSAGES_DEBUG="GNOME Shell" dbus-run-session -- gnome-shell

debug-headless:
	G_MESSAGES_DEBUG="GNOME Shell" dbus-run-session -- gnome-shell --headless --virtual-monitor 1920x1080

TEST_USER ?= containers-test

# stage the built zip outside the build directory - other users cannot
# traverse /home/<developer> to read it directly
TEST_ZIP = /tmp/$(TARGET_FILE)

# create a dedicated user with the extension installed and enabled, so the
# extension can be tested interactively in a second session (GDM "Switch
# User" or Ctrl+Alt+F<n>) without ending the current session
test-user: build
	@if ! id $(TEST_USER) >/dev/null 2>&1; then \
		sudo useradd -m $(TEST_USER); \
		sudo passwd $(TEST_USER); \
	fi
	sudo install -o $(TEST_USER) -m 600 $(TARGET_FILE) $(TEST_ZIP)
	sudo -u $(TEST_USER) -H dbus-run-session -- gnome-extensions install -f $(TEST_ZIP)
	sudo rm -f $(TEST_ZIP)
	sudo -u $(TEST_USER) -H dbus-run-session -- gsettings set org.gnome.shell enabled-extensions "['containers@royg']"
	@echo ""
	@echo "Extension installed and enabled for $(TEST_USER)."
	@echo "Switch to a new session via the system menu 'Switch User' entry, or"
	@echo "Ctrl+Alt+F6 for a login screen, and log in as $(TEST_USER)."
	@echo "On first open the plugin offers to activate the user podman socket - click it."

lint:
	npm run lint

all: \
	install \
	enable

.PHONY: tarbal pack shexli build debug debug-headless test-user enable install all lint
