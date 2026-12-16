-- Initialisation de PostgreSQL pour l'environnement de développement.
-- Exécuté une seule fois, à la création du volume, sur la base POSTGRES_DB (collector).
-- Mots de passe de développement : ils doivent correspondre à .env.example.

-- Un utilisateur et un schéma par service : chaque service ne voit que ses propres tables.
CREATE ROLE catalog_user LOGIN PASSWORD 'catalog_pwd';
CREATE ROLE moderation_user LOGIN PASSWORD 'moderation_pwd';
CREATE ROLE notification_user LOGIN PASSWORD 'notification_pwd';

CREATE SCHEMA catalog AUTHORIZATION catalog_user;
CREATE SCHEMA moderation AUTHORIZATION moderation_user;
CREATE SCHEMA notification AUTHORIZATION notification_user;

-- Le schéma public n'est pas utilisé par les services.
REVOKE ALL ON SCHEMA public FROM PUBLIC;

-- Chaque utilisateur cherche ses objets dans son schéma par défaut.
ALTER ROLE catalog_user SET search_path = catalog;
ALTER ROLE moderation_user SET search_path = moderation;
ALTER ROLE notification_user SET search_path = notification;

-- Base dédiée à Keycloak, avec son propre propriétaire.
CREATE ROLE keycloak LOGIN PASSWORD 'keycloak_pwd';
CREATE DATABASE keycloak OWNER keycloak;
