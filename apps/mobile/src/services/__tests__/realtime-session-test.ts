import { disconnectDriverSocket, getDriverSocket } from '../realtime';

let mockGeneration = 1;
let mockToken: string | null = 'account-A';
let mockAuth: ((callback: (value: { token: string | null }) => void) => void) | undefined;
let mockEnded: (() => void) | undefined;
const mockSocket = { connected: false, active: false, connect: jest.fn(), disconnect: jest.fn(), removeAllListeners: jest.fn() };

jest.mock('@/lib/env', () => ({ getApiOrigin: () => 'https://example.test' }));
jest.mock('@/services/auth', () => ({ getAuthSession: () => ({
  getGeneration: () => mockGeneration,
  getAccessToken: () => mockToken,
  onEnded: (callback: () => void) => { mockEnded = callback; return () => undefined; },
}) }));
jest.mock('socket.io-client', () => ({ io: (_url: string, options: { auth: typeof mockAuth }) => { mockAuth = options.auth; return mockSocket; } }));

afterEach(() => { disconnectDriverSocket(); mockGeneration = 1; mockToken = 'account-A'; });

it('never authenticates an old socket with a new account token after a switch', () => {
  getDriverSocket();
  const oldAuth = mockAuth!;
  const receive = jest.fn();
  oldAuth(receive);
  expect(receive).toHaveBeenLastCalledWith({ token: 'account-A' });
  mockGeneration = 2; mockToken = 'account-B';
  mockEnded?.();
  oldAuth(receive);
  expect(receive).toHaveBeenLastCalledWith({ token: null });
  getDriverSocket();
  mockAuth!(receive);
  expect(receive).toHaveBeenLastCalledWith({ token: 'account-B' });
});

it('recreates a socket if the generation changes without an ended notification', () => {
  getDriverSocket();
  const oldAuth = mockAuth!;
  mockGeneration += 1;
  getDriverSocket();
  expect(mockSocket.disconnect).toHaveBeenCalled();
  expect(mockAuth).not.toBe(oldAuth);
});
