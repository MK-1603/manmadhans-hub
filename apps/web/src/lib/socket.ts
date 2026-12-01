import { io } from 'socket.io-client';

const SOCKET_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

export const socket = io(SOCKET_URL, {
  autoConnect: false,
  reconnection: true,
  reconnectionAttempts: 5,
  reconnectionDelay: 1000,
  transports: ['websocket', 'polling'],
  auth: (cb) => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('session_token') : null;
    cb({ token: token || undefined });
  },
});

export const connectSocket = () => {
  if (typeof window === 'undefined') return;
  const token = localStorage.getItem('session_token');
  if (!token) return;
  if (!socket.connected) {
    socket.connect();
  }
};

export const disconnectSocket = () => {
  if (socket.connected) {
    socket.disconnect();
  }
};
