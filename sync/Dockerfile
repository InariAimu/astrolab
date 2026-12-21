# The deployment context contains the static Linux musl release only.
FROM scratch
COPY astrolab-sync-server /astrolab-sync-server
USER 1000:1000
ENV ASTROLAB_SYNC_BIND=0.0.0.0:8091
EXPOSE 8091
ENTRYPOINT ["/astrolab-sync-server"]
