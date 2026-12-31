VERSION ?= 1.3.0-alpha.1
#VERSION ?= $(shell git describe --tags --always)
TARGET_FILE := containers@royg.shell-extension_$(VERSION).zip
EXTRA_SOURCES = \
	--extra-source=podman-icon.png \
	--extra-source=classic.css \
	--extra-source=modules

tarbal:
	tar -czvf gnome-shell-extension-containers-$(VERSION).tar.gz --transform=s/src/gnome-shell-extension-containers-$(VERSION)/ src/*

rpm: tarbal
	mkdir -m 777 $(shell pwd)/rpms || true
	podman build -v $(shell pwd)/rpms:/rpms:Z .

build: tarbal
	gnome-extensions pack -f $(EXTRA_SOURCES) src/
	mv containers@royg.shell-extension.zip $(TARGET_FILE)

install: build
	gnome-extensions install -f $(TARGET_FILE)

enable:
	gnome-extensions enable containers@royg

debug:
	G_MESSAGES_DEBUG="GNOME Shell" dbus-run-session -- gnome-shell

debug-headless:
	G_MESSAGES_DEBUG="GNOME Shell" dbus-run-session -- gnome-shell --headless --virtual-monitor 1920x1080

lint:
	npm run lint

all: \
	install \
	enable

.PHONY: tarbal build debug debug-headless enable install all lint

