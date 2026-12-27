# syntax=docker/dockerfile:1

# --- frontend builder ------------------------------------------------------
# Build the React + TypeScript PWA from web/ into standalone static assets.
FROM node:22-bookworm-slim AS ui-builder

WORKDIR /ui-src

COPY package.json package-lock.json tsconfig.json vite.config.ts ./
RUN npm ci --no-audit --no-fund

COPY web ./web
RUN npm run build

# --- builder ---------------------------------------------------------------
# Ubuntu 24.04 provides Clang 18, which meets Blood 0.0.25's Clang 16+ requirement.
FROM ubuntu:24.04 AS builder

ARG BLOOD_VERSION=0.0.25
ARG BLOOD_ARCHIVE=blood-0.0.25-linux-x86_64.tar.gz
ARG BLOOD_SHA256=0c5e90877eda2a174500dbe02f37b35b0c5e771a7e60919b3eb42cb517fd7e84

ENV DEBIAN_FRONTEND=noninteractive \
    BLOOD_CPU=generic

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      binutils \
      ca-certificates \
      clang \
      curl \
      git \
      libc6-dev \
      libcap2-bin \
 && rm -rf /var/lib/apt/lists/*

# Install the pinned Blood toolchain from its GitHub release, verified by SHA-256.
RUN curl -fsSL -o "/tmp/${BLOOD_ARCHIVE}" \
      "https://github.com/anomalyco/blood/releases/download/v${BLOOD_VERSION}/${BLOOD_ARCHIVE}" \
 && echo "${BLOOD_SHA256}  /tmp/${BLOOD_ARCHIVE}" | sha256sum -c - \
 && mkdir -p /opt/blood \
 && tar -xzf "/tmp/${BLOOD_ARCHIVE}" -C /opt/blood \
 && rm -f "/tmp/${BLOOD_ARCHIVE}" \
 && ln -s /opt/blood/blood /usr/local/bin/blood

WORKDIR /src

# Fetch locked packages separately so dependency fetching is cached.
COPY package.blood package.lock ./
RUN blood pkg fetch

# Build the tiny capability-promoting entrypoint before copying the app source.
COPY deploy/entrypoint.c /tmp/entrypoint.c
RUN mkdir -p /out \
 && clang -Os -s -o /out/buptime-entry /tmp/entrypoint.c

# Copy application sources and use the freshly built PWA assets from the UI stage.
COPY . .
COPY --from=ui-builder /ui-src/ui ./ui

# Unit tests run in the CI test job on the runner's system resolver; inside a
# bare Docker build we still typecheck, lint, and build the optimized binary.
RUN blood check --frozen \
 && blood lint --frozen \
 && blood build --frozen --release --opt z --lto full -o /out/buptime

# Assemble the scratch rootfs: glibc, libm, NSS DNS/files modules, CA bundle,
# nsswitch.conf, binary, entrypoint, static UI, and writable /data.
RUN set -eux; \
    mkdir -p \
      /rootfs/app/ui \
      /rootfs/data \
      /rootfs/tmp \
      /rootfs/lib/x86_64-linux-gnu \
      /rootfs/lib64 \
      /rootfs/etc/ssl/certs; \
    cp -L \
      /lib/x86_64-linux-gnu/libc.so.6 \
      /lib/x86_64-linux-gnu/libm.so.6 \
      /lib/x86_64-linux-gnu/libnss_dns.so.2 \
      /lib/x86_64-linux-gnu/libnss_files.so.2 \
      /rootfs/lib/x86_64-linux-gnu/; \
    cp -L /lib64/ld-linux-x86-64.so.2 /rootfs/lib64/ld-linux-x86-64.so.2; \
    cp -L /etc/ssl/certs/ca-certificates.crt /rootfs/etc/ssl/certs/ca-certificates.crt; \
    ln -s certs/ca-certificates.crt /rootfs/etc/ssl/cert.pem; \
    ln -s certs/ca-certificates.crt /rootfs/etc/ssl/ca-bundle.pem; \
    cp /etc/nsswitch.conf /rootfs/etc/nsswitch.conf; \
    cp /out/buptime /rootfs/app/buptime; \
    cp /out/buptime-entry /rootfs/app/buptime-entry; \
    cp -r ui/. /rootfs/app/ui/; \
    chmod 1777 /rootfs/tmp; \
    chown -R 65532:65532 /rootfs/data; \
    setcap cap_net_raw+p /rootfs/app/buptime-entry

# --- runtime ---------------------------------------------------------------
FROM scratch

COPY --from=builder /rootfs/ /

USER 65532:65532
EXPOSE 8080
VOLUME ["/data"]

ENTRYPOINT ["/app/buptime-entry"]
CMD ["--host", "0.0.0.0", "--port", "8080", "--db", "/data/buptime.db", "--ui-dir", "/app/ui"]
