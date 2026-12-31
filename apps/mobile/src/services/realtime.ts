import { io, type Socket } from 'socket.io-client';

import { getApiOrigin } from '@/lib/env';
import { getAuthSession } from '@/services/auth';

let socket: Socket | undefined;
let socketGeneration: number | undefined;
let unsubscribeSession: (() => void) | undefined;

/** One authenticated Socket.IO connection shared by driver screens. */
export function getDriverSocket(): Socket | null {
  const session = getAuthSession();
  if (socket && socketGeneration !== session.getGeneration()) disconnectDriverSocket();
  if (!session.getAccessToken()) return null;

  if (!socket) {
    const generation = session.getGeneration();
    socketGeneration = generation;
    socket = io(`${getApiOrigin()}/emergency`, {
      autoConnect: false,
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1_000,
      reconnectionDelayMax: 10_000,
      auth: (callback) => callback({ token: generation === session.getGeneration() ? session.getAccessToken() : null }),
    });
    unsubscribeSession = session.onEnded(() => disconnectDriverSocket());
  }

  if (!socket.connected && !socket.active) socket.connect();
  return socket;
}

export function disconnectDriverSocket(): void {
  socket?.removeAllListeners();
  socket?.disconnect();
  socket = undefined;
  socketGeneration = undefined;
  unsubscribeSession?.();
  unsubscribeSession = undefined;
}
