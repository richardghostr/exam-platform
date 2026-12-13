#!/bin/sh
set -e
# Dépendances PHP installées au premier démarrage (vendor/ n'est plus versionné).
if [ ! -f /var/www/html/vendor/autoload.php ]; then
  composer install --no-dev --no-interaction --prefer-dist --working-dir=/var/www/html
fi
mkdir -p /var/www/html/uploads
chown -R www-data:www-data /var/www/html/uploads
exec "$@"
