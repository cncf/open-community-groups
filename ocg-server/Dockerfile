# Build server
FROM rust:1.100.0-alpine3.24 AS builder
ARG OCG_COMMIT_SHA
ENV OCG_COMMIT_SHA=$OCG_COMMIT_SHA
RUN apk --no-cache add musl-dev perl make
RUN wget -O /usr/local/bin/tailwindcss https://github.com/tailwindlabs/tailwindcss/releases/download/v4.3.5/tailwindcss-linux-x64-musl
RUN chmod +x /usr/local/bin/tailwindcss
WORKDIR /ocg
COPY Cargo.* ./
COPY docs docs
COPY ocg-common ocg-common
COPY ocg-redirector ocg-redirector
COPY ocg-server ocg-server
WORKDIR /ocg/ocg-server
RUN cargo build --locked --release

# Final stage
FROM alpine:3.24.4
RUN apk --no-cache add ca-certificates postgresql17-client && addgroup -S -g 10001 ocg && adduser -S -u 10001 -G ocg ocg
USER 10001:10001
WORKDIR /home/ocg
COPY --from=builder /ocg/target/release/ocg-server /usr/local/bin
