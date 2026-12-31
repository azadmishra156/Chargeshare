import { createApiClient } from '../api/client';
import { createAuthSession } from '../auth/session';
import { memoryTokenStorage } from '@/test-utils/memory-token-storage';
import { getDriverSocket, disconnectDriverSocket } from '../realtime';

let mockSession: ReturnType<typeof createAuthSession>;
const mockHandlers = new Set<() => void>();
let mockAuth: (callback: (value: { token: string | null }) => void) => void;
const mockSocket = {
  connected: true, active: true,
  connect: jest.fn(),
  disconnect: jest.fn(),
  removeAllListeners: jest.fn(() => mockHandlers.clear()),
};
jest.mock('@/services/auth', () => ({ getAuthSession: () => mockSession }));
jest.mock('@/lib/env', () => ({ getApiOrigin: () => 'https://example.test' }));
jest.mock('socket.io-client', () => ({ io: (_url: string, options: { auth: typeof mockAuth }) => { mockAuth = options.auth; return mockSocket; } }));

it('retires a connected socket before delayed replacement storage and rejects old reconnect credentials', async () => {
  memoryTokenStorage.reset();
  mockSession = createAuthSession(createApiClient({ origin: 'https://example.test' }), memoryTokenStorage);
  await mockSession.start({ accessToken: 'A', refreshToken: 'A' });
  getDriverSocket();
  const oldAuth = mockAuth!;
  const event = jest.fn(); mockHandlers.add(event);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const original = jest.mocked(memoryTokenStorage.get).getMockImplementation()!;
  jest.mocked(memoryTokenStorage.get).mockImplementationOnce(async () => { await gate; return original(); });
  const replacing = mockSession.start({ accessToken: 'B', refreshToken: 'B' });
  expect(mockSocket.disconnect).toHaveBeenCalled();
  mockHandlers.forEach((handler) => handler());
  expect(event).not.toHaveBeenCalled();
  const receive = jest.fn(); oldAuth(receive);
  expect(receive).toHaveBeenLastCalledWith({ token: null });
  release(); await replacing;
  oldAuth(receive);
  expect(receive).toHaveBeenLastCalledWith({ token: null });
  disconnectDriverSocket();
});

it('rejects a scheduled old reconnect and queued listener after account switching (controlled scheduler)', async () => {
  jest.useFakeTimers();
  try {
    memoryTokenStorage.reset();
    mockSession = createAuthSession(createApiClient({ origin: 'https://example.test' }), memoryTokenStorage);
    await mockSession.start({ accessToken: 'A', refreshToken: 'A' });
    getDriverSocket();
    const oldAuth = mockAuth!;
    const generation = mockSession.getGeneration();
    const changed = jest.fn();
    // Model the generation guard used by emergency/notification listeners,
    // including a callback already queued before removeAllListeners runs.
    const queuedEvent = () => { if (generation === mockSession.getGeneration()) changed(); };
    mockHandlers.add(queuedEvent);
    const authenticated = jest.fn();
    setTimeout(queuedEvent, 10);
    setTimeout(() => oldAuth(authenticated), 20);
    await mockSession.start({ accessToken: 'B', refreshToken: 'B' });
    getDriverSocket();
    await jest.advanceTimersByTimeAsync(30);
    expect(changed).not.toHaveBeenCalled();
    expect(mockHandlers.size).toBe(0);
    expect(authenticated).toHaveBeenCalledWith({ token: null });
    mockAuth!(authenticated);
    expect(authenticated).toHaveBeenLastCalledWith({ token: 'B' });
  } finally {
    disconnectDriverSocket();
    jest.useRealTimers();
  }
});
