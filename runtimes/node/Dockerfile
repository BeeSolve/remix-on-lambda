# No ENTRYPOINT or CMD of our own: the base image keeps its own, and the handler comes from the function.
FROM public.ecr.aws/lambda/nodejs:26
COPY node_modules /var/node_modules
COPY --chmod=0755 exec-wrapper.sh /var/remix-runtime/exec-wrapper.sh
# A wrapper the function sets itself replaces this one.
ENV AWS_LAMBDA_EXEC_WRAPPER=/var/remix-runtime/exec-wrapper.sh
