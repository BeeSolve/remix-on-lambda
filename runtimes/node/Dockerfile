# No ENTRYPOINT or CMD of our own: the base image keeps its own, and the handler comes from the function.
FROM public.ecr.aws/lambda/nodejs:26
COPY node_modules /var/node_modules
ENV NODE_OPTIONS=--import=remix/node-tsx
