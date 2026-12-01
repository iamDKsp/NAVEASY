FROM alpine:3.21
RUN apk add --no-cache coturn iproute2
WORKDIR /app
COPY entrypoint.sh /app/entrypoint.sh
RUN sed -i 's/\r$//' /app/entrypoint.sh && chmod +x /app/entrypoint.sh
EXPOSE 3478/tcp
CMD ["/app/entrypoint.sh"]
