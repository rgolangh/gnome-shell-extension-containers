FROM quay.io/fedora/fedora:45
MAINTAINER Roy Golan<royg21@gmail.com>

ARG EXTENSION_VERSION
ARG RPM_VERSION
ARG RPM_RELEASE

RUN dnf update -y && \
    dnf install -y rpmdevtools fedora-packager && \
    useradd -m builder && \
    passwd -d builder && \
    usermod -aG wheel builder && \
    mkdir -p /home/builder/rpmbuild/{BUILD,RPMS,SOURCES,SPECS,SRPMS} && \
    chown -R builder:builder /home/builder/rpmbuild

USER builder
WORKDIR /home/builder/rpmbuild/SPECS
COPY gnome-shell-extension-containers.spec .
COPY gnome-shell-extension-containers-${EXTENSION_VERSION}.tar.gz ../SOURCES/
RUN rpmbuild -ba \
    --define "extension_version ${EXTENSION_VERSION}" \
    --define "rpm_version ${RPM_VERSION}" \
    --define "rpm_release ${RPM_RELEASE}" \
    gnome-shell-extension-containers.spec
USER 0
RUN ls -lar ../RPMS && cp -r -v ../RPMS/* /rpms
