# Build tern
FROM golang:1.27.4-alpine3.24 AS tern
RUN apk --no-cache add git
RUN go install github.com/jackc/tern/v2@latest

# Build final image
FROM alpine:3.24.4
RUN addgroup -S -g 10001 ocg && adduser -S -u 10001 -G ocg ocg
USER 10001:10001
WORKDIR /home/ocg
COPY --from=tern /go/bin/tern /usr/local/bin
COPY database/migrations .
