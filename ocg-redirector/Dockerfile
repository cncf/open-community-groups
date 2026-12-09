# Build redirector
FROM rust:1.100.1-alpine3.24 AS builder
RUN apk --no-cache add musl-dev perl make
WORKDIR /ocg
COPY Cargo.* ./
COPY ocg-common ocg-common
COPY ocg-redirector ocg-redirector
COPY ocg-server ocg-server
WORKDIR /ocg/ocg-redirector
RUN cargo build --locked --release

# Final stage
FROM alpine:3.24.4
RUN apk --no-cache upgrade \
    && apk --no-cache add ca-certificates \
    && addgroup -S -g 10001 ocg && adduser -S -u 10001 -G ocg ocg
USER 10001:10001
WORKDIR /home/ocg
COPY --from=builder /ocg/target/release/ocg-redirector /usr/local/bin
