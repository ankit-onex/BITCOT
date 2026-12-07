# Local/demo image: build the SPA, serve it with nginx.
# nginx plays the role of CloudFront (static files) + the Lambda gateway (/graphql proxy + internal key).
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ENV VITE_GRAPHQL_URL=/graphql
RUN npm run build

FROM nginx:1.27-alpine
COPY nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /app/dist /usr/share/nginx/html
ENV GRAPHQL_UPSTREAM=http://graphql-server:4000 INTERNAL_API_KEY=local-dev-key
EXPOSE 80
