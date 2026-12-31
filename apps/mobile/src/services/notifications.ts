import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { api } from '@/services/api';
import type { Page } from '@/types/api';

export type NotificationType =
  | 'BOOKING_REQUESTED'
  | 'BOOKING_ACCEPTED'
  | 'BOOKING_REJECTED'
  | 'BOOKING_CANCELLED_BY_DRIVER'
  | 'BOOKING_CANCELLED_BY_HOST'
  | 'BOOKING_EXPIRED'
  | 'BOOKING_COMPLETED';

export interface DriverNotification {
  id: string;
  type: NotificationType;
  recipientRole: 'DRIVER' | 'HOST';
  reservationId: string;
  createdAt: string;
  readAt: string | null;
  message: string;
}

export const notificationsKey = ['notifications'] as const;

export const notificationsService = {
  list: (page = 1) => api.get<Page<DriverNotification>>('/notifications', { params: { page, pageSize: 20 } }),
  markRead: (id: string) => api.post<DriverNotification>(`/notifications/${id}/read`),
};

export function useNotifications(page = 1) {
  return useQuery({
    queryKey: [...notificationsKey, page],
    queryFn: () => notificationsService.list(page),
  });
}

export function useMarkNotificationRead() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: notificationsService.markRead,
    onSuccess: () => client.invalidateQueries({ queryKey: notificationsKey }),
  });
}
