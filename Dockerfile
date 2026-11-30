FROM nginx:1.27-alpine
# The Bolo home + practice portal are baked into the image, so nginx can never fall back to its default page.
COPY portal/ /usr/share/nginx/html/
EXPOSE 80
