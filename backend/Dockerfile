FROM rust:1-bookworm AS builder
WORKDIR /app
COPY Cargo.* ./
COPY src ./src
RUN if [ -f Cargo.lock ]; then cargo build --release --locked; else cargo build --release; fi

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system app && useradd --system --gid app app
WORKDIR /app
COPY --from=builder /app/target/release/turbo-smooth-brain /app/server
USER app
EXPOSE 3000
HEALTHCHECK --interval=5s --timeout=4s --start-period=120s --retries=6 \
    CMD curl --fail --silent --show-error --connect-timeout 1 --max-time 3 http://127.0.0.1:3000/api/health || exit 1
CMD ["/app/server"]
