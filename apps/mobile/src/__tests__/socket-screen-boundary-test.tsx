import { act, render, screen } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import EmergencyScreen from '../../app/(driver)/emergency';
import NotificationsScreen from '../../app/(driver)/notifications';

let mockGeneration = 1;
const mockHandlers = new Map<string, (payload?: { requestId: string }) => void>();
const mockRefetch = jest.fn();
const mockSocket = {
  on: jest.fn((event: string, handler: (payload?: { requestId: string }) => void) => mockHandlers.set(event, handler)),
  off: jest.fn((event: string) => mockHandlers.delete(event)),
  connect: jest.fn(), disconnect: jest.fn(),
};
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn() }) }));
jest.mock('@/services/auth', () => ({ getAuthSession: () => ({ getGeneration: () => mockGeneration, getAccessToken: () => 'token' }) }));
jest.mock('@/services/realtime', () => ({ getDriverSocket: () => mockSocket }));
jest.mock('@/services/vehicles', () => ({ useVehicles: () => ({ data: [], isPending: false }) }));
jest.mock('@/services/emergency', () => ({
  useCurrentEmergencyRequest: () => ({ data: { id: 'request-A' } }),
  useEmergencyRequest: () => ({ data: { id: 'request-A', status: 'PENDING' }, refetch: mockRefetch }),
  useEmergencyMutations: () => ({ create: {}, cancel: {}, end: {} }),
}));
jest.mock('@/services/notifications', () => ({
  notificationsKey: ['notifications'],
  useNotifications: () => ({ data: { results: [], page: 1, totalPages: 1 } }),
  useMarkNotificationRead: () => ({}),
}));

beforeEach(() => { mockGeneration = 1; mockHandlers.clear(); jest.clearAllMocks(); });

it('ignores queued production emergency handlers after switching accounts, including ended state', async () => {
  await render(<EmergencyScreen />);
  const queued = ['emergency.created', 'emergency.accepted', 'emergency.ended'].map((event) => {
    const handler = mockHandlers.get(event);
    expect(handler).toBeDefined();
    return handler!;
  });
  await act(async () => queued[0]!({ requestId: 'request-A' }));
  expect(mockRefetch).toHaveBeenCalledTimes(1);
  mockRefetch.mockClear();
  mockGeneration = 2;
  // Release captured real handlers even while the old screen remains mounted.
  await act(async () => { queued.forEach((handler) => handler({ requestId: 'request-A' })); });
  expect(mockRefetch).not.toHaveBeenCalled();
  expect(screen.getByText('PENDING')).toBeOnTheScreen();
  expect(screen.queryByText('COMPLETED')).toBeNull();
  await screen.unmount();
  expect(mockHandlers.size).toBe(0);
});

it('does not let a queued production notification handler invalidate the new account cache', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = jest.spyOn(client, 'invalidateQueries');
  await render(<QueryClientProvider client={client}><NotificationsScreen /></QueryClientProvider>);
  const queued = mockHandlers.get('notification.created');
  expect(queued).toBeDefined();
  invalidate.mockClear();
  await act(async () => queued!());
  expect(invalidate).toHaveBeenCalledTimes(1);
  mockGeneration = 2;
  client.clear();
  client.setQueryData(['notifications'], { owner: 'B' });
  invalidate.mockClear();
  await act(async () => queued!());
  expect(invalidate).not.toHaveBeenCalled();
  expect(client.getQueryData(['notifications'])).toEqual({ owner: 'B' });
  expect(client.getQueryState(['notifications'])?.isInvalidated).toBe(false);
  await screen.unmount();
  expect(mockHandlers.size).toBe(0);
  client.clear();
});
