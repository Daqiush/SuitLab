FROM nginx:alpine AS runtime
COPY dist /usr/share/nginx/html
EXPOSE 80
