# Build tern
FROM golang:1.27.4-alpine3.24 AS tern
RUN go install github.com/jackc/tern/v2@v2.4.3

# Build final image
FROM alpine:3.24.4
RUN apk --no-cache upgrade \
    && addgroup -S -g 10001 ocg && adduser -S -u 10001 -G ocg ocg
USER 10001:10001
WORKDIR /home/ocg
COPY --from=tern /go/bin/tern /usr/local/bin
COPY database/migrations .
