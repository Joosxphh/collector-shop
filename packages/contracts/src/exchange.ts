/** Exchange RabbitMQ unique sur lequel tous les services publient leurs événements. */
export const EVENTS_EXCHANGE = 'collector.events';

/** Type de l'exchange : le routage se fait sur la clé, égale au type d'événement. */
export const EVENTS_EXCHANGE_TYPE = 'topic';
