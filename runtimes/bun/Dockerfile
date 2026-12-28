# No ENTRYPOINT or CMD: an ENTRYPOINT leaves _HANDLER empty. No RUN, so building the arm64 image
# needs no emulation on an x86 host.
FROM public.ecr.aws/lambda/provided:al2023
COPY --chmod=0755 bun /usr/local/bin/bun
COPY runtime.js /var/runtime/runtime.js
COPY --chmod=0755 bootstrap /var/runtime/bootstrap
COPY node_modules /var/node_modules
