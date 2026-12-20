import { CreateSubscriptions1797900000000 } from './1797900000000-CreateSubscriptions';
import { CreateNotifications1798000000000 } from './1798000000000-CreateNotifications';
import { CreateFollowedArticles1798100000000 } from './1798100000000-CreateFollowedArticles';

/** Migrations versionnées, dans l'ordre d'application. */
export const NOTIFICATION_MIGRATIONS = [
  CreateSubscriptions1797900000000,
  CreateNotifications1798000000000,
  CreateFollowedArticles1798100000000,
];
