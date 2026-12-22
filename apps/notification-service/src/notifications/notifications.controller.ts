import { type AuthenticatedUser, CurrentUser, Roles } from '@collector/auth';
import { Controller, Get, Param, ParseUUIDPipe, Patch, Query } from '@nestjs/common';
import { ListNotificationsQuery } from './dto/list-notifications.query';
import {
  type NotificationResponse,
  type NotificationsPage,
  NotificationsService,
} from './notifications.service';

/** Espace de l'acheteur : ses notifications, et leur marquage comme lues. */
@Controller('notifications')
@Roles('acheteur')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListNotificationsQuery,
  ): Promise<NotificationsPage> {
    return this.notifications.list(user.id, query);
  }

  @Patch(':id/read')
  markAsRead(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ): Promise<NotificationResponse> {
    return this.notifications.markAsRead(user.id, id);
  }
}
