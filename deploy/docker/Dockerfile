# Fieldtrace web app for self-hosted installs.
# Build:  docker build -f deploy/docker/Dockerfile -t fieldtrace-app .
# Run:    docker run -d -p 8080:80 -v /path/to/config.json:/usr/share/nginx/html/config.json:ro fieldtrace-app
FROM node:22-alpine AS build
WORKDIR /src
COPY licence-public-key.txt ./
COPY app/package*.json app/
RUN cd app && npm ci
COPY app app
RUN cd app && npm run build

FROM nginx:1.27-alpine
COPY deploy/docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /src/app/dist /usr/share/nginx/html
