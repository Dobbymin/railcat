# Build context: repo root. Needs BuildKit (cache mounts). No database at build time: sqlx reads .sqlx/.
ARG RUST_VERSION
# build and runtime must use the same Debian release (glibc)
FROM rust:${RUST_VERSION}-slim-trixie AS build
# an ARG declared before FROM is empty inside the stage
ARG RUST_VERSION
# use the image's toolchain: rust-toolchain.toml would make rustup download clippy and rustfmt
ENV RUSTUP_TOOLCHAIN=${RUST_VERSION} SQLX_OFFLINE=true
WORKDIR /repo
COPY . .
# touch: Cargo compares mtimes, so files older than the cached build would ship the previous binary
RUN --mount=type=cache,id=PROJECT-cargo-registry,target=/usr/local/cargo/registry,sharing=locked \
    --mount=type=cache,id=PROJECT-target,target=/repo/target,sharing=locked \
    find . -path ./target -prune -o -type f -exec touch {} + && \
    cargo build --release --locked -p backend && cp target/release/backend /usr/local/bin/backend

FROM debian:trixie-slim AS runtime
LABEL railcat.project=PROJECT
COPY --from=build /usr/local/bin/backend /usr/local/bin/backend
USER 65534:65534
EXPOSE 3000
CMD ["backend"]
