# ExamSafe v1 (PHP) — servie pendant la transition vers la v2, pour consultation et tests.
FROM php:8.3-apache

RUN apt-get update \
 && apt-get install -y --no-install-recommends libpng-dev libjpeg-dev libfreetype6-dev libzip-dev unzip git \
 && docker-php-ext-configure gd --with-freetype --with-jpeg \
 && docker-php-ext-install mysqli gd zip \
 && rm -rf /var/lib/apt/lists/*

COPY --from=composer:2 /usr/bin/composer /usr/bin/composer
COPY infra/legacy/php.ini /usr/local/etc/php/conf.d/examsafe.ini
COPY infra/legacy/apache.conf /etc/apache2/conf-enabled/examsafe.conf
COPY infra/legacy/entrypoint.sh /usr/local/bin/examsafe-entrypoint
RUN a2enmod headers rewrite && chmod +x /usr/local/bin/examsafe-entrypoint

WORKDIR /var/www/html
ENTRYPOINT ["examsafe-entrypoint"]
CMD ["apache2-foreground"]
